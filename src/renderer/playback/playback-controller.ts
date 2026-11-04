/**
 * Controlador de reprodução: ÚNICA fonte do tempo atual (playhead).
 *
 * Imagem (D-027): um único <video>, SEMPRE mudo, mostra a camada visível de
 * `resolvePreview`, com playbackRate = velocidade do clipe.
 * Som (D-035/D-037): um <audio> por faixa (vídeo e áudio) toca a fonte que
 * `resolveAudioSources` indica para aquela faixa — inclusive vídeos encobertos —
 * e passa pelo grafo de mixagem (ganho, limitador, clipper). Como o <video> é mudo,
 * nenhuma mídia toca duas vezes.
 *
 * Relógio (D-039): dentro de um clipe visível, o tempo vem do <video>
 * (t = início + (tempo_mídia − entrada) / velocidade); em lacunas, do relógio de
 * parede. As vozes de áudio são escravas: desvio > 40 ms → ajuste fino de taxa
 * (±4%); > 200 ms → seek, no máximo um a cada 800 ms por voz.
 *
 * Precisão (D-020): quadro exibido é melhor esforço do Chromium; troca de clipe
 * custa um seek (não é gapless, P-012).
 */
import { sequenceDurationUs } from '../../domain/edit';
import {
  resolveAudioSources,
  resolvePreview,
  sourceToTimelineUs,
  type PreviewTarget,
} from '../../domain/preview';
import type { MediaAsset, Project } from '../../domain/project';
import { frameContaining, frameDurationUs, frameToUs, US_PER_SECOND } from '../../domain/time';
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

