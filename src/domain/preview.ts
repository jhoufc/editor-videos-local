/**
 * Composição da prévia a partir do modelo de domínio (sem segundo motor de timeline).
 *
 * Vídeo (D-027): percorre as faixas de vídeo da camada superior (maior `order`)
 * para a inferior; a primeira com clipe no instante decide o quadro. Lacuna na
 * faixa superior deixa ver a inferior; nenhuma → preto. Clipe com mídia ausente
 * na camada visível mostra "mídia ausente" (não é transparente).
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

/** Faixas de vídeo da camada superior para a inferior. */
export function videoTracksTopDown(project: Project): Track[] {
  return project.tracks.filter((t) => t.kind === 'video').sort((a, b) => b.order - a.order);
}

export function audioTracks(project: Project): Track[] {
  return project.tracks.filter((t) => t.kind === 'audio').sort((a, b) => a.order - b.order);
}

/** Instante da mídia para um clipe, sem sair do intervalo editado. */
function clampedSource(clip: Clip, t: Microseconds): Microseconds {
  return Math.min(Math.max(timelineToSourceUs(clip, t), clip.sourceInUs), clip.sourceOutUs - 1);
}

export function resolvePreview(project: Project, t: Microseconds): PreviewTarget {
  if (t >= sequenceDurationUs(project)) return { kind: 'end' };
  let nextStartUs: Microseconds | null = null;
  for (const track of videoTracksTopDown(project)) {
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
