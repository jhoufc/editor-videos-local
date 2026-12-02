/**
 * Plano de renderização (CARTA 005, D-043). Representação intermediária, pura e
 * independente de DOM/FFmpeg, construída a partir de um SNAPSHOT do projeto.
 *
 * Mesma semântica da prévia (docs/14, docs/19):
 * - Imagem: a timeline é fatiada nas bordas dos clipes de vídeo; cada fatia é resolvida
 *   por `resolveLayers` (a MESMA função do monitor) → preto, um clipe ou várias camadas.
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
import { activeMatte, matteIsStale } from './matte';
import { captionLines, resolveCaptionStyle, type CaptionStyle } from './speech';
import { resolveLayers, resolvePreview, trackGain, visibleVideoTracksTopDown } from './preview';
import {
  clipTimelineEndUs,
  validateProject,
  type Clip,
  type MediaAsset,
  type Project,
  type Rational,
} from './project';
import { frameToUs, nearestFrame, US_PER_SECOND, type Microseconds } from './time';
import type { ClipTransform } from './transform';
import {
  activeTransitionOnTrack,
  availableSource,
  effectiveTransitions,
  rawSourceUs,
  type TransitionKind,
} from './transitions';

export const EXPORT_SAMPLE_RATE = 48_000;

export interface RenderOutput {
  container: 'mp4';
  /** Sempre as dimensões validadas do projeto, nunca um valor vindo da interface. */
  width: number;
  height: number;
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

