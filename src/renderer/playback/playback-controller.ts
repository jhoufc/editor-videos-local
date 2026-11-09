/**
 * Controlador de reprodução: ÚNICA fonte do tempo atual (playhead).
 *
 * Imagem (D-080): um <video> por faixa de vídeo, SEMPRE mudo. As camadas de `resolveLayers`
 * são empilhadas por z-index, cada uma com sua transformação e com playbackRate = velocidade
 * do clipe. Só este controlador define tempo, fonte e seek: o React apenas monta os elementos.
 * Som (D-035/D-037): um <audio> por faixa (vídeo e áudio) toca a fonte que
 * `resolveAudioSources` indica para aquela faixa — inclusive vídeos encobertos —
 * e passa pelo grafo de mixagem (ganho, limitador, clipper). Como o <video> é mudo,
 * nenhuma mídia toca duas vezes.
 *
 * Relógio (D-039, D-080): o tempo vem do <video> da camada SUPERIOR
 * (t = início + (tempo_mídia − entrada) / velocidade); em lacunas, do relógio de
 * parede. Camadas inferiores e vozes de áudio são escravas: desvio > 40 ms → ajuste fino
 * de taxa (±4%); > 200 ms → seek, no máximo um a cada 800 ms por elemento.
 *
 * Precisão (D-020): quadro exibido é melhor esforço do Chromium; troca de clipe
 * custa um seek (não é gapless, P-012).
 */
import { sequenceDurationUs } from '../../domain/edit';
import { activeMatte, type ClipMatte } from '../../domain/matte';
import {
  resolveAudioSources,
  resolveLayers,
  resolvePreview,
  sourceToTimelineUs,
  type PreviewTarget,
  type VideoLayer,
} from '../../domain/preview';
import type { Clip, MediaAsset, Project } from '../../domain/project';
import { frameContaining, frameDurationUs, frameToUs, US_PER_SECOND } from '../../domain/time';
import { previewCss, type ClipTransform } from '../../domain/transform';
import { AudioEngine } from './audio-engine';
import { DRIFT, mediaErrorMessage, nudgedRate } from './mix';

export type MonitorStatus = 'empty' | 'loading' | 'clip' | 'gap' | 'missing' | 'error';

export interface PlaybackSnapshot {
  timeUs: number;
  playing: boolean;
  status: MonitorStatus;
  message: string | null;
  /** Problemas de áudio por faixa (ex.: codec de áudio não suportado). */
  audioIssues: Readonly<Record<string, string>>;
  /** Camadas ativas que a prévia não está mostrando (acima do limite). */
  omittedLayers: number;
}

export interface MeterSnapshot {
  tracks: Readonly<Record<string, number>>;
  /** Pico máximo por faixa desde o início da reprodução. */
  tracksHold: Readonly<Record<string, number>>;
  pre: number;
  post: number;
  /** Máximos desde o último início de reprodução. */
  preHold: number;
  postHold: number;
  reductionDb: number;
  minReductionDb: number;
}

type Listener = () => void;
export type UrlResolver = (
  asset: MediaAsset,
) => Promise<{ url: string } | { error: string; code: string }>;
/** Resultado de remoção de fundo: vídeo com alfa conferido pelo processo principal. */
export type MatteUrlResolver = (
  asset: MediaAsset,
  matte: ClipMatte,
) => Promise<{ url: string } | { error: string; code: string }>;

const toSeconds = (us: number) => us / US_PER_SECOND;
const assetKey = (asset: MediaAsset) => `${asset.id}|${asset.path}`;
const matteKey = (matte: ClipMatte) => `matte|${matte.resultId}`;
/** O resultado começa no início do trecho processado, não no da mídia. */
const imageOffsetUs = (clip: Clip) => activeMatte(clip)?.rangeStartUs ?? 0;
const METER_INTERVAL_MS = 60;
/**
 * Hipótese prática: decodificadores simultâneos custam caro. Acima disto a prévia mantém as
 * camadas superiores e avisa; a exportação inclui todas.
 */
export const MAX_PREVIEW_LAYERS = 4;

