/**
 * Composição da prévia a partir do modelo de domínio (sem segundo motor de timeline).
 *
 * Vídeo (D-027): percorre as faixas de vídeo da camada superior (maior `order`)
 * para a inferior; a primeira com clipe no instante decide o quadro. Lacuna na
 * faixa superior deixa ver a inferior; nenhuma → preto. Clipe com mídia ausente
 * na camada visível mostra "mídia ausente" (não é transparente).
 *
 * Áudio (D-028): o áudio embutido de um vídeo acompanha o clipe de vídeo visível;
 * cada faixa de áudio contribui com o clipe ativo nela. Nada é tocado duas vezes.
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

export interface AudioTrackTarget {
  track: Track;
  /** Clipe ativo e pronto no instante; ausente = silêncio nesta faixa. */
  clip?: Clip;
  asset?: MediaAsset;
  sourceUs?: Microseconds;
}

/** O que cada faixa de áudio deve tocar no instante `t`. */
export function resolveAudio(project: Project, t: Microseconds): AudioTrackTarget[] {
  return audioTracks(project).map((track) => {
    const clip = clipAt(project, track.id, t);
    const asset = clip && project.assets.find((a) => a.id === clip.assetId);
    if (!clip || !asset || asset.status !== 'ready' || track.muted) return { track };
    return { track, clip, asset, sourceUs: clampedSource(clip, t) };
  });
}

/** Converte o tempo atual da mídia de um clipe de volta para a timeline. */
export function sourceToTimelineUs(clip: Clip, sourceUs: Microseconds): Microseconds {
  return clip.timelineStartUs + Math.round((sourceUs - clip.sourceInUs) / clip.speed);
}
