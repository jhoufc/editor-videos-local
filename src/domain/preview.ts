/**
 * Composição da prévia a partir do modelo de domínio (sem segundo motor de timeline).
 *
 * Vídeo (D-078): `resolveLayers` devolve TODAS as camadas ativas no instante, de baixo
 * para cima. Cada uma ocupa só a área da sua transformação; fora dela, a de baixo aparece
 * e, sem nenhuma, o canvas é preto. Faixa oculta não contribui com imagem (D-071), mas
 * continua sendo fonte de áudio. `resolvePreview` é a camada superior: define o relógio
 * da prévia e o estado do monitor. Clipe com mídia ausente não vira camada; se for o
 * superior, o monitor mostra "mídia ausente".
 *
 * Áudio (D-035, substitui D-028): composição sonora independente da visual. Em
 * cada faixa (vídeo OU áudio) o clipe ativo cuja mídia tem áudio é uma fonte, esteja
 * a imagem visível ou encoberta. Uma fonte por faixa e instante (não há sobreposição
 * na mesma faixa), então nada toca duas vezes. Ganho = 0 se a faixa está muda,
 * senão `track.volume`.
 *
 * Bordas: intervalo de clipe é [início, fim). Quando um clipe termina exatamente
 * onde outro começa, no instante da borda vale o que começa.
 *
 * Este módulo é o contrato audiovisual (docs/14) usado pela prévia e, no futuro,
 * pela exportação.
 */
import { clipAt, nextClipFrom, sequenceDurationUs, timelineToSourceUs } from './edit';
import { clipTimelineEndUs, type Clip, type MediaAsset, type Project, type Track } from './project';
import type { Microseconds } from './time';
import { transformedBox, type Box } from './transform';

export type PreviewTarget =
  | {
      kind: 'clip';
      clip: Clip;
      asset: MediaAsset;
      track: Track;
      sourceUs: Microseconds;
      clipEndUs: Microseconds;
    }
  | {
      kind: 'missing';
      clip: Clip;
      asset: MediaAsset | undefined;
      track: Track;
      clipEndUs: Microseconds;
    }
  | { kind: 'gap'; nextStartUs: Microseconds | null }
  | { kind: 'end' };

/** Camada visual ativa: a mesma descrição serve à prévia e à exportação. */
export interface VideoLayer {
  clip: Clip;
  asset: MediaAsset;
  track: Track;
  sourceUs: Microseconds;
  clipEndUs: Microseconds;
  /**
   * Área ocupada no canvas, em pixels lógicos, pelas dimensões do FFprobe. É nominal: não
   * considera rotação nem SAR, que prévia e exportação resolvem na própria mídia.
   */
  box: Box;
}

/** Faixas de vídeo da camada superior para a inferior. */
export function videoTracksTopDown(project: Project): Track[] {
  return project.tracks.filter((t) => t.kind === 'video').sort((a, b) => b.order - a.order);
}

/** Faixas que contribuem com imagem: a regra de ocultação vale aqui, para prévia e exportação. */
export function visibleVideoTracksTopDown(project: Project): Track[] {
  return videoTracksTopDown(project).filter((t) => !t.hidden);
}

export function audioTracks(project: Project): Track[] {
  return project.tracks.filter((t) => t.kind === 'audio').sort((a, b) => a.order - b.order);
}

/** Instante da mídia para um clipe, sem sair do intervalo editado. */
function clampedSource(clip: Clip, t: Microseconds): Microseconds {
  return Math.min(Math.max(timelineToSourceUs(clip, t), clip.sourceInUs), clip.sourceOutUs - 1);
}

/** Camadas ativas em `t`, de baixo para cima (ordem de pintura). */
export function resolveLayers(project: Project, t: Microseconds): VideoLayer[] {
  if (t >= sequenceDurationUs(project)) return [];
  const layers: VideoLayer[] = [];
  for (const track of visibleVideoTracksTopDown(project)) {
    const clip = clipAt(project, track.id, t);
    if (!clip) continue;
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.status !== 'ready') continue;
    const aspect = (asset.width ?? project.width) / (asset.height ?? project.height);
    layers.unshift({
      clip,
      asset,
      track,
      sourceUs: clampedSource(clip, t),
      clipEndUs: clipTimelineEndUs(clip),
      box: transformedBox(aspect, clip.transform, project),
    });
  }
  return layers;
}

export function resolvePreview(project: Project, t: Microseconds): PreviewTarget {
  if (t >= sequenceDurationUs(project)) return { kind: 'end' };
  let nextStartUs: Microseconds | null = null;
  for (const track of visibleVideoTracksTopDown(project)) {
    const clip = clipAt(project, track.id, t);
    if (!clip) {
      const next = nextClipFrom(project, track.id, t);
      if (next && (nextStartUs === null || next.timelineStartUs < nextStartUs)) {
        nextStartUs = next.timelineStartUs;
      }
      continue;
    }
    const asset = project.assets.find((a) => a.id === clip.assetId);
    const clipEndUs = clipTimelineEndUs(clip);
    if (!asset || asset.status !== 'ready')
      return { kind: 'missing', clip, asset, track, clipEndUs };
    return { kind: 'clip', clip, asset, track, sourceUs: clampedSource(clip, t), clipEndUs };
  }
  return { kind: 'gap', nextStartUs };
}

/** Ganho efetivo da faixa no contrato: muda → 0; senão o volume linear (0–2). */
export function trackGain(track: Track): number {
  return track.muted ? 0 : track.volume;
}

export interface AudioSource {
  track: Track;
  clip: Clip;
  asset: MediaAsset;
  /** Instante da mídia original correspondente a `t` (dentro de [in, out)). */
  sourceUs: Microseconds;
  /** Velocidade da fonte = velocidade do clipe (o áudio acompanha o vídeo). */
  speed: number;
  /** Ganho linear efetivo (0 = inaudível). */
  gain: number;
  clipEndUs: Microseconds;
}

/** Todas as fontes de áudio ativas em `t`, em ordem de exibição das faixas. */
export function resolveAudioSources(project: Project, t: Microseconds): AudioSource[] {
  const sources: AudioSource[] = [];
  for (const track of [...videoTracksTopDown(project), ...audioTracks(project)]) {
    const clip = clipAt(project, track.id, t);
    if (!clip) continue;
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.status !== 'ready' || !asset.audio) continue;
    sources.push({
      track,
      clip,
      asset,
      sourceUs: clampedSource(clip, t),
      speed: clip.speed,
      gain: trackGain(track),
      clipEndUs: clipTimelineEndUs(clip),
    });
  }
  return sources;
}

/** Descrição completa de um instante: imagem visível + fontes sonoras (contrato). */
export function describeInstant(project: Project, t: Microseconds) {
  return { video: resolvePreview(project, t), audio: resolveAudioSources(project, t) };
}

/** Converte o tempo atual da mídia de um clipe de volta para a timeline. */
export function sourceToTimelineUs(clip: Clip, sourceUs: Microseconds): Microseconds {
  return clip.timelineStartUs + Math.round((sourceUs - clip.sourceInUs) / clip.speed);
}
