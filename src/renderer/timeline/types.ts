import type { Microseconds } from '../../domain/time';

/** Dimensões fixas da timeline (px). */
export const HEADER_PX = 112;
export const RULER_PX = 26;
export const TRACK_PX = 52;
export const THUMB_DISPLAY_PX = 34;
export const SNAP_PX = 8;
export const DRAG_THRESHOLD_PX = 3;

/** Destino mostrado antes de soltar (arraste de clipe ou da biblioteca). */
export interface DropGhost {
  trackId: string;
  startUs: Microseconds;
  durationUs: Microseconds;
  valid: boolean;
  label: string;
}

export type TimelineEdit =
  | { kind: 'move'; clipId: string; startUs: number; trackId: string }
  | { kind: 'trimStart'; clipId: string; startUs: number }
  | { kind: 'trimEnd'; clipId: string; endUs: number };

export interface TimelineHit {
  trackId: string;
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
