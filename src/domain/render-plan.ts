/**
 * Plano de renderização (CARTA 005, D-043). Representação intermediária, pura e
 * independente de DOM/FFmpeg, construída a partir de um SNAPSHOT do projeto.
 *
 * Mesma semântica da prévia (docs/14):
 * - Imagem: a timeline é fatiada nas bordas dos clipes de vídeo; cada fatia é
 *   resolvida por `resolvePreview` (a MESMA função do monitor) → clipe visível ou preto.
 * - Som: cada clipe (de qualquer faixa) cuja mídia tem áudio e cuja faixa tem
 *   ganho > 0 é uma fonte durante todo o seu intervalo — exatamente o conjunto que
 *   `resolveAudioSources` devolve instante a instante.
 *
 * Quantização (D-044): instantes de timeline viram quadros de saída pelo quadro mais
 * próximo (`nearestFrame`) e amostras pela amostra mais próxima. Assim a soma dos
 * segmentos é exatamente o total e não há deriva acumulada.
 */
import { fail, ok, type Result } from '../shared/result';
import { sequenceDurationUs, timelineToSourceUs } from './edit';
import { resolvePreview, trackGain, videoTracksTopDown } from './preview';
import {
  clipTimelineEndUs,
  PROJECT_HEIGHT,
  PROJECT_WIDTH,
  validateProject,
  type MediaAsset,
  type Project,
  type Rational,
} from './project';
import { frameToUs, nearestFrame, US_PER_SECOND, type Microseconds } from './time';

export const EXPORT_SAMPLE_RATE = 48_000;

export interface RenderOutput {
  container: 'mp4';
  width: typeof PROJECT_WIDTH;
  height: typeof PROJECT_HEIGHT;
  fps: Rational;
  videoCodec: 'libx264';
  pixelFormat: 'yuv420p';
  /** CRF 18: qualidade visualmente próxima do original no x264 (D-046). */
  crf: number;
  x264Preset: 'medium';
  audioCodec: 'aac';
  audioBitrateKbps: number;
  sampleRate: typeof EXPORT_SAMPLE_RATE;
  channels: 2;
}

export const FULL_HD_PRESET = (fps: Rational): RenderOutput => ({
  container: 'mp4',
  width: PROJECT_WIDTH,
  height: PROJECT_HEIGHT,
  fps,
  videoCodec: 'libx264',
  pixelFormat: 'yuv420p',
  crf: 18,
  x264Preset: 'medium',
  audioCodec: 'aac',
  audioBitrateKbps: 192,
  sampleRate: EXPORT_SAMPLE_RATE,
  channels: 2,
});

/** Proteção de pico da exportação (D-045): alimiter, sem auto-nível e com latência compensada. */
export const EXPORT_LIMITER = { limit: 0.708, attackMs: 5, releaseMs: 50 } as const;

export interface PlannedMedia {
  assetId: string;
  path: string;
  name: string;
  needsVideo: boolean;
  needsAudio: boolean;
}

export type VideoSegment =
  | { kind: 'black'; startFrame: number; frames: number }
  | {
      kind: 'clip';
      clipId: string;
      trackId: string;
      assetId: string;
      startFrame: number;
      frames: number;
      /** Trecho da mídia original a ler (µs). */
      sourceStartUs: Microseconds;
      sourceEndUs: Microseconds;
      speed: number;
    };

export interface AudioSegment {
  clipId: string;
  trackId: string;
  assetId: string;
  sourceStartUs: Microseconds;
  sourceEndUs: Microseconds;
  speed: number;
  /** Ganho linear efetivo da faixa (> 0; faixas mudas/zeradas não entram). */
  gain: number;
  timelineStartUs: Microseconds;
  timelineEndUs: Microseconds;
  startSample: number;
  samples: number;
}

export interface RenderPlan {
  projectId: string;
  output: RenderOutput;
  durationUs: Microseconds;
  totalFrames: number;
  totalSamples: number;
  media: PlannedMedia[];
  video: VideoSegment[];
  audio: AudioSegment[];
}

export const usToSample = (us: Microseconds) =>
  Math.round((us * EXPORT_SAMPLE_RATE) / US_PER_SECOND);

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Mídias efetivamente usadas na timeline (arquivos só importados não contam). */
export function mediaInUse(project: Project): MediaAsset[] {
  const used = new Set(project.clips.map((c) => c.assetId));
  return project.assets.filter((a) => used.has(a.id));
}

