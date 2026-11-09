import type { Placement } from '../../domain/placement';
import type { TrackKind } from '../../domain/project';
import type { Microseconds } from '../../domain/time';

/** Dimensões fixas da timeline (px). */
export const HEADER_PX = 196;
export const RULER_PX = 26;
export const THUMB_DISPLAY_PX = 34;
/** Folga vertical do clipe dentro da faixa. */
const CLIP_INSET_PX = 8;
export const SNAP_PX = 8;
export const DRAG_THRESHOLD_PX = 3;

/**
 * Faixa mais alta usa ladrilhos mais largos (múltiplos da grade base) em vez de esticar a
 * imagem: mantém a proporção e reaproveita miniaturas já extraídas (T9).
 */
export const thumbStrideFor = (trackHeightPx: number) =>
  Math.max(1, Math.floor((trackHeightPx - CLIP_INSET_PX) / THUMB_DISPLAY_PX));

/** Destino mostrado antes de soltar (arraste de clipe ou da biblioteca). */
export interface DropGhost {
  /** Faixa existente de destino; null quando uma NOVA faixa será criada ao soltar. */
  trackId: string | null;
  /** Tipo da nova faixa que será criada (quando trackId é null e válido). */
  newTrack?: TrackKind;
  startUs: Microseconds;
  durationUs: Microseconds;
  valid: boolean;
  label: string;
  /** Explicação curta do destino (ex.: "vai para Vídeo 2", "nova faixa") ou do erro. */
  note?: string;
}

export type TimelineEdit =
  | { kind: 'move'; clipId: string; startUs: number; placement: Placement }
  | { kind: 'trimStart'; clipId: string; startUs: number }
  | { kind: 'trimEnd'; clipId: string; endUs: number };

export interface TimelineHit {
  /** Faixa sob o ponteiro; null = área sem faixa (timeline vazia ou abaixo das faixas). */
  trackId: string | null;
  /** Instante sob o ponteiro (bruto, ≥ 0). */
  timeUs: Microseconds;
}

/** API imperativa usada pelo arraste da biblioteca (mesmo sistema de coordenadas). */
export interface TimelineApi {
  hitTest(clientX: number, clientY: number): TimelineHit | null;
}

export interface VisibleWindow {
  startUs: Microseconds;
  endUs: Microseconds;
}
