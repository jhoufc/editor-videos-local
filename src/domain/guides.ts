/**
 * Guias de composição (CARTA 005.3, D-073). Só geometria para a camada de interface:
 * nada aqui entra no projeto, no plano de renderização ou no FFmpeg (R7, T17).
 */
import type { CanvasSize } from './transform';

export interface GuideSelection {
  thirds: boolean;
  centerHorizontal: boolean;
  centerVertical: boolean;
  safeArea: boolean;
}

export interface GuideLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface GuideGeometry {
  lines: GuideLine[];
  safeArea: { x: number; y: number; width: number; height: number } | null;
}

/** Margem segura: 5% em cada borda (área útil de 90%). */
export const SAFE_MARGIN = 0.05;

export const NO_GUIDES: Readonly<GuideSelection> = Object.freeze({
  thirds: false,
  centerHorizontal: false,
  centerVertical: false,
  safeArea: false,
});

export const anyGuide = (s: GuideSelection) =>
  s.thirds || s.centerHorizontal || s.centerVertical || s.safeArea;

/** Coordenadas em pixels lógicos do canvas: acompanham qualquer formato de projeto. */
export function guideGeometry(canvas: CanvasSize, selection: GuideSelection): GuideGeometry {
  const { width: W, height: H } = canvas;
  const vertical = (x: number): GuideLine => ({ x1: x, y1: 0, x2: x, y2: H });
  const horizontal = (y: number): GuideLine => ({ x1: 0, y1: y, x2: W, y2: y });
  const lines: GuideLine[] = [];
  if (selection.thirds) {
    lines.push(vertical(W / 3), vertical((W * 2) / 3), horizontal(H / 3), horizontal((H * 2) / 3));
  }
  if (selection.centerVertical) lines.push(vertical(W / 2));
  if (selection.centerHorizontal) lines.push(horizontal(H / 2));
  return {
    lines,
    safeArea: selection.safeArea
      ? {
          x: W * SAFE_MARGIN,
          y: H * SAFE_MARGIN,
          width: W * (1 - 2 * SAFE_MARGIN),
          height: H * (1 - 2 * SAFE_MARGIN),
        }
      : null,
  };
}