const toSeconds = (us: number) => us / US_PER_SECOND;
const assetKey = (asset: MediaAsset) => `${asset.id}|${asset.path}`;
const METER_INTERVAL_MS = 60;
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
  };
  private meters: MeterSnapshot = EMPTY_METERS;
  private readonly listeners = new Set<Listener>();
  private readonly meterListeners = new Set<Listener>();
  private video: HTMLVideoElement | null = null;
  private project: Project | null = null;
  private readonly urls = new Map<string, string | { error: string }>();
  private readonly pendingUrls = new Set<string>();
  private loadedUrl: string | null = null;
  private activeClipId: string | null = null;
  private rafId: number | null = null;
  private vfcId: number | null = null;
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
    if (this.video) release(this.video);
    this.loadedUrl = null;
    for (const el of this.audioEls.values()) {
      release(el);
      el.dataset.src = '';
      el.dataset.voiceClip = '';
    }
  }

  /** Volume provisório durante o arraste do controle (ainda não confirmado no projeto). */
  private readonly gainOverride = new Map<string, number>();

  constructor(private readonly resolveUrl: UrlResolver) {}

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
      next.audioIssues === this.snapshot.audioIssues
    ) {
      return;
    }
    this.snapshot = next;
    for (const l of this.listeners) l();
  }

  // ---- ligação com React ----
  attachVideo(video: HTMLVideoElement | null): void {
    if (this.video === video) return;
    this.video?.removeEventListener('error', this.onVideoError);
    this.video = video;
    this.loadedUrl = null;
    this.activeClipId = null;
    if (video) {
      video.muted = true; // o som vem das vozes do mixer (sem duplicação)
      video.addEventListener('error', this.onVideoError);
      this.render(false);
    }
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
    this.activeClipId = null;
    this.render(this.snapshot.playing);
  }

  /** Volume provisório durante o arraste (null = usar o valor do projeto). */
  previewTrackVolume(trackId: string, volume: number | null): void {
    if (volume === null) this.gainOverride.delete(trackId);
    else this.gainOverride.set(trackId, volume);
    this.syncAudio(this.snapshot.playing);
  }

  durationUs(): number {
    return this.project ? sequenceDurationUs(this.project) : 0;
  }

  // ---- comandos ----
  seek(timeUs: number): void {
    if (!this.project) return;
    const clamped = Math.min(Math.max(0, Math.round(timeUs)), this.durationUs());
    this.update({ timeUs: clamped });
    this.activeClipId = null;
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
    this.activeClipId = null;
    for (const el of this.audioEls.values()) el.dataset.voiceClip = '';
    this.render(true);
    this.scheduleTick();
  }

  pause(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.cancelFrameCallback();
    this.video?.pause();
    for (const el of this.audioEls.values()) el.pause();
    if (this.snapshot.playing) {
      this.update({ playing: false });
      // Mostra exatamente o quadro do playhead após pausar.
      this.activeClipId = null;
      this.render(false);
    }
  }

  toggle(): void {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  dispose(): void {
    this.pause();
    this.attachVideo(null);
    for (const id of [...this.audioEls.keys()]) this.attachAudio(id, null);
    this.engine.dispose();
    this.listeners.clear();
    this.meterListeners.clear();
  }

  // ---- erros de decodificação ----
  private onVideoError = (): void => {
    const video = this.video;
    if (!video || !this.loadedUrl || !this.project) return;
    const target = this.target();
    const code = video.error?.code;
    this.loadedUrl = null;
    this.activeClipId = null;
    this.pause();
    if (target.kind !== 'clip') return;
    const key = assetKey(target.asset);
    this.urls.set(key, { error: mediaErrorMessage('video', code) });
    if (code === 2) this.recheckAsset(target.asset);
    this.render(false);
  };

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

  /** Coloca o <video> no estado correto para o tempo atual (camada visível). */
  private renderVideo(playing: boolean): void {
    const video = this.video;
    if (!video || !this.project) return;
    const target = this.target();

    if (target.kind !== 'clip') {
      video.pause();
      this.activeClipId = null;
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

    const cached = this.urlFor(target.asset);
    if (cached === undefined) {
      this.update({ status: 'loading', message: null });
      return;
    }
    if (typeof cached !== 'string') {
      video.pause();
      this.update({ status: 'error', message: cached.error });
      return;
    }

    if (this.loadedUrl !== cached) {
      this.loadedUrl = cached;
      video.src = cached;
    }
    this.update({ status: 'clip', message: null });

    const fps = this.project.fps;
    // Parado: mira o meio do quadro do projeto (convertido para a mídia pela
    // velocidade) para não exibir o quadro anterior; nunca além da saída.
    const sourceUs = playing
      ? target.sourceUs
      : Math.min(
          target.sourceUs + Math.floor((frameDurationUs(fps) / 2) * target.clip.speed),
          target.clip.sourceOutUs - 1,
        );

    video.playbackRate = target.clip.speed;
    if (this.activeClipId !== target.clip.id || !playing) {
      this.activeClipId = target.clip.id;
      this.setVideoTime(video, sourceUs);
    }
    if (playing) {
      void video.play().catch(() => undefined);
      this.scheduleFrameCallback();
    } else {
      video.pause();
    }
  }

  private setVideoTime(video: HTMLVideoElement, sourceUs: number): void {
    const apply = () => {
      video.currentTime = toSeconds(sourceUs);
    };
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) apply();
    else video.addEventListener('loadedmetadata', apply, { once: true });
  }

  private requestUrl(asset: MediaAsset): void {
    const key = assetKey(asset);
    if (this.pendingUrls.has(key)) return;
    this.pendingUrls.add(key);
    void this.resolveUrl(asset).then((result) => {
      this.pendingUrls.delete(key);
      this.urls.set(key, 'url' in result ? result.url : { error: result.error });
      this.activeClipId = null;
      this.render(this.snapshot.playing);
    });
  }

  private cancelFrameCallback(): void {
    if (this.vfcId !== null && this.video) this.video.cancelVideoFrameCallback(this.vfcId);
    this.vfcId = null;
  }

  /** A cada quadro apresentado, verifica se o próximo passaria do ponto de saída. */
  private scheduleFrameCallback(): void {
    const video = this.video;
    if (!video || this.vfcId !== null) return;
    this.vfcId = video.requestVideoFrameCallback((_now, metadata) => {
      this.vfcId = null;
      if (!this.snapshot.playing) return;
      const target = this.target();
      if (target.kind === 'clip' && target.clip.id === this.activeClipId) {
        const fps = target.asset.fps ?? this.project!.fps;
        // Um quadro da mídia avança `speed` vezes mais rápido na reprodução.
        const mediaFrameUs = frameDurationUs(fps);
        if (metadata.mediaTime * US_PER_SECOND + mediaFrameUs > target.clip.sourceOutUs) {
          this.advanceTo(target.clipEndUs);
          return;
        }
      }
      this.scheduleFrameCallback();
    });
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

    if (target.kind === 'clip' && target.clip.id !== this.activeClipId && !this.transitioning) {
      // Outra camada passou a ser a visível (composição): troca a fonte do <video>.
      this.renderVideo(true);
    } else if (target.kind === 'clip' && this.video && !this.transitioning) {
      const video = this.video;
      if (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const sourceUs = Math.round(video.currentTime * US_PER_SECOND);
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
      this.readMeters(wallMs);
      this.scheduleTick();
    }
  };

  /** Fim de um segmento: posiciona no próximo instante e continua (ou para no fim). */
  private advanceTo(timeUs: number): void {
    const end = this.durationUs();
    this.transitioning = true;
    this.update({ timeUs: Math.min(timeUs, end) });
    this.activeClipId = null;
    if (timeUs >= end) {
      this.transitioning = false;
      this.pause();
      return;
    }
    this.video?.pause();
    this.render(true);
    this.transitioning = false;
    if (this.rafId === null) this.scheduleTick();
  }
}