/** Superfície de imagem de uma faixa. */
interface Surface {
  el: HTMLVideoElement;
  /** Fonte carregada no elemento. */
  url: string | null;
  /** Clipe posicionado; null força um seek na próxima renderização. */
  clipId: string | null;
  lastHardSeekMs: number;
  onError: () => void;
}
const EMPTY_METERS: MeterSnapshot = {
  tracks: {},
  tracksHold: {},
  pre: 0,
  post: 0,
  preHold: 0,
  postHold: 0,
  reductionDb: 0,
  minReductionDb: 0,
};

export class PlaybackController {
  private snapshot: PlaybackSnapshot = {
    timeUs: 0,
    playing: false,
    status: 'empty',
    message: null,
    audioIssues: {},
    omittedLayers: 0,
  };
  private meters: MeterSnapshot = EMPTY_METERS;
  private readonly listeners = new Set<Listener>();
  private readonly meterListeners = new Set<Listener>();
  private readonly surfaces = new Map<string, Surface>();
  /** Faixa da camada superior: dona do relógio da prévia. */
  private primaryTrackId: string | null = null;
  private layerKey = '';
  private project: Project | null = null;
  private readonly urls = new Map<string, string | { error: string }>();
  private readonly pendingUrls = new Set<string>();
  private rafId: number | null = null;
  private vfc: { id: number; el: HTMLVideoElement } | null = null;
  private lastWallMs = 0;
  private lastMeterMs = 0;
  private transitioning = false;
  private readonly engine = new AudioEngine();
  private readonly audioEls = new Map<string, HTMLAudioElement>();
  private readonly voiceErrorHandlers = new Map<string, () => void>();
  private readonly lastHardSeekMs = new Map<string, number>();
  private readonly audioErrors = new Map<string, string>(); // assetKey → mensagem
  /**
   * Solta os arquivos abertos pelos elementos de mídia ao fechar/trocar de projeto:
   * no Windows um arquivo aberto não pode ser movido/renomeado (achado da CARTA 004).
   */
  private releaseMedia(): void {
    const release = (el: HTMLMediaElement) => {
      el.pause();
      el.removeAttribute('src');
      el.load();
    };
    for (const surface of this.surfaces.values()) {
      release(surface.el);
      surface.url = null;
      surface.clipId = null;
    }
    for (const el of this.audioEls.values()) {
      release(el);
      el.dataset.src = '';
      el.dataset.voiceClip = '';
    }
  }

  /** Volume provisório durante o arraste do controle (ainda não confirmado no projeto). */
  private readonly gainOverride = new Map<string, number>();
  /** Enquadramento provisório durante um arraste (ainda não confirmado no projeto). */
  private transformDraft: { clipId: string; transform: ClipTransform } | null = null;

  constructor(
    private readonly resolveUrl: UrlResolver,
    private readonly resolveMatteUrl?: MatteUrlResolver,
  ) {}

