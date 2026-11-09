/**
 * Lacunas da timeline (CARTA 005.2, D-062). Uma lacuna NÃO é uma entidade persistida:
 * é um intervalo vazio derivado das posições e durações dos clipes de uma faixa.
 *
 * Tipos de região vazia em uma faixa:
 * - `leading`: antes do primeiro clipe (fechável; o primeiro clipe vai para o instante 0).
 * - `between`: entre dois clipes (fechável).
 * - `trailing`: depois do último clipe. Não é lacuna: nada há para deslocar.
 * - `empty-track`: faixa sem clipes. Idem.
 *
 * `coveredElsewhere` indica que outra faixa tem conteúdo no intervalo. Isso não impede
 * fechar a lacuna NESTA faixa, mas impede o fechamento em todas as faixas (T5).
 *
 * O fechamento só altera `timelineStartUs` dos clipes posteriores. A nova posição é
 * o fim exato do clipe anterior, como faz o ímã (D-013): o fim de um clipe pode não
 * cair na grade (doc 14, seção 1), e arredondar deixaria um resíduo que nunca fecha.
 */
import { fail, ok, type Result } from '../shared/result';
import { commitClips } from './edit';
import {
  clipTimelineEndUs,
  clipsOfTrack,
  lockedTrackError,
  rangesOverlap,
  type Project,
} from './project';
import type { Microseconds } from './time';

export type EmptyRegionKind = 'leading' | 'between' | 'trailing' | 'empty-track';

export interface EmptyRegion {
  kind: EmptyRegionKind;
  trackId: string;
  startUs: Microseconds;
  /** null = sem fim definido (`trailing` e `empty-track`). */
  endUs: Microseconds | null;
  durationUs: Microseconds | null;
  previousClipId: string | null;
  nextClipId: string | null;
  /** Há clipes posteriores para deslocar. */
  closable: boolean;
  coveredElsewhere: boolean;
}

export type TimelineGap = EmptyRegion & {
  kind: 'leading' | 'between';
  endUs: Microseconds;
  durationUs: Microseconds;
  nextClipId: string;
  closable: true;
};

export const isGap = (region: EmptyRegion | null | undefined): region is TimelineGap =>
  region?.closable === true;

/** Faixas com clipe que intersecta o intervalo, exceto `exceptTrackId`. */
function tracksCrossing(
  project: Project,
  startUs: Microseconds,
  endUs: Microseconds,
  exceptTrackId?: string,
): string[] {
  const ids = new Set<string>();
  for (const c of project.clips) {
    if (c.trackId === exceptTrackId) continue;
    if (rangesOverlap(c.timelineStartUs, clipTimelineEndUs(c), startUs, endUs)) ids.add(c.trackId);
  }
  return [...ids];
}

/** Lacunas fecháveis de uma faixa, em ordem temporal. */
export function trackGaps(project: Project, trackId: string): TimelineGap[] {
  const gaps: TimelineGap[] = [];
  let cursor = 0;
  let previousClipId: string | null = null;
  for (const clip of clipsOfTrack(project, trackId)) {
    if (clip.timelineStartUs > cursor) {
      gaps.push({
        kind: previousClipId === null ? 'leading' : 'between',
        trackId,
        startUs: cursor,
        endUs: clip.timelineStartUs,
        durationUs: clip.timelineStartUs - cursor,
        previousClipId,
        nextClipId: clip.id,
        closable: true,
        coveredElsewhere: tracksCrossing(project, cursor, clip.timelineStartUs, trackId).length > 0,
      });
    }
    cursor = clipTimelineEndUs(clip);
    previousClipId = clip.id;
  }
  return gaps;
}

/** Região vazia que contém `t` (null se `t` está sobre um clipe). */
export function emptyRegionAt(
  project: Project,
  trackId: string,
  t: Microseconds,
): EmptyRegion | null {
  const clips = clipsOfTrack(project, trackId);
  if (clips.some((c) => c.timelineStartUs <= t && t < clipTimelineEndUs(c))) return null;
  const gap = trackGaps(project, trackId).find((g) => g.startUs <= t && t < g.endUs);
  if (gap) return gap;
  const last = clips[clips.length - 1];
  return {
    kind: last ? 'trailing' : 'empty-track',
    trackId,
    startUs: last ? clipTimelineEndUs(last) : 0,
    endUs: null,
    durationUs: null,
    previousClipId: last?.id ?? null,
    nextClipId: null,
    closable: false,
    coveredElsewhere: false,
  };
}

