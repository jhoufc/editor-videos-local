/**
 * Controlador de reprodução: ÚNICA fonte do tempo atual (playhead).
 *
 * Imagem (D-080): cada faixa de vídeo tem até dois <video> ("slots"), SEMPRE mudos. Fora
 * das transições só um é usado; numa transição (CARTA 008, docs/22) os dois mostram os
 * lados, e a aparência vem de `transitionVisual` — a mesma função da exportação — aplicada
 * ao invólucro de cada <video> (opacidade, recorte, deslocamento) com soma aditiva
 * (`plus-lighter`) dentro do grupo isolado da faixa. Só este controlador define tempo,
 * fonte, seek e estilo: o React apenas monta os elementos.
 * Som (D-035/D-037/D-101): até duas vozes por faixa (<audio>), escravas do relógio, com
 * ganho da faixa × rampa da transição, ligadas ao grafo de mixagem.
 *
 * Relógio (D-039, D-080): o tempo vem do <video> do clipe atual da camada SUPERIOR
 * (t = início + (tempo_mídia − entrada) / velocidade); em lacunas, do relógio de parede.
 * Demais slots e vozes são escravos: desvio > 40 ms → ajuste fino de taxa (±4%);
 * > 200 ms → seek, no máximo um a cada 800 ms por elemento. Lado sem material fica parado.
 *
 * Transições (R8): o slot livre da faixa é posicionado no lado que entra até 1 s antes da
 * janela, escondido, para que a troca não custe um seek. Uma faixa em transição conta duas
 * decodificações no limite de camadas.
 *
 * Precisão (D-020): quadro exibido é melhor esforço do Chromium; troca de clipe sem
 * transição custa um seek (não é gapless, P-012).
 */
import { sequenceDurationUs } from '../../domain/edit';
import { activeMatte, type ClipMatte } from '../../domain/matte';
import {
  resolveAudioVoices,
  resolvePreview,
  resolveVisualTracks,
  sourceToTimelineUs,
  type PreviewTarget,
  type VisualPart,
  type VisualTrack,
} from '../../domain/preview';
import type { Clip, MediaAsset, Project } from '../../domain/project';
import { frameContaining, frameDurationUs, frameToUs, US_PER_SECOND } from '../../domain/time';
import { previewCss, type ClipTransform } from '../../domain/transform';
import {
  availableSource,
  effectiveTransitions,
  isBetweenKind,
  sideAt,
  transitionVisual,
  type SideVisual,
} from '../../domain/transitions';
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
/** Antecedência com que o lado que entra numa transição é posicionado (R8). */
export const TRANSITION_PRELOAD_US = 1_000_000;
/** Sufixo da segunda voz de áudio de uma faixa (transições). */
export const AUX_VOICE = '#b';
/**
 * Hipótese prática: decodificadores simultâneos custam caro. Acima disto a prévia mantém as
 * camadas superiores e avisa; a exportação inclui todas. Faixa em transição conta 2.
 */
export const MAX_PREVIEW_LAYERS = 4;

/** Um <video> de uma faixa. */
interface Slot {
  el: HTMLVideoElement;
  /** Fonte carregada no elemento. */
  url: string | null;
  /** Clipe posicionado; null força um seek na próxima renderização. */
  clipId: string | null;
  /** Clipe posicionado de antemão (escondido) para a próxima transição. */
  preloadClipId: string | null;
  lastHardSeekMs: number;
  onError: () => void;
}

