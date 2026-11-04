/**
 * Controlador de reprodução: ÚNICA fonte do tempo atual (playhead).
 * Usa um único <video> para a faixa de vídeo superior (D-019). O que exibir em
 * cada instante vem de `resolvePreview` (domínio); este módulo só sincroniza
 * o elemento de mídia com o modelo.
 *
 * Precisão (D-020): navegação e playhead usam a grade de quadros do projeto;
 * o quadro exibido é o que o Chromium decodifica para o instante pedido
 * (melhor esforço, não garantido quadro-exato). Na reprodução, a troca no ponto
 * de saída é verificada a cada quadro apresentado (requestVideoFrameCallback),
 * com tolerância de até 1 quadro da mídia.
 */
import { sequenceDurationUs } from '../../domain/edit';
import {
  resolveAudio,
  resolvePreview,
  sourceToTimelineUs,
  type PreviewTarget,
} from '../../domain/preview';
import type { MediaAsset, Project } from '../../domain/project';
import { frameContaining, frameDurationUs, frameToUs, US_PER_SECOND } from '../../domain/time';

export type MonitorStatus = 'empty' | 'loading' | 'clip' | 'gap' | 'missing' | 'error';

export interface PlaybackSnapshot {
  timeUs: number;
  playing: boolean;
  status: MonitorStatus;
  message: string | null;
}

type Listener = () => void;

/** Desvio máximo tolerado entre um <audio> de faixa e o relógio da sequência (D-028). */
export const AUDIO_DRIFT_TOLERANCE_S = 0.12;
type UrlResolver = (asset: MediaAsset) => Promise<{ url: string } | { error: string }>;

const toSeconds = (us: number) => us / US_PER_SECOND;

export class PlaybackController {
  private snapshot: PlaybackSnapshot = {
    timeUs: 0,
    playing: false,
    status: 'empty',
    message: null,
  };
  private readonly listeners = new Set<Listener>();
  private video: HTMLVideoElement | null = null;
  private project: Project | null = null;
  private readonly urls = new Map<string, string | { error: string }>();
  private readonly pendingUrls = new Set<string>();
  private loadedUrl: string | null = null;
  private activeClipId: string | null = null;
  private rafId: number | null = null;
  private vfcId: number | null = null;
  private lastWallMs = 0;
  private transitioning = false;
  /** Um <audio> por faixa de áudio, escravo do relógio da sequência. */
  private readonly audioEls = new Map<string, HTMLAudioElement>();

  constructor(private readonly resolveUrl: UrlResolver) {}

  // ---- assinatura (useSyncExternalStore) ----
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): PlaybackSnapshot => this.snapshot;

  private update(partial: Partial<PlaybackSnapshot>): void {
    const next = { ...this.snapshot, ...partial };
    if (
      next.timeUs === this.snapshot.timeUs &&
      next.playing === this.snapshot.playing &&
      next.status === this.snapshot.status &&
      next.message === this.snapshot.message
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
      video.addEventListener('error', this.onVideoError);
      this.render(false);
    }
  }

  attachAudio(trackId: string, el: HTMLAudioElement | null): void {
    const previous = this.audioEls.get(trackId);
    if (previous === el) return;
    previous?.pause();
    if (el) {
      this.audioEls.set(trackId, el);
      this.syncAudio(this.snapshot.playing);
    } else {
      this.audioEls.delete(trackId);
    }
  }

  setProject(project: Project | null): void {
    const projectChanged = project?.id !== this.project?.id;
    this.project = project;
    if (projectChanged) {
      this.urls.clear();
      this.pause();
      this.update({ timeUs: 0 });
    }
    if (!project) {
      this.update({ status: 'empty', message: null, playing: false });
      return;
    }
    const end = sequenceDurationUs(project);
    if (this.snapshot.timeUs > end) this.update({ timeUs: end });
    // Edições mudam o que está sob o playhead; reposiciona a mídia.
    this.activeClipId = null;
    this.render(this.snapshot.playing);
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
    this.update({ playing: true });
    this.lastWallMs = performance.now();
    this.activeClipId = null;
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
    this.listeners.clear();
  }

  // ---- sincronização com o <video> ----
  private onVideoError = (): void => {
    if (!this.video || !this.loadedUrl) return;
    const assetId = [...this.urls.entries()].find(([, v]) => v === this.loadedUrl)?.[0];
    if (assetId) {
      this.urls.set(assetId, {
        error:
          'A prévia não consegue decodificar este arquivo (codec ou formato não suportado pelo mecanismo de prévia).',
      });
    }
    this.loadedUrl = null;
    this.activeClipId = null;
    this.pause();
    this.render(false);
  };

  private target(): PreviewTarget {
    return this.project ? resolvePreview(this.project, this.snapshot.timeUs) : { kind: 'end' };
  }

  /** Sincroniza vídeo e áudio com o tempo atual. */
  private render(playing: boolean): void {
    this.renderVideo(playing);
    this.syncAudio(playing);
  }

  /**
   * Faixas de áudio: cada <audio> toca o clipe ativo da sua faixa no instante da
   * sequência; desvio acima da tolerância é corrigido com seek; sem clipe → pausa.
   */
  private syncAudio(playing: boolean): void {
    if (!this.project) {
      for (const el of this.audioEls.values()) el.pause();
      return;
    }
    for (const target of resolveAudio(this.project, this.snapshot.timeUs)) {
      const el = this.audioEls.get(target.track.id);
      if (!el) continue;
      if (!target.clip || !target.asset || target.sourceUs === undefined) {
        if (!el.paused) el.pause();
        continue;
      }
      const cached = this.urls.get(target.asset.id);
      if (cached === undefined) {
        this.requestUrl(target.asset);
        el.pause();
        continue;
      }
      if (typeof cached !== 'string') {
        el.pause();
        continue;
      }
      if (el.dataset.src !== cached) {
        el.src = cached;
        el.dataset.src = cached;
      }
      const expected = toSeconds(target.sourceUs);
      if (
        el.dataset.clipId !== target.clip.id ||
        !playing ||
        Math.abs(el.currentTime - expected) > AUDIO_DRIFT_TOLERANCE_S
      ) {
        el.currentTime = expected;
        el.dataset.clipId = target.clip.id;
      }
      if (playing && el.paused) void el.play().catch(() => undefined);
      if (!playing && !el.paused) el.pause();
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

    const cached = this.urls.get(target.asset.id);
    if (cached === undefined) {
      this.update({ status: 'loading', message: null });
      this.requestUrl(target.asset);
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
    // Parado: mira o meio do quadro do projeto para evitar exibir o quadro anterior
    // por arredondamento no limite; sem ultrapassar o ponto de saída.
    const sourceUs = playing
      ? target.sourceUs
      : Math.min(
          target.sourceUs + Math.floor(frameDurationUs(fps) / 2),
          target.clip.sourceOutUs - 1,
        );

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
    if (this.pendingUrls.has(asset.id)) return;
    this.pendingUrls.add(asset.id);
    void this.resolveUrl(asset).then((result) => {
      this.pendingUrls.delete(asset.id);
      this.urls.set(asset.id, 'url' in result ? result.url : { error: result.error });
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
