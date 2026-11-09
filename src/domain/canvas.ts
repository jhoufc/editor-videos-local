/**
 * Formato da composição (CARTA 005.3, D-069). Módulo-folha: dimensões lógicas do
 * projeto, independentes do tamanho do monitor na interface.
 *
 * Limites técnicos: lados pares (yuv420p exige), entre 144 e 3840 px, no máximo a área
 * de 3840×2160 e proporção entre 1:4 e 4:1. 4K é aceito pelo modelo, mas não é um
 * alvo testado do MVP (docs/18).
 */
export const DEFAULT_CANVAS_WIDTH = 1920;
export const DEFAULT_CANVAS_HEIGHT = 1080;
export const MIN_CANVAS_SIDE = 144;
export const MAX_CANVAS_SIDE = 3840;
export const MAX_CANVAS_PIXELS = 3840 * 2160;
export const MAX_CANVAS_RATIO = 4;

export interface FormatPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** 9:6 não é 9:16: quem precisar usa "Personalizado" (1620×1080, reduzido a 3:2). */
export const FORMAT_PRESETS: readonly FormatPreset[] = [
  { id: 'horizontal', label: 'Horizontal 16:9', width: 1920, height: 1080 },
  { id: 'vertical', label: 'Vertical 9:16', width: 1080, height: 1920 },
  { id: 'square', label: 'Quadrado 1:1', width: 1080, height: 1080 },
  { id: 'classic', label: 'Clássico 4:3', width: 1440, height: 1080 },
];

/** Taxas oferecidas; o FPS atual do projeto é preservado por padrão. */
export const FPS_PRESETS: readonly number[] = [24, 25, 30, 50, 60];

/** Mensagem do primeiro problema das dimensões, ou null se forem aceitáveis. */
export function canvasSizeProblem(width: unknown, height: unknown): string | null {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height)
  ) {
    return 'Largura e altura devem ser números inteiros.';
  }
  if (
    width < MIN_CANVAS_SIDE ||
    height < MIN_CANVAS_SIDE ||
    width > MAX_CANVAS_SIDE ||
    height > MAX_CANVAS_SIDE
  ) {
    return `Largura e altura devem estar entre ${MIN_CANVAS_SIDE} e ${MAX_CANVAS_SIDE} px.`;
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    return 'Largura e altura devem ser pares: o vídeo exportado (H.264 yuv420p) exige isso.';
  }
  if (width * height > MAX_CANVAS_PIXELS) {
    return 'A área máxima é a de 3840×2160.';
  }
  if (Math.max(width, height) / Math.min(width, height) > MAX_CANVAS_RATIO) {
    return 'A proporção deve ficar entre 1:4 e 4:1.';
  }
  return null;
}

export const isValidCanvasSize = (width: unknown, height: unknown) =>
  canvasSizeProblem(width, height) === null;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** "16:9", "9:16", "3:2"… Sempre a fração reduzida das dimensões. */
export function aspectLabel(width: number, height: number): string {
  const d = gcd(width, height);
  return `${width / d}:${height / d}`;
}

export const presetOf = (width: number, height: number) =>
  FORMAT_PRESETS.find((p) => p.width === width && p.height === height);

/** Texto único para barra, diálogo e exportação. */
export const formatLabel = (width: number, height: number) =>
  `${aspectLabel(width, height)} · ${width}×${height}`;