interface TrackSurface {
  slots: (Slot | undefined)[];
  /** Grupo isolado da faixa (empilhamento) e cor sólida dos mergulhos. */
  root: HTMLElement | null;
  dip: HTMLElement | null;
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

const visualKey = (shown: VisualTrack[]) =>
  shown
    .map((v) => `${v.track.id}:${v.parts.map((p) => `${p.role}${p.clip.id}`).join(',')}`)
    .join('|');

/** Estilo do invólucro de um lado (coordenadas do canvas: o invólucro tem o tamanho dele). */
function styleSide(wrap: HTMLElement | null, side: SideVisual | null, additive: boolean): void {
  if (!wrap) return;
  const set = (key: 'opacity' | 'clipPath' | 'transform' | 'mixBlendMode', value: string) => {
    if (wrap.style[key] !== value) wrap.style[key] = value;
  };
  if (!side) {
    set('opacity', '0');
    return;
  }
  set('opacity', side.opacity >= 1 ? '' : side.opacity.toFixed(4));
  const left = side.clipLeft * 100;
  const right = (1 - side.clipRight) * 100;
  set(
    'clipPath',
    left <= 0 && right <= 0 ? '' : `inset(0 ${right.toFixed(3)}% 0 ${left.toFixed(3)}%)`,
  );
  set('transform', side.shiftX === 0 ? '' : `translateX(${(side.shiftX * 100).toFixed(3)}%)`);
  set('mixBlendMode', additive ? 'plus-lighter' : '');
}

const resetSide = (wrap: HTMLElement | null) => {
  if (!wrap) return;
  wrap.style.opacity = '';
  wrap.style.clipPath = '';
  wrap.style.transform = '';
  wrap.style.mixBlendMode = '';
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
  private readonly surfaces = new Map<string, TrackSurface>();
  /** Slot do clipe atual da camada superior: dono do relógio da prévia. */
  private primarySlot: Slot | null = null;
  /** Por faixa: clipe → slot que o mostra (resultado da última renderização). */
  private assignment = new Map<string, Map<string, Slot>>();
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

  private allSlots(): Slot[] {
    return [...this.surfaces.values()].flatMap((s) => s.slots.filter((x): x is Slot => !!x));
  }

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
    for (const slot of this.allSlots()) {
      release(slot.el);
      slot.url = null;
      slot.clipId = null;
      slot.preloadClipId = null;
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
  private surface(trackId: string): TrackSurface {
    let surface = this.surfaces.get(trackId);
    if (!surface) {
      surface = { slots: [], root: null, dip: null };
      this.surfaces.set(trackId, surface);
    }
    return surface;
  }

  /** <video> de uma faixa: slot 0 (principal) ou 1 (lado extra das transições). */
  attachSurface(trackId: string, el: HTMLVideoElement | null, slot: 0 | 1 = 0): void {
    const surface = this.surface(trackId);
    const previous = surface.slots[slot];
    if (previous?.el === el) return;
    if (previous) {
      previous.el.removeEventListener('error', previous.onError);
      previous.el.pause();
      previous.el.removeAttribute('src');
      previous.el.load();
      surface.slots[slot] = undefined;
      if (this.primarySlot === previous) this.setPrimary(null);
      this.assignment.delete(trackId);
    }
    if (!el) {
      if (!surface.slots.some(Boolean) && !surface.root) this.surfaces.delete(trackId);
      return;
    }
    el.muted = true; // o som vem das vozes do mixer (sem duplicação)
    el.style.visibility = 'hidden';
    el.dataset.testid = 'preview-layer';
    const onError = () => this.onSurfaceError(trackId, slot);
    el.addEventListener('error', onError);
    surface.slots[slot] = {
      el,
      url: null,
      clipId: null,
      preloadClipId: null,
      lastHardSeekMs: 0,
      onError,
    };
    this.renderVideo(this.snapshot.playing);
  }

  /** Grupo da faixa no monitor: empilhamento e cor dos mergulhos (Escurecer/Clarear). */
  attachTrackLayer(trackId: string, parts: { root: HTMLElement; dip: HTMLElement } | null): void {
    const surface = this.surface(trackId);
    surface.root = parts?.root ?? null;
    surface.dip = parts?.dip ?? null;
    if (!parts && !surface.slots.some(Boolean)) this.surfaces.delete(trackId);
    else this.renderVideo(this.snapshot.playing);
  }

  /** Mídia exibida num slot da faixa agora (para medir a proporção decodificada). */
  assetOnSurface(trackId: string, slot: 0 | 1 = 0): string | undefined {
    const target = this.surfaces.get(trackId)?.slots[slot];
    const map = this.assignment.get(trackId);
    if (!target || !map || !this.project) return undefined;
    const clipId = [...map.entries()].find(([, s]) => s === target)?.[0];
    return this.project.clips.find((c) => c.id === clipId)?.assetId;
  }

  private setPrimary(slot: Slot | null): void {
    if (this.primarySlot === slot) return;
    if (this.primarySlot) this.primarySlot.el.dataset.testid = 'preview-layer';
    this.primarySlot = slot;
    if (slot) slot.el.dataset.testid = 'preview-video';
  }

  private get primary(): Slot | undefined {
    return this.primarySlot ?? undefined;
  }

  private forgetPositions(): void {
    for (const slot of this.allSlots()) {
      slot.clipId = null;
      slot.preloadClipId = null;
    }
  }

  /** Faixas que a prévia mostra agora (de baixo para cima), dentro do limite. */
  private visuals(): { shown: VisualTrack[]; omitted: number } {
    if (!this.project) return { shown: [], omitted: 0 };
    const all = resolveVisualTracks(this.project, this.snapshot.timeUs);
    let budget = MAX_PREVIEW_LAYERS;
    let cut = all.length;
    for (let i = all.length - 1; i >= 0; i--) {
      const cost = all[i]!.parts.length;
      if (cost > budget) break;
      budget -= cost;
      cut = i;
    }
    return { shown: all.slice(cut), omitted: cut };
  }

  /** Áudio: <audio> principal (`trackId`) ou extra (`trackId#b`). */
  attachAudio(key: string, el: HTMLAudioElement | null): void {
    const previous = this.audioEls.get(key);
    if (previous === el) return;
    if (previous) {
      previous.pause();
      const handler = this.voiceErrorHandlers.get(key);
      if (handler) previous.removeEventListener('error', handler);
      this.engine.detach(key);
      this.audioEls.delete(key);
    }
    if (!el) return;
    el.crossOrigin = 'anonymous';
    el.preservesPitch = true;
    const handler = () => this.onVoiceError(el);
    el.addEventListener('error', handler);
    this.voiceErrorHandlers.set(key, handler);
    this.audioEls.set(key, el);
    this.engine.attach(key, el);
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
   * <video>: não dispara seek, não toca no grafo de áudio nem cria processos.
   */
  previewTransform(clipId: string, transform: ClipTransform | null): void {
    this.transformDraft = transform ? { clipId, transform } : null;
    const clip = this.project?.clips.find((c) => c.id === clipId);
    const slot = this.assignment.get(clip?.trackId ?? '')?.get(clipId);
    if (clip && slot) this.applyTransform(slot.el, clip);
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
    for (const slot of this.allSlots()) slot.el.pause();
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
    for (const [id, surface] of [...this.surfaces]) {
      surface.slots.forEach((_, i) => this.attachSurface(id, null, i as 0 | 1));
      this.attachTrackLayer(id, null);
    }
    for (const id of [...this.audioEls.keys()]) this.attachAudio(id, null);
    this.engine.dispose();
    this.listeners.clear();
    this.meterListeners.clear();
  }

  // ---- erros de decodificação ----
  private partOnSlot(trackId: string, slot: Slot): VisualPart | undefined {
    const map = this.assignment.get(trackId);
    const clipId = map && [...map.entries()].find(([, s]) => s === slot)?.[0];
    return this.visuals()
      .shown.find((v) => v.track.id === trackId)
      ?.parts.find((p) => p.clip.id === clipId);
  }

  private onSurfaceError(trackId: string, index: 0 | 1): void {
    const slot = this.surfaces.get(trackId)?.slots[index];
    if (!slot?.url || !this.project) return;
    const part = this.partOnSlot(trackId, slot);
    const code = slot.el.error?.code;
    const stops = slot === this.primarySlot;
    slot.url = null;
    slot.clipId = null;
    // Falha numa camada inferior não interrompe a reprodução das demais.
    if (stops) this.pause();
    if (!part) return;
    const matte = activeMatte(part.clip);
    this.urls.set(matte ? matteKey(matte) : assetKey(part.asset), {
      error: mediaErrorMessage('video', code),
    });
    if (code === 2 && !matte) this.recheckAsset(part.asset);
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

  /**
   * Vozes: até duas por faixa, escravas do relógio. Ganho = volume da faixa (ou o rascunho
   * do arraste) × rampa da transição; mudo = 0.
   */
  private syncAudio(playing: boolean): void {
    if (!this.project) {
      for (const el of this.audioEls.values()) el.pause();
      return;
    }
    const now = performance.now();
    const voices = resolveAudioVoices(this.project, this.snapshot.timeUs);
    for (const track of this.project.tracks) {
      const keys = [track.id, `${track.id}${AUX_VOICE}`].filter((k) => this.audioEls.has(k));
      const mine = voices.filter((v) => v.track.id === track.id);
      // Afinidade: o elemento que já toca o clipe continua com ele (sem seek na troca).
      const pairs = new Map<string, (typeof mine)[number]>();
      for (const voice of mine) {
        const key = keys.find(
          (k) => !pairs.has(k) && this.audioEls.get(k)!.dataset.voiceClip === voice.clip.id,
        );
        if (key) pairs.set(key, voice);
      }
      for (const voice of mine) {
        if ([...pairs.values()].includes(voice)) continue;
        const key = keys.find((k) => !pairs.has(k));
        if (key) pairs.set(key, voice);
      }
      const volume = track.muted ? 0 : (this.gainOverride.get(track.id) ?? track.volume);
      for (const key of keys) {
        const el = this.audioEls.get(key)!;
        const voice = pairs.get(key);
        if (!voice) {
          this.engine.setGain(key, 0);
          if (!el.paused) el.pause();
          continue;
        }
        this.engine.setGain(key, volume * voice.envelope);
        const assetK = assetKey(voice.asset);
        const cached = this.urlFor(voice.asset);
        if (cached === undefined || typeof cached !== 'string' || this.audioErrors.has(assetK)) {
          if (!el.paused) el.pause();
          continue;
        }
        if (el.dataset.src !== cached) {
          el.src = cached;
          el.dataset.src = cached;
          el.dataset.voiceClip = '';
        }
        const expected = toSeconds(voice.sourceUs);
        if (!playing) {
          if (!el.paused) el.pause();
          if (
            el.dataset.voiceClip !== voice.clip.id ||
            Math.abs(el.currentTime - expected) > 0.02
          ) {
            el.currentTime = expected;
            el.dataset.voiceClip = voice.clip.id;
          }
          el.playbackRate = voice.speed;
          continue;
        }
        if (el.dataset.voiceClip !== voice.clip.id) {
          el.currentTime = expected;
          el.dataset.voiceClip = voice.clip.id;
          el.playbackRate = voice.speed;
          this.lastHardSeekMs.set(key, now);
        } else if (!el.seeking && el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
          const drift = el.currentTime - expected;
          const lastHard = this.lastHardSeekMs.get(key) ?? 0;
          if (Math.abs(drift) > DRIFT.hardS && now - lastHard > DRIFT.hardCooldownMs) {
            el.currentTime = expected;
            el.playbackRate = voice.speed;
            this.lastHardSeekMs.set(key, now);
          } else {
            el.playbackRate = nudgedRate(voice.speed, drift);
          }
        }
        if (el.paused) void el.play().catch(() => undefined);
      }
    }
  }

  private hide(slot: Slot): void {
    slot.el.pause();
    slot.el.style.visibility = 'hidden';
    slot.clipId = null;
  }

  /** Slot de cada parte: quem já mostra o clipe, depois quem já tem a mídia, depois o livre. */
  private assign(surface: TrackSurface, parts: VisualPart[]): Map<string, Slot> {
    const slots = surface.slots.filter((s): s is Slot => !!s);
    const map = new Map<string, Slot>();
    const taken = new Set<Slot>();
    const pick = (part: VisualPart, test: (s: Slot) => boolean) => {
      if (map.has(part.clip.id)) return;
      const slot = slots.find((s) => !taken.has(s) && test(s));
      if (slot) {
        map.set(part.clip.id, slot);
        taken.add(slot);
      }
    };
    for (const p of parts) pick(p, (s) => s.clipId === p.clip.id || s.preloadClipId === p.clip.id);
    for (const p of parts) {
      const url = this.urls.get(
        activeMatte(p.clip) ? matteKey(activeMatte(p.clip)!) : assetKey(p.asset),
      );
      pick(p, (s) => typeof url === 'string' && s.url === url);
    }
    for (const p of parts) pick(p, () => true);
    return map;
  }

  /** Aparência da faixa: sem transição, invólucros neutros; com, `transitionVisual`. */
  private applyLook(
    surface: TrackSurface,
    visual: VisualTrack | null,
    map?: Map<string, Slot>,
  ): void {
    const wrapOf = (slot: Slot | undefined) =>
      surface.root && slot ? (slot.el.parentElement as HTMLElement | null) : null;
    const dip = surface.dip;
    const transition = visual?.transition;
    if (!transition || !map) {
      for (const slot of surface.slots) resetSide(wrapOf(slot));
      if (dip && dip.style.visibility !== 'hidden') dip.style.visibility = 'hidden';
      return;
    }
    const kind = transition.transition.kind;
    const look = transitionVisual(kind, transition.progress);
    const additive = isBetweenKind(kind);
    for (const part of visual.parts) {
      const side = part.role === 'from' ? look.from : look.to;
      styleSide(wrapOf(map.get(part.clip.id)), side, additive);
    }
    if (dip) {
      if (look.color) {
        dip.style.visibility = 'visible';
        dip.style.background = look.color.hex;
        dip.style.opacity = look.color.opacity.toFixed(4);
        dip.style.mixBlendMode = 'plus-lighter';
      } else if (dip.style.visibility !== 'hidden') {
        dip.style.visibility = 'hidden';
      }
    }
  }

  /** Instante a mostrar com a imagem parada: meio do quadro, sem sair do material. */
  private stillSourceUs(part: VisualPart): number {
    if (part.frozen || !this.project) return part.sourceUs;
    const half = Math.floor((frameDurationUs(this.project.fps) / 2) * part.clip.speed);
    const limit =
      part.role === 'plain'
        ? part.clip.sourceOutUs - 1
        : availableSource(part.clip, part.asset).hi - 1;
    return Math.min(part.sourceUs + half, limit);
  }

  /** Coloca cada slot no estado correto para o tempo atual. */
  private renderVideo(playing: boolean): void {
    if (!this.project) return;
    const target = this.target();
    const { shown, omitted } = this.visuals();
    this.layerKey = visualKey(shown);
    const used = new Set<Slot>();
    const assignment = new Map<string, Map<string, Slot>>();
    let lowerProblem: string | null = null;

    shown.forEach((visual, index) => {
      const surface = this.surfaces.get(visual.track.id);
      if (!surface) return;
      const map = this.assign(surface, visual.parts);
      assignment.set(visual.track.id, map);
      if (surface.root) surface.root.style.zIndex = String(index);
      for (const part of visual.parts) {
        const slot = map.get(part.clip.id);
        if (!slot) continue;
        used.add(slot);
        const cached = this.imageUrlFor(part);
        if (typeof cached !== 'string') {
          this.hide(slot);
          if (cached) lowerProblem = cached.error;
          continue;
        }
        const { el } = slot;
        if (slot.url !== cached) {
          slot.url = cached;
          slot.clipId = null;
          slot.preloadClipId = null;
          el.src = cached;
        }
        // Posicionado de antemão para esta transição: assume sem seek.
        const adopted = slot.preloadClipId === part.clip.id && slot.clipId !== part.clip.id;
        if (adopted) slot.clipId = part.clip.id;
        slot.preloadClipId = null;
        el.style.visibility = 'visible';
        el.style.zIndex = String(index);
        this.applyTransform(el, part.clip);
        el.playbackRate = part.clip.speed;
        const runs = playing && !part.frozen;
        if (slot.clipId !== part.clip.id || !runs) {
          if (!(adopted && runs)) {
            const sourceUs = runs ? part.sourceUs : this.stillSourceUs(part);
            this.setVideoTime(el, sourceUs - imageOffsetUs(part.clip));
          }
          slot.clipId = part.clip.id;
        }
        if (runs) void el.play().catch(() => undefined);
        else el.pause();
      }
      this.applyLook(surface, visual, map);
    });
    this.assignment = assignment;
    for (const [trackId, surface] of this.surfaces) {
      for (const slot of surface.slots) if (slot && !used.has(slot)) this.hide(slot);
      if (!assignment.has(trackId)) this.applyLook(surface, null);
    }

    // Relógio: o clipe atual (o mesmo de `resolvePreview`) da camada superior.
    const top = shown[shown.length - 1];
    const clockClip = target.kind === 'clip' ? target.clip.id : undefined;
    const clockSlot = top && clockClip ? assignment.get(top.track.id)?.get(clockClip) : undefined;
    this.setPrimary(clockSlot?.url ? clockSlot : null);
    this.update({ omittedLayers: omitted });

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

  /**
   * Slots escravos seguem o relógio como as vozes de áudio (D-080); lado sem material fica
   * parado no quadro disponível. A aparência das transições acompanha o progresso.
   */
  private syncSlaves(now: number): void {
    for (const visual of this.visuals().shown) {
      const surface = this.surfaces.get(visual.track.id);
      const map = this.assignment.get(visual.track.id);
      if (!surface || !map) continue;
      this.applyLook(surface, visual, map);
      for (const part of visual.parts) {
        const slot = map.get(part.clip.id);
        if (!slot?.url || slot.clipId !== part.clip.id || slot === this.primarySlot) continue;
        const { el } = slot;
        if (el.seeking || el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) continue;
        const expected = toSeconds(part.sourceUs - imageOffsetUs(part.clip));
        if (part.frozen) {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - expected) > 0.05) el.currentTime = expected;
          continue;
        }
        const drift = el.currentTime - expected;
        if (Math.abs(drift) > DRIFT.hardS && now - slot.lastHardSeekMs > DRIFT.hardCooldownMs) {
          el.currentTime = expected;
          el.playbackRate = part.clip.speed;
          slot.lastHardSeekMs = now;
        } else {
          el.playbackRate = nudgedRate(part.clip.speed, drift);
        }
        if (el.paused) void el.play().catch(() => undefined);
      }
    }
  }

  /** R8: posiciona, escondido, o clipe que vai entrar numa transição próxima. */
  private preloadUpcoming(): void {
    const project = this.project;
    if (!project) return;
    const t = this.snapshot.timeUs;
    for (const { transition, window, trackId } of effectiveTransitions(project)) {
      if (transition.fromClipId === null || transition.toClipId === null) continue;
      if (window.startUs <= t || window.startUs - t > TRANSITION_PRELOAD_US) continue;
      const surface = this.surfaces.get(trackId);
      if (!surface) continue;
      const clip = project.clips.find((c) => c.id === transition.toClipId);
      const side = sideAt(project, clip, window.startUs);
      if (!side) continue;
      const slots = surface.slots.filter((s): s is Slot => !!s);
      if (slots.some((s) => s.clipId === side.clip.id || s.preloadClipId === side.clip.id))
        continue;
      const busy = new Set(this.assignment.get(trackId)?.values() ?? []);
      const free = slots.find((s) => !busy.has(s));
      const url = free && this.imageUrlFor(side);
      if (!free || typeof url !== 'string') continue;
      if (free.url !== url) {
        free.url = url;
        free.el.src = url;
      }
      free.clipId = null;
      free.preloadClipId = side.clip.id;
      free.el.pause();
      free.el.style.visibility = 'hidden';
      free.el.playbackRate = side.clip.speed;
      this.setVideoTime(free.el, side.sourceUs - imageOffsetUs(side.clip));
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
    // As duas vozes de uma faixa aparecem como um só medidor (o maior pico).
    const tracks: Record<string, number> = {};
    for (const [key, v] of Object.entries(reading.tracks)) {
      const id = key.endsWith(AUX_VOICE) ? key.slice(0, -AUX_VOICE.length) : key;
      tracks[id] = Math.max(tracks[id] ?? 0, v);
    }
    const tracksHold: Record<string, number> = { ...this.meters.tracksHold };
    for (const [id, v] of Object.entries(tracks)) {
      tracksHold[id] = Math.max(tracksHold[id] ?? 0, v);
    }
    this.meters = {
      tracks,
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

    // Camada ou lado de transição entrou/saiu: atualiza só os slots envolvidos.
    if (!this.transitioning && visualKey(this.visuals().shown) !== this.layerKey) {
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
      this.syncSlaves(wallMs);
      this.preloadUpcoming();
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
    // Só a camada que terminou é trocada: as demais seguem tocando, sem seek. Se o clipe
    // continua como lado de uma transição, o slot dele segue tocando as alças.
    const finished = this.primary;
    const stillShown =
      finished &&
      [...this.assignment.values()].some((map) =>
        this.visuals().shown.some((v) =>
          v.parts.some((p) => map.get(p.clip.id) === finished && p.clip.id === finished.clipId),
        ),
      );
    if (finished && !stillShown) {
      finished.clipId = null;
      finished.el.pause();
    }
    this.render(true);
    this.transitioning = false;
    if (this.rafId === null) this.scheduleTick();
  }
}