export function buildRenderPlan(project: Project): Result<RenderPlan> {
  const issues = validateProject(project);
  if (issues.length > 0) return fail('EXPORT_PROJECT_INVALID', `Projeto inválido: ${issues[0]}`);
  const durationUs = sequenceDurationUs(project);
  if (project.clips.length === 0 || durationUs <= 0) {
    return fail('EXPORT_EMPTY', 'A timeline está vazia: insira ao menos um clipe para exportar.');
  }
  const missing = mediaInUse(project).filter((a) => a.status !== 'ready');
  if (missing.length > 0) {
    return fail(
      'EXPORT_MEDIA_MISSING',
      `Mídia necessária ausente: ${missing.map((a) => `"${baseName(a.path)}"`).join(', ')}. ` +
        'Religue em Mídias → "Localizar…" antes de exportar.',
    );
  }
  const fps = project.fps;
  const totalFrames = nearestFrame(durationUs, fps);
  if (totalFrames < 1) return fail('EXPORT_EMPTY', 'A sequência é curta demais para exportar.');
  const totalSamples = usToSample(durationUs);

  // ---- imagem: fatias entre bordas de clipes de vídeo, resolvidas pela prévia ----
  const videoTrackIds = new Set(videoTracksTopDown(project).map((t) => t.id));
  const borders = new Set<number>([0, durationUs]);
  for (const c of project.clips) {
    if (!videoTrackIds.has(c.trackId)) continue;
    borders.add(c.timelineStartUs);
    borders.add(clipTimelineEndUs(c));
  }
  const cuts = [...borders].filter((t) => t >= 0 && t <= durationUs).sort((a, b) => a - b);
  const video: VideoSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!;
    const b = cuts[i + 1]!;
    const startFrame = nearestFrame(a, fps);
    const endFrame = Math.min(nearestFrame(b, fps), totalFrames);
    const frames = endFrame - startFrame;
    if (frames <= 0) continue;
    const target = resolvePreview(project, a);
    const last = video[video.length - 1];
    if (target.kind === 'missing') {
      return fail('EXPORT_MEDIA_MISSING', 'Há clipe visível com mídia ausente.');
    }
    if (target.kind !== 'clip') {
      if (last?.kind === 'black') last.frames += frames;
      else video.push({ kind: 'black', startFrame, frames });
      continue;
    }
    const clip = target.clip;
    // Origem medida no início do QUADRO de saída (D-044), dentro de [in, out).
    const frameStartUs = frameToUs(startFrame, fps);
    const sourceStartUs = Math.min(
      Math.max(timelineToSourceUs(clip, frameStartUs), clip.sourceInUs),
      clip.sourceOutUs - 1,
    );
    const sourceEndUs = Math.min(
      timelineToSourceUs(clip, frameToUs(endFrame, fps)),
      clip.sourceOutUs,
    );
    if (
      last?.kind === 'clip' &&
      last.clipId === clip.id &&
      last.startFrame + last.frames === startFrame
    ) {
      last.frames += frames; // mesma fatia contínua do mesmo clipe
      last.sourceEndUs = sourceEndUs;
      continue;
    }
    video.push({
      kind: 'clip',
      clipId: clip.id,
      trackId: clip.trackId,
      assetId: clip.assetId,
      startFrame,
      frames,
      sourceStartUs,
      sourceEndUs: Math.max(sourceEndUs, sourceStartUs + 1),
      speed: clip.speed,
    });
  }

  // ---- som: todas as fontes, independentes da visibilidade ----
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const audio: AudioSegment[] = [];
  for (const clip of project.clips) {
    const track = tracks.get(clip.trackId)!;
    const asset = assets.get(clip.assetId)!;
    const gain = trackGain(track);
    if (!asset.audio || gain <= 0) continue;
    const timelineEndUs = clipTimelineEndUs(clip);
    const startSample = usToSample(clip.timelineStartUs);
    const samples = Math.min(usToSample(timelineEndUs), totalSamples) - startSample;
    if (samples <= 0) continue;
    audio.push({
      clipId: clip.id,
      trackId: clip.trackId,
      assetId: clip.assetId,
      sourceStartUs: clip.sourceInUs,
      sourceEndUs: clip.sourceOutUs,
      speed: clip.speed,
      gain,
      timelineStartUs: clip.timelineStartUs,
      timelineEndUs,
      startSample,
      samples,
    });
  }

  const needVideo = new Set(video.flatMap((s) => (s.kind === 'clip' ? [s.assetId] : [])));
  const needAudio = new Set(audio.map((s) => s.assetId));
  const media: PlannedMedia[] = mediaInUse(project)
    .filter((a) => needVideo.has(a.id) || needAudio.has(a.id))
    .map((a) => ({
      assetId: a.id,
      path: a.path,
      name: baseName(a.path),
      needsVideo: needVideo.has(a.id),
      needsAudio: needAudio.has(a.id),
    }));

  const covered = video.reduce((sum, s) => sum + s.frames, 0);
  if (covered !== totalFrames) {
    return fail(
      'EXPORT_PLAN_INVALID',
      `Plano inconsistente: ${covered} de ${totalFrames} quadros.`,
    );
  }
  return ok({
    projectId: project.id,
    output: FULL_HD_PRESET(fps),
    durationUs,
    totalFrames,
    totalSamples,
    media,
    video,
    audio,
  });
}