export const outputFor = (project: Pick<Project, 'width' | 'height' | 'fps'>): RenderOutput => ({
  container: 'mp4',
  width: project.width,
  height: project.height,
  fps: project.fps,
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

/** Trecho de um clipe usado em uma fatia. */
export interface ClipFragment {
  clipId: string;
  trackId: string;
  assetId: string;
  /** Trecho da mídia original a ler (µs). */
  sourceStartUs: Microseconds;
  sourceEndUs: Microseconds;
  speed: number;
  /** Mesmo enquadramento aplicado pelo monitor (doc 17). */
  transform: ClipTransform;
  /** Lê o resultado com alfa em vez da mídia; `offsetUs` = início do trecho processado. */
  matte: { resultId: string; offsetUs: Microseconds } | null;
}

/**
 * Um lado de uma transição, lido para a JANELA inteira (docs/22): a fatia recorta depois.
 * Os primeiros `freezeStartFrames` quadros repetem o primeiro quadro disponível (sem
 * material antes); faltando material no fim, o último quadro se repete até completar.
 */
export interface WindowSource {
  clipId: string;
  assetId: string;
  sourceStartUs: Microseconds;
  sourceEndUs: Microseconds;
  freezeStartFrames: number;
  speed: number;
  transform: ClipTransform;
  matte: { resultId: string; offsetUs: Microseconds } | null;
}

/** Camada de uma faixa em transição durante a fatia. */
export interface TransitionLayer {
  layer: 'transition';
  transitionId: string;
  effect: TransitionKind;
  trackId: string;
  windowStartFrame: number;
  windowFrames: number;
  /** Primeiro quadro da janela que cai nesta fatia. */
  offsetFrames: number;
  from: WindowSource | null;
  to: WindowSource | null;
}

export type LayerItem = ClipFragment | TransitionLayer;
export const isTransitionLayer = (item: LayerItem): item is TransitionLayer =>
  'layer' in item && item.layer === 'transition';

export type VideoSegment =
  | { kind: 'black'; startFrame: number; frames: number }
  | ({ kind: 'clip'; startFrame: number; frames: number } & ClipFragment)
  /** Duas ou mais camadas simultâneas, ou uma em transição, de baixo para cima (D-079). */
  | { kind: 'layers'; startFrame: number; frames: number; layers: LayerItem[] };

/** Rampa de ganho de ¼ de seno (`afade curve=qsin`), relativa ao início do segmento. */
export interface AudioFade {
  type: 'in' | 'out';
  startSample: number;
  samples: number;
}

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
  /** Silêncio antes da mídia quando a transição começa antes do material existir. */
  leadSamples: number;
  /** Rampas das transições (potência constante), em amostras do segmento. */
  fades: AudioFade[];
}

export interface PlannedCaption {
  startUs: Microseconds;
  endUs: Microseconds;
  lines: string[];
  style: CaptionStyle;
}

export interface RenderPlan {
  projectId: string;
  output: RenderOutput;
  durationUs: Microseconds;
  totalFrames: number;
  totalSamples: number;
  media: PlannedMedia[];
  /** Legendas embutidas na imagem final, acima de todas as camadas (CARTA 007). */
  captions: PlannedCaption[];
  /** Resultados de remoção de fundo que a exportação precisa validar (T19). */
  mattes: { resultId: string; assetId: string; path: string }[];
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

/** Origem medida no início do QUADRO de saída (D-044), dentro de [in, out). */
function fragmentOf(clip: Clip, startFrame: number, endFrame: number, fps: Rational): ClipFragment {
  const matte = activeMatte(clip);
  const sourceStartUs = Math.min(
    Math.max(timelineToSourceUs(clip, frameToUs(startFrame, fps)), clip.sourceInUs),
    clip.sourceOutUs - 1,
  );
  const sourceEndUs = Math.min(
    timelineToSourceUs(clip, frameToUs(endFrame, fps)),
    clip.sourceOutUs,
  );
  return {
    clipId: clip.id,
    trackId: clip.trackId,
    assetId: clip.assetId,
    sourceStartUs,
    sourceEndUs: Math.max(sourceEndUs, sourceStartUs + 1),
    speed: clip.speed,
    transform: clip.transform,
    matte: matte && { resultId: matte.resultId, offsetUs: matte.rangeStartUs },
  };
}

/** Lado de transição para a janela [startFrame, startFrame + frames). */
function windowSourceOf(
  clip: Clip,
  asset: MediaAsset,
  startFrame: number,
  frames: number,
  fps: Rational,
): WindowSource {
  const matte = activeMatte(clip);
  const { lo, hi } = availableSource(clip, asset);
  const rawAt = (i: number) => rawSourceUs(clip, frameToUs(startFrame + i, fps));
  let freeze = 0;
  while (freeze < frames && rawAt(freeze) < lo) freeze += 1;
  const sourceStartUs = Math.min(Math.max(rawAt(Math.min(freeze, frames - 1)), lo), hi - 1);
  const sourceEndUs = Math.max(Math.min(rawAt(frames), hi), sourceStartUs + 1);
  return {
    clipId: clip.id,
    assetId: clip.assetId,
    sourceStartUs,
    sourceEndUs,
    freezeStartFrames: freeze,
    speed: clip.speed,
    transform: clip.transform,
    matte: matte && { resultId: matte.resultId, offsetUs: matte.rangeStartUs },
  };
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
  // Efeito ligado sem resultado válido bloqueia: nunca sai o fundo original em silêncio (T19).
  if (project.clips.some((c) => c.matte?.enabled && matteIsStale(c))) {
    return fail(
      'EXPORT_MATTE_STALE',
      'Um clipe com "Remover fundo" mudou de trecho. Reprocesse o clipe ou desligue o efeito.',
    );
  }
  const fps = project.fps;
  const totalFrames = nearestFrame(durationUs, fps);
  if (totalFrames < 1) return fail('EXPORT_EMPTY', 'A sequência é curta demais para exportar.');
  const totalSamples = usToSample(durationUs);

  // ---- imagem: fatias entre bordas de clipes de vídeo, resolvidas pela prévia ----
  const visibleTracks = visibleVideoTracksTopDown(project);
  const videoTrackIds = new Set(visibleTracks.map((t) => t.id));
  const transitions = effectiveTransitions(project);
  const borders = new Set<number>([0, durationUs]);
  for (const c of project.clips) {
    if (!videoTrackIds.has(c.trackId)) continue;
    borders.add(c.timelineStartUs);
    borders.add(clipTimelineEndUs(c));
  }
  // Bordas das janelas: uma fatia fica inteira dentro ou fora de cada transição.
  for (const { window, trackId } of transitions) {
    if (!videoTrackIds.has(trackId)) continue;
    borders.add(window.startUs);
    borders.add(window.endUs);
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
    if (resolvePreview(project, a).kind === 'missing') {
      return fail('EXPORT_MEDIA_MISSING', 'Há clipe visível com mídia ausente.');
    }
    const last = video[video.length - 1];
    const plain = new Map(resolveLayers(project, a).map((layer) => [layer.track.id, layer.clip]));
    const items: LayerItem[] = [];
    for (const track of [...visibleTracks].reverse()) {
      const active = activeTransitionOnTrack(project, track.id, a, transitions);
      if (active && (active.from || active.to)) {
        const { window } = active;
        const side = (s: typeof active.from) =>
          s && windowSourceOf(s.clip, s.asset, window.startFrame, window.frames, fps);
        items.push({
          layer: 'transition',
          transitionId: active.transition.id,
          effect: active.transition.kind,
          trackId: track.id,
          windowStartFrame: window.startFrame,
          windowFrames: window.frames,
          offsetFrames: startFrame - window.startFrame,
          from: side(active.from),
          to: side(active.to),
        });
        continue;
      }
      const clip = plain.get(track.id);
      if (clip) items.push(fragmentOf(clip, startFrame, endFrame, fps));
    }
    if (items.length === 0) {
      if (last?.kind === 'black') last.frames += frames;
      else video.push({ kind: 'black', startFrame, frames });
      continue;
    }
    if (items.some(isTransitionLayer)) {
      video.push({ kind: 'layers', startFrame, frames, layers: items });
      continue;
    }
    const fragments = items as ClipFragment[];
    const previous: LayerItem[] =
      last?.kind === 'clip' ? [last] : last?.kind === 'layers' ? last.layers : [];
    const continues =
      last?.kind !== 'black' &&
      last !== undefined &&
      last.startFrame + last.frames === startFrame &&
      previous.length === fragments.length &&
      previous.every((f, i) => !isTransitionLayer(f) && f.clipId === fragments[i]!.clipId);
    if (continues) {
      last.frames += frames; // mesma fatia contínua das mesmas camadas
      (previous as ClipFragment[]).forEach((f, i) => (f.sourceEndUs = fragments[i]!.sourceEndUs));
    } else if (fragments.length === 1 && fragments[0]!.matte === null) {
      video.push({ kind: 'clip', startFrame, frames, ...fragments[0]! });
    } else {
      video.push({ kind: 'layers', startFrame, frames, layers: fragments });
    }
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
    // O som acompanha a transição da imagem (D-101): estende o trecho pelas alças e aplica
    // rampas de potência constante na janela.
    const incoming = transitions.find((e) => e.transition.toClipId === clip.id);
    const outgoing = transitions.find((e) => e.transition.fromClipId === clip.id);
    const timelineStartUs =
      incoming && incoming.transition.fromClipId !== null
        ? incoming.window.startUs
        : clip.timelineStartUs;
    const timelineEndUs =
      outgoing && outgoing.transition.toClipId !== null
        ? Math.min(outgoing.window.endUs, durationUs)
        : clipTimelineEndUs(clip);
    const startSample = usToSample(timelineStartUs);
    const samples = Math.min(usToSample(timelineEndUs), totalSamples) - startSample;
    if (samples <= 0) continue;
    const rawStart = rawSourceUs(clip, timelineStartUs);
    let leadSamples = 0;
    let sourceStartUs = rawStart;
    if (rawStart < 0) {
      // Sem material antes do início da mídia: silêncio até ele existir.
      const firstUs = clip.timelineStartUs + Math.ceil(-clip.sourceInUs / clip.speed);
      leadSamples = Math.min(samples, Math.max(0, usToSample(firstUs) - startSample));
      sourceStartUs = 0;
    }
    const sourceEndUs = Math.max(
      Math.min(rawSourceUs(clip, timelineEndUs), asset.durationUs),
      sourceStartUs + 1,
    );
    const fades: AudioFade[] = [];
    const ramp = (type: 'in' | 'out', from: Microseconds, to: Microseconds) => {
      const s0 = Math.max(0, usToSample(from) - startSample);
      const n = Math.min(usToSample(to) - startSample, samples) - s0;
      if (n > 0) fades.push({ type, startSample: s0, samples: n });
    };
    if (incoming) ramp('in', incoming.window.startUs, incoming.window.endUs);
    if (outgoing) ramp('out', outgoing.window.startUs, outgoing.window.endUs);
    audio.push({
      clipId: clip.id,
      trackId: clip.trackId,
      assetId: clip.assetId,
      sourceStartUs,
      sourceEndUs,
      speed: clip.speed,
      gain,
      timelineStartUs,
      timelineEndUs,
      startSample,
      samples,
      leadSamples,
      fades,
    });
  }

  const fragments = video.flatMap((s): (ClipFragment | WindowSource)[] =>
    s.kind === 'clip'
      ? [s]
      : s.kind === 'layers'
        ? s.layers.flatMap((l): (ClipFragment | WindowSource)[] =>
            isTransitionLayer(l) ? [l.from, l.to].filter((x) => x !== null) : [l],
          )
        : [],
  );
  const needVideo = new Set(fragments.filter((f) => !f.matte).map((f) => f.assetId));
  const mattes = new Map<string, { resultId: string; assetId: string; path: string }>();
  for (const f of fragments) {
    const asset = assets.get(f.assetId)!;
    if (f.matte) {
      mattes.set(f.matte.resultId, {
        resultId: f.matte.resultId,
        assetId: f.assetId,
        path: asset.path,
      });
    }
  }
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
    output: outputFor(project),
    durationUs,
    totalFrames,
    totalSamples,
    media,
    captions: project.captions
      .filter((c) => c.visible && !c.link?.lost && c.startUs < durationUs)
      // Legendas embaixo, títulos por cima: igual à prévia.
      .sort(
        (a, b) => Number(a.kind === 'title') - Number(b.kind === 'title') || a.startUs - b.startUs,
      )
      .map((c) => ({
        startUs: c.startUs,
        endUs: Math.min(c.endUs, durationUs),
        lines: captionLines(c.text),
        style: resolveCaptionStyle(c, project.captionStyle),
      })),
    mattes: [...mattes.values()],
    video,
    audio,
  });
}
