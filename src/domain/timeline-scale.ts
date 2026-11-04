import { US_PER_SECOND, type Microseconds } from './time';

/**
 * Conversão única entre tempo da timeline e pixels (D-015). A escala é a única
 * informação de zoom; posições nunca são guardadas em pixels, então redimensionar
 * a janela ou mudar o zoom não altera tempos.
 */
export interface TimelineScale {
  pxPerSecond: number;
}

export const MIN_PX_PER_SECOND = 5;
export const MAX_PX_PER_SECOND = 600;
export const DEFAULT_PX_PER_SECOND = 80;

export function clampZoom(pxPerSecond: number): number {
  return Math.min(MAX_PX_PER_SECOND, Math.max(MIN_PX_PER_SECOND, pxPerSecond));
}

export function timeToPx(us: Microseconds, scale: TimelineScale): number {
  return (us / US_PER_SECOND) * scale.pxPerSecond;
}

/** Pixel → tempo inteiro, nunca negativo. */
export function pxToTime(px: number, scale: TimelineScale): Microseconds {
  return Math.max(0, Math.round((px / scale.pxPerSecond) * US_PER_SECOND));
}

/** Deslocamento em pixels → delta de tempo inteiro (pode ser negativo). */
export function pxDeltaToTime(dx: number, scale: TimelineScale): Microseconds {
  return Math.round((dx / scale.pxPerSecond) * US_PER_SECOND);
}

/** Intervalo "redondo" entre marcas da régua para manter ~80 px entre rótulos. */
export function rulerStepUs(scale: TimelineScale, targetPx = 80): Microseconds {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const seconds = steps.find((s) => s * scale.pxPerSecond >= targetPx) ?? 600;
  return Math.round(seconds * US_PER_SECOND);
}

/**
 * Zoom com âncora (Alt + roda, D-055): rolagem horizontal para que o instante `anchorUs`
 * continue a `cursorOffsetPx` da borda esquerda da área de clipes na nova escala.
 */
export function anchoredScrollLeft(
  anchorUs: Microseconds,
  scale: TimelineScale,
  cursorOffsetPx: number,
): number {
  return Math.max(0, timeToPx(anchorUs, scale) - cursorOffsetPx);
}