  // ---- assinaturas (useSyncExternalStore) ----
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): PlaybackSnapshot => this.snapshot;
  subscribeMeters = (listener: Listener): (() => void) => {
    this.meterListeners.add(listener);
    return () => this.meterListeners.delete(listener);
  };
  getMeters = (): MeterSnapshot => this.meters;
  getAudioIssues = (): PlaybackSnapshot['audioIssues'] => this.snapshot.audioIssues;

  private update(partial: Partial<PlaybackSnapshot>): void {
    const next = { ...this.snapshot, ...partial };
    if (
      next.timeUs === this.snapshot.timeUs &&
      next.playing === this.snapshot.playing &&
      next.status === this.snapshot.status &&
      next.message === this.snapshot.message &&
      next.audioIssues === this.snapshot.audioIssues &&
      next.omittedLayers === this.snapshot.omittedLayers
    ) {
      return;
    }
    this.snapshot = next;
    for (const l of this.listeners) l();
  }

  // ---- ligação com React ----
  attachSurface(trackId: string, el: HTMLVideoElement | null): void {
    const previous = this.surfaces.get(trackId);
    if (previous?.el === el) return;
    if (previous) {
      previous.el.removeEventListener('error', previous.onError);
      previous.el.pause();
      previous.el.removeAttribute('src');
      previous.el.load();
      this.surfaces.delete(trackId);
      if (this.primaryTrackId === trackId) this.setPrimary(null);
    }
    if (!el) return;
    el.muted = true; // o som vem das vozes do mixer (sem duplicação)
    el.style.visibility = 'hidden';
    el.dataset.testid = 'preview-layer';
    const onError = () => this.onSurfaceError(trackId);
    el.addEventListener('error', onError);
    this.surfaces.set(trackId, { el, url: null, clipId: null, lastHardSeekMs: 0, onError });
    this.renderVideo(this.snapshot.playing);
  }

  /** Mídia exibida na superfície da faixa agora (para medir a proporção decodificada). */
  assetOnSurface(trackId: string): string | undefined {
    return this.layers().find((l) => l.track.id === trackId)?.asset.id;
  }

  private setPrimary(trackId: string | null): void {
    if (this.primaryTrackId === trackId) return;
    const before = this.primaryTrackId && this.surfaces.get(this.primaryTrackId);
    if (before) before.el.dataset.testid = 'preview-layer';
    this.primaryTrackId = trackId;
    const after = trackId && this.surfaces.get(trackId);
    if (after) after.el.dataset.testid = 'preview-video';
  }

  private get primary(): Surface | undefined {
    return this.primaryTrackId ? this.surfaces.get(this.primaryTrackId) : undefined;
  }

  private forgetPositions(): void {
    for (const surface of this.surfaces.values()) surface.clipId = null;
  }

  /** Camadas que a prévia mostra agora, de baixo para cima. */
  private layers(): VideoLayer[] {
    if (!this.project) return [];
    return resolveLayers(this.project, this.snapshot.timeUs).slice(-MAX_PREVIEW_LAYERS);
  }

  attachAudio(trackId: string, el: HTMLAudioElement | null): void {
    const previous = this.audioEls.get(trackId);
    if (previous === el) return;
    if (previous) {
      previous.pause();
      const handler = this.voiceErrorHandlers.get(trackId);
      if (handler) previous.removeEventListener('error', handler);
      this.engine.detach(trackId);
      this.audioEls.delete(trackId);
    }
    if (!el) return;
    el.crossOrigin = 'anonymous';
    el.preservesPitch = true;
    const handler = () => this.onVoiceError(el);
    el.addEventListener('error', handler);
    this.voiceErrorHandlers.set(trackId, handler);
    this.audioEls.set(trackId, el);
    this.engine.attach(trackId, el);
    this.syncAudio(this.snapshot.playing);
  }

  setProject(project: Project | null): void {
    const projectChanged = project?.id !== this.project?.id;
    this.project = project;
    this.transformDraft = null;
    if (projectChanged) {
      this.urls.clear();
      this.audioErrors.clear();
      this.pause();
      this.releaseMedia();
      this.update({ timeUs: 0, audioIssues: {} });
    }
    if (!project) {
      this.update({ status: 'empty', message: null, playing: false });
      return;
    }
    const end = sequenceDurationUs(project);
    if (this.snapshot.timeUs > end) this.update({ timeUs: end });
    // Edições (inclusive velocidade/volume) mudam o que toca agora; reposiciona.
    this.forgetPositions();
    this.render(this.snapshot.playing);
  }

  /** Volume provisório durante o arraste (null = usar o valor do projeto). */
  previewTrackVolume(trackId: string, volume: number | null): void {
    if (volume === null) this.gainOverride.delete(trackId);
    else this.gainOverride.set(trackId, volume);
    this.syncAudio(this.snapshot.playing);
  }

  /**
   * Rascunho visual do clipe (null = voltar ao valor do projeto). Só altera o estilo do
   * <video> da camada: não dispara seek, não toca no grafo de áudio nem cria processos.
   */
  previewTransform(clipId: string, transform: ClipTransform | null): void {
    this.transformDraft = transform ? { clipId, transform } : null;
    const layer = this.layers().find((l) => l.clip.id === clipId);
    const surface = layer && this.surfaces.get(layer.track.id);
    if (layer && surface) this.applyTransform(surface.el, layer.clip);
  }

  /** O mesmo modelo da exportação (doc 17): a imagem exibida é o próprio elemento. */
  private applyTransform(video: HTMLVideoElement, clip: Clip): void {
    if (!this.project) return;
    const draft = this.transformDraft;
    const transform = draft?.clipId === clip.id ? draft.transform : clip.transform;
    const css = previewCss(transform, this.project);
    if (video.style.transform !== css) video.style.transform = css;
  }

  durationUs(): number {
    return this.project ? sequenceDurationUs(this.project) : 0;
  }

  // ---- comandos ----
  seek(timeUs: number): void {
    if (!this.project) return;
    const clamped = Math.min(Math.max(0, Math.round(timeUs)), this.durationUs());
    this.update({ timeUs: clamped });
    this.forgetPositions();
    for (const el of this.audioEls.values()) el.dataset.voiceClip = '';
    this.render(this.snapshot.playing);
  }

  /** Avança/recua quadros na grade do projeto. */
  step(frames: number): void {
    if (!this.project) return;
    this.pause();
    const fps = this.project.fps;
    const current = frameContaining(this.snapshot.timeUs, fps);
    this.seek(frameToUs(Math.max(0, current + frames), fps));
  }

  play(): void {
    if (!this.project || this.snapshot.playing) return;
    const end = this.durationUs();
    if (end === 0) return;
    if (this.snapshot.timeUs >= end) this.update({ timeUs: 0 });
    void this.engine.resume();
    this.meters = { ...EMPTY_METERS };
    this.update({ playing: true });
    this.lastWallMs = performance.now();
    this.forgetPositions();
    for (const el of this.audioEls.values()) el.dataset.voiceClip = '';
    this.render(true);
    this.scheduleTick();
  }

  pause(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.cancelFrameCallback();
    for (const surface of this.surfaces.values()) surface.el.pause();
    for (const el of this.audioEls.values()) el.pause();
    if (this.snapshot.playing) {
      this.update({ playing: false });
      // Mostra exatamente o quadro do playhead após pausar.
      this.forgetPositions();
      this.render(false);
    }
  }

  toggle(): void {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  dispose(): void {
    this.pause();
    for (const id of [...this.surfaces.keys()]) this.attachSurface(id, null);
    for (const id of [...this.audioEls.keys()]) this.attachAudio(id, null);
    this.engine.dispose();
    this.listeners.clear();
    this.meterListeners.clear();
  }

  // ---- erros de decodificação ----
  private onSurfaceError(trackId: string): void {
    const surface = this.surfaces.get(trackId);
    if (!surface?.url || !this.project) return;
    const layer = this.layers().find((l) => l.track.id === trackId);
    const code = surface.el.error?.code;
    const stops = trackId === this.primaryTrackId;
    surface.url = null;
    surface.clipId = null;
    // Falha numa camada inferior não interrompe a reprodução das demais.
    if (stops) this.pause();
    if (!layer) return;
    const matte = activeMatte(layer.clip);
    this.urls.set(matte ? matteKey(matte) : assetKey(layer.asset), {
      error: mediaErrorMessage('video', code),
    });
    if (code === 2 && !matte) this.recheckAsset(layer.asset);
    this.render(this.snapshot.playing);
  }

  private onVoiceError(el: HTMLAudioElement): void {
    const src = el.dataset.src;
    if (!src || !this.project) return;
    const code = el.error?.code;
    const entry = [...this.urls.entries()].find(([, v]) => v === src);
    if (!entry) return;
    const [key] = entry;
    this.audioErrors.set(key, mediaErrorMessage('audio', code));
    const asset = this.project.assets.find((a) => assetKey(a) === key);
    if (code === 2 && asset) this.recheckAsset(asset);
    el.removeAttribute('src');
    el.dataset.src = '';
    this.refreshAudioIssues();
  }

  /** Erro de leitura: pergunta ao main se o arquivo sumiu ou ficou sem permissão. */
  private recheckAsset(asset: MediaAsset): void {
    void this.resolveUrl(asset).then((result) => {
      if ('error' in result) {
        const key = assetKey(asset);
        this.urls.set(key, { error: result.error });
        if (this.audioErrors.has(key)) this.audioErrors.set(key, result.error);
        this.refreshAudioIssues();
        this.render(this.snapshot.playing);
      }
    });
  }

  private refreshAudioIssues(): void {
    if (!this.project) return;
    const issues: Record<string, string> = {};
    for (const clip of this.project.clips) {
      const asset = this.project.assets.find((a) => a.id === clip.assetId);
      const message = asset && this.audioErrors.get(assetKey(asset));
      if (message) issues[clip.trackId] = message;
    }
    const same = JSON.stringify(issues) === JSON.stringify(this.snapshot.audioIssues);
    if (!same) this.update({ audioIssues: issues });
  }

  private target(): PreviewTarget {
    return this.project ? resolvePreview(this.project, this.snapshot.timeUs) : { kind: 'end' };
  }

  /** Sincroniza vídeo e áudio com o tempo atual. */
  private render(playing: boolean): void {
    this.renderVideo(playing);
    this.syncAudio(playing);
  }

  private urlFor(asset: MediaAsset): string | { error: string } | undefined {
    const cached = this.urls.get(assetKey(asset));
    if (cached === undefined) this.requestUrl(asset);
    return cached;
  }

  /** Vozes: uma por faixa, escravas do relógio, com ganho do contrato (mute = 0). */
  private syncAudio(playing: boolean): void {
    if (!this.project) {
      for (const el of this.audioEls.values()) el.pause();
      return;
    }
    const now = performance.now();
    const sources = new Map(
      resolveAudioSources(this.project, this.snapshot.timeUs).map((s) => [s.track.id, s]),
    );
    for (const track of this.project.tracks) {
      const gain = this.gainOverride.get(track.id);
      const muted = track.muted;
      this.engine.setGain(track.id, muted ? 0 : (gain ?? track.volume));
    }
    for (const [trackId, el] of this.audioEls) {
      const src = sources.get(trackId);
      if (!src) {
        if (!el.paused) el.pause();
        continue;
      }
      const key = assetKey(src.asset);
      const cached = this.urlFor(src.asset);
      if (cached === undefined || typeof cached !== 'string' || this.audioErrors.has(key)) {
        if (!el.paused) el.pause();
        continue;
      }
      if (el.dataset.src !== cached) {
        el.src = cached;
        el.dataset.src = cached;
        el.dataset.voiceClip = '';
      }
      const expected = toSeconds(src.sourceUs);
      if (!playing) {
        if (!el.paused) el.pause();
        if (el.dataset.voiceClip !== src.clip.id || Math.abs(el.currentTime - expected) > 0.02) {
          el.currentTime = expected;
          el.dataset.voiceClip = src.clip.id;
        }
        el.playbackRate = src.speed;
        continue;
      }
      if (el.dataset.voiceClip !== src.clip.id) {
        el.currentTime = expected;
        el.dataset.voiceClip = src.clip.id;
        el.playbackRate = src.speed;
        this.lastHardSeekMs.set(trackId, now);
      } else if (!el.seeking && el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        const drift = el.currentTime - expected;
        const lastHard = this.lastHardSeekMs.get(trackId) ?? 0;
        if (Math.abs(drift) > DRIFT.hardS && now - lastHard > DRIFT.hardCooldownMs) {
          el.currentTime = expected;
          el.playbackRate = src.speed;
          this.lastHardSeekMs.set(trackId, now);
        } else {
          el.playbackRate = nudgedRate(src.speed, drift);
        }
      }
      if (el.paused) void el.play().catch(() => undefined);
    }
  }

  private hide(surface: Surface): void {
    surface.el.pause();
    surface.el.style.visibility = 'hidden';
    surface.clipId = null;
  }

  /** Coloca cada superfície no estado correto para o tempo atual. */
  private renderVideo(playing: boolean): void {
    if (!this.project) return;
    const target = this.target();
    const all = resolveLayers(this.project, this.snapshot.timeUs);
    const layers = all.slice(-MAX_PREVIEW_LAYERS);
    this.layerKey = layers.map((l) => l.clip.id).join('|');
    const used = new Set(layers.map((l) => l.track.id));
    for (const [trackId, surface] of this.surfaces) {
      if (!used.has(trackId)) this.hide(surface);
    }

    const fps = this.project.fps;
    let lowerProblem: string | null = null;
    layers.forEach((layer, index) => {
      const surface = this.surfaces.get(layer.track.id);
      if (!surface) return;
      const cached = this.imageUrlFor(layer);
      if (typeof cached !== 'string') {
        this.hide(surface);
        if (cached) lowerProblem = cached.error;
        return;
      }
      const { el } = surface;
      if (surface.url !== cached) {
        surface.url = cached;
        surface.clipId = null;
        el.src = cached;
      }
      el.style.visibility = 'visible';
      el.style.zIndex = String(index);
      this.applyTransform(el, layer.clip);
      // Parado: mira o meio do quadro do projeto (convertido para a mídia pela
      // velocidade) para não exibir o quadro anterior; nunca além da saída.
      const sourceUs = playing
        ? layer.sourceUs
        : Math.min(
            layer.sourceUs + Math.floor((frameDurationUs(fps) / 2) * layer.clip.speed),
            layer.clip.sourceOutUs - 1,
          );
      el.playbackRate = layer.clip.speed;
      if (surface.clipId !== layer.clip.id || !playing) {
        surface.clipId = layer.clip.id;
        this.setVideoTime(el, sourceUs - imageOffsetUs(layer.clip));
      }
      if (playing) void el.play().catch(() => undefined);
      else el.pause();
    });

    const top = layers[layers.length - 1];
    this.setPrimary(top && this.surfaces.get(top.track.id)?.url ? top.track.id : null);
    this.update({ omittedLayers: all.length - layers.length });

    if (target.kind !== 'clip') {
      if (target.kind === 'missing') {
        this.update({ status: 'missing', message: 'Mídia ausente neste trecho.' });
      } else if (target.kind === 'gap') {
        this.update({ status: 'gap', message: null });
      } else if (this.project.clips.length === 0) {
        this.update({ status: 'empty', message: null });
      } else {
        this.update({ status: 'gap', message: 'Fim da sequência.' });
      }
      return;
    }

    const cached = this.imageUrlFor(target);
    if (cached === undefined) {
      this.update({ status: 'loading', message: null });
      return;
    }
    if (typeof cached !== 'string') {
      this.update({ status: 'error', message: cached.error });
      return;
    }
    this.update({ status: 'clip', message: lowerProblem });
    if (playing) this.scheduleFrameCallback();
  }

  /** Camadas inferiores seguem o relógio como as vozes de áudio (D-080). */
  private syncLowerLayers(now: number): void {
    for (const layer of this.layers()) {
      if (layer.track.id === this.primaryTrackId) continue;
      const surface = this.surfaces.get(layer.track.id);
      if (!surface?.url || surface.clipId !== layer.clip.id) continue;
      const { el } = surface;
      if (el.seeking || el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) continue;
      const expected = toSeconds(layer.sourceUs - imageOffsetUs(layer.clip));
      const drift = el.currentTime - expected;
      if (Math.abs(drift) > DRIFT.hardS && now - surface.lastHardSeekMs > DRIFT.hardCooldownMs) {
        el.currentTime = expected;
        el.playbackRate = layer.clip.speed;
        surface.lastHardSeekMs = now;
      } else {
        el.playbackRate = nudgedRate(layer.clip.speed, drift);
      }
      if (el.paused) void el.play().catch(() => undefined);
    }
  }

  private setVideoTime(video: HTMLVideoElement, sourceUs: number): void {
    const apply = () => {
      video.currentTime = toSeconds(sourceUs);
    };
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) apply();
    else video.addEventListener('loadedmetadata', apply, { once: true });
  }

  /** Fonte da imagem: o resultado com alfa, se o efeito vale, ou a mídia original. */
  private imageUrlFor(layer: { clip: Clip; asset: MediaAsset }) {
    const matte = activeMatte(layer.clip);
    if (!matte) return this.urlFor(layer.asset);
    const key = matteKey(matte);
    const cached = this.urls.get(key);
    if (cached === undefined && !this.pendingUrls.has(key)) {
      this.pendingUrls.add(key);
      const pending = this.resolveMatteUrl
        ? this.resolveMatteUrl(layer.asset, matte)
        : Promise.resolve({ error: 'Remoção de fundo indisponível.', code: 'MATTE_UNAVAILABLE' });
      void pending.then((result) => {
        this.pendingUrls.delete(key);
        this.urls.set(key, 'url' in result ? result.url : { error: result.error });
        this.render(this.snapshot.playing);
      });
    }
    return cached;
  }

  private requestUrl(asset: MediaAsset): void {
    const key = assetKey(asset);
    if (this.pendingUrls.has(key)) return;
    this.pendingUrls.add(key);
    void this.resolveUrl(asset).then((result) => {
      this.pendingUrls.delete(key);
      this.urls.set(key, 'url' in result ? result.url : { error: result.error });
      this.render(this.snapshot.playing);
    });
  }

  private cancelFrameCallback(): void {
    if (this.vfc) this.vfc.el.cancelVideoFrameCallback(this.vfc.id);
    this.vfc = null;
  }

  /** A cada quadro apresentado, verifica se o próximo passaria do ponto de saída. */
  private scheduleFrameCallback(): void {
    const video = this.primary?.el;
    if (!video || this.vfc) return;
    const id = video.requestVideoFrameCallback((_now, metadata) => {
      this.vfc = null;
      if (!this.snapshot.playing) return;
      const target = this.target();
      if (target.kind === 'clip' && target.clip.id === this.primary?.clipId) {
        const fps = target.asset.fps ?? this.project!.fps;
        // Um quadro da mídia avança `speed` vezes mais rápido na reprodução.
        const mediaFrameUs = frameDurationUs(fps);
        const mediaUs = metadata.mediaTime * US_PER_SECOND + imageOffsetUs(target.clip);
        if (mediaUs + mediaFrameUs > target.clip.sourceOutUs) {
          this.advanceTo(target.clipEndUs);
          return;
        }
      }
      this.scheduleFrameCallback();
    });
    this.vfc = { id, el: video };
  }

  private scheduleTick(): void {
    this.rafId = requestAnimationFrame(this.tick);
  }

  private readMeters(wallMs: number): void {
    if (wallMs - this.lastMeterMs < METER_INTERVAL_MS) return;
    this.lastMeterMs = wallMs;
    const reading = this.engine.read();
    if (!reading) return;
    const tracksHold: Record<string, number> = { ...this.meters.tracksHold };
    for (const [id, v] of Object.entries(reading.tracks)) {
      tracksHold[id] = Math.max(tracksHold[id] ?? 0, v);
    }
    this.meters = {
      tracks: reading.tracks,
      tracksHold,
      pre: reading.pre,
      post: reading.post,
      preHold: Math.max(this.meters.preHold, reading.pre),
      postHold: Math.max(this.meters.postHold, reading.post),
      reductionDb: reading.reductionDb,
      minReductionDb: Math.min(this.meters.minReductionDb, reading.reductionDb),
    };
    for (const l of this.meterListeners) l();
  }

  private tick = (wallMs: number): void => {
    this.rafId = null;
    if (!this.snapshot.playing || !this.project) return;
    const elapsedUs = Math.max(0, (wallMs - this.lastWallMs) * 1000);
    this.lastWallMs = wallMs;
    const end = this.durationUs();
    const target = this.target();
    const primary = this.primary;

    // Camada entrou ou saiu da composição: atualiza só as superfícies envolvidas.
    if (
      !this.transitioning &&
      this.layers()
        .map((l) => l.clip.id)
        .join('|') !== this.layerKey
    ) {
      this.renderVideo(true);
    } else if (target.kind === 'clip' && primary && !this.transitioning) {
      const video = primary.el;
      if (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const sourceUs = Math.round(video.currentTime * US_PER_SECOND) + imageOffsetUs(target.clip);
        const t = sourceToTimelineUs(target.clip, sourceUs);
        if (sourceUs >= target.clip.sourceOutUs || video.ended) {
          this.advanceTo(target.clipEndUs);
        } else if (t >= target.clip.timelineStartUs) {
          this.update({ timeUs: Math.min(t, target.clipEndUs) });
        }
      }
    } else if (target.kind === 'gap' || target.kind === 'missing') {
      // Lacunas e trechos ausentes avançam pelo relógio de parede, em preto.
      const limit =
        target.kind === 'gap' ? (target.nextStartUs ?? end) : Math.min(target.clipEndUs, end);
      const t = this.snapshot.timeUs + elapsedUs;
      if (t >= limit) this.advanceTo(limit);
      else this.update({ timeUs: Math.round(t) });
    } else if (target.kind === 'end') {
      this.update({ timeUs: end });
      this.pause();
      return;
    }
    if (this.snapshot.playing) {
      this.syncAudio(true);
      this.syncLowerLayers(wallMs);
      this.readMeters(wallMs);
      this.scheduleTick();
    }
  };

  /** Fim de um segmento: posiciona no próximo instante e continua (ou para no fim). */
  private advanceTo(timeUs: number): void {
    const end = this.durationUs();
    this.transitioning = true;
    this.update({ timeUs: Math.min(timeUs, end) });
    if (timeUs >= end) {
      this.transitioning = false;
      this.pause();
      return;
    }
    // Só a camada que terminou é trocada: as demais seguem tocando, sem seek.
    const finished = this.primary;
    if (finished) {
      finished.clipId = null;
      finished.el.pause();
    }
    this.render(true);
    this.transitioning = false;
    if (this.rafId === null) this.scheduleTick();
  }
}