function findGap(project: Project, trackId: string, startUs: Microseconds): Result<TimelineGap> {
  if (!project.tracks.some((t) => t.id === trackId)) {
    return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  }
  const gap = trackGaps(project, trackId).find((g) => g.startUs === startUs);
  return gap ? ok(gap) : fail('GAP_NOT_FOUND', 'Não há lacuna para fechar neste ponto.');
}

/** Desloca para a esquerda os clipes `selected`, numa única transação validada. */
function shiftLeft(
  project: Project,
  deltaUs: Microseconds,
  selected: (clip: Project['clips'][number]) => boolean,
): Result<Project> {
  return commitClips(
    project,
    project.clips.map((c) =>
      selected(c) ? { ...c, timelineStartUs: c.timelineStartUs - deltaUs } : c,
    ),
  );
}

/**
 * "Fechar lacuna nesta faixa" (T4): desloca os clipes posteriores da MESMA faixa pela
 * duração da lacuna. Duração, origem e velocidade não mudam; outras faixas não mudam.
 */
export function closeGap(
  project: Project,
  trackId: string,
  startUs: Microseconds,
): Result<Project> {
  const locked = lockedTrackError(project, trackId);
  if (locked) return locked;
  const found = findGap(project, trackId, startUs);
  if (!found.ok) return found;
  const { endUs, durationUs } = found.value;
  return shiftLeft(project, durationUs, (c) => c.trackId === trackId && c.timelineStartUs >= endUs);
}

export interface GlobalGapImpact {
  /** Fechamento possível: nenhum clipe de nenhuma faixa ocupa o intervalo. */
  allowed: boolean;
  /** Faixas com clipes no intervalo: impedem a operação. */
  blockingTrackIds: string[];
  /** Faixas bloqueadas cujo conteúdo seria deslocado: também impedem (T5). */
  lockedTrackIds: string[];
  clipsMoved: number;
  tracksMoved: number;
}

/** Política segura (D-063): só com o intervalo livre em TODAS as faixas; nunca corta clipes. */
export function globalGapImpact(project: Project, gap: TimelineGap): GlobalGapImpact {
  const blockingTrackIds = tracksCrossing(project, gap.startUs, gap.endUs);
  const moved = project.clips.filter((c) => c.timelineStartUs >= gap.endUs);
  const movedTrackIds = new Set(moved.map((c) => c.trackId));
  const lockedTrackIds = project.tracks
    .filter((t) => t.locked && movedTrackIds.has(t.id))
    .map((t) => t.id);
  return {
    allowed: blockingTrackIds.length === 0 && lockedTrackIds.length === 0,
    blockingTrackIds,
    lockedTrackIds,
    clipsMoved: moved.length,
    tracksMoved: movedTrackIds.size,
  };
}

/** "Fechar lacuna em todas as faixas": preserva o sincronismo relativo dos deslocados. */
export function closeGapAllTracks(
  project: Project,
  trackId: string,
  startUs: Microseconds,
): Result<Project> {
  const found = findGap(project, trackId, startUs);
  if (!found.ok) return found;
  const gap = found.value;
  const impact = globalGapImpact(project, gap);
  const namesOf = (ids: string[]) =>
    project.tracks
      .filter((t) => ids.includes(t.id))
      .map((t) => `"${t.name}"`)
      .join(', ');
  // Rejeição atômica: nada é movido se qualquer faixa impedir (T5).
  if (impact.blockingTrackIds.length > 0) {
    return fail(
      'GAP_BLOCKED',
      `Este intervalo não está livre em todas as faixas (há clipes em ${namesOf(impact.blockingTrackIds)}).`,
    );
  }
  if (impact.lockedTrackIds.length > 0) {
    return fail(
      'TRACK_LOCKED',
      `Fechar em todas as faixas moveria faixas bloqueadas: ${namesOf(impact.lockedTrackIds)}.`,
    );
  }
  return shiftLeft(project, gap.durationUs, (c) => c.timelineStartUs >= gap.endUs);
}
