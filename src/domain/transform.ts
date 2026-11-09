/**
 * Transformação visual de um clipe (CARTA 005.2, D-061). Módulo-folha: só matemática
 * pura, sem depender do modelo de projeto, para a prévia e a exportação seguirem a
 * MESMA definição.
 *
 * Convenção canônica (independente da janela do editor):
 * - `scale` = 1 é o enquadramento padrão: a imagem inteira encaixada no canvas, sem
 *   distorção, com barras pretas (exatamente o comportamento anterior ao schema 3).
 *   A escala é uniforme: não existe esticamento independente por eixo.
 * - `x`/`y` = deslocamento do CENTRO da imagem em relação ao centro do canvas, em
 *   pixels lógicos do projeto, inteiros. X cresce para a direita e Y para
 *   baixo; (0, 0) = centralizado.
 * - A imagem pode ficar parcial ou totalmente fora do canvas; a parte de fora é cortada.
 */

export interface ClipTransform {
  scale: number;
  x: number;
  y: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export const DEFAULT_TRANSFORM: Readonly<ClipTransform> = Object.freeze({ scale: 1, x: 0, y: 0 });
/** Hipótese inicial de produto (T8): 10% a 400%. */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
/**
 * Percorre toda a imagem a 400% no maior canvas aceito (doc 18). É fixo, e não relativo
 * ao formato, para que mudar o formato nunca invalide transformações existentes (R6).
 */
export const MAX_POSITION_X = 9600;
export const MAX_POSITION_Y = 9600;

const SCALE_DECIMALS = 10_000;

export function isValidScale(scale: unknown): scale is number {
  return (
    typeof scale === 'number' && Number.isFinite(scale) && scale >= MIN_SCALE && scale <= MAX_SCALE
  );
}

const isValidAxis = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= limit;

export const isValidPositionX = (x: unknown): x is number => isValidAxis(x, MAX_POSITION_X);
export const isValidPositionY = (y: unknown): y is number => isValidAxis(y, MAX_POSITION_Y);

export function isValidTransform(value: unknown): value is ClipTransform {
  if (typeof value !== 'object' || value === null) return false;
  const t = value as Record<string, unknown>;
  return isValidScale(t.scale) && isValidPositionX(t.x) && isValidPositionY(t.y);
}

export const isDefaultTransform = (t: ClipTransform) =>
  t.scale === DEFAULT_TRANSFORM.scale && t.x === DEFAULT_TRANSFORM.x && t.y === DEFAULT_TRANSFORM.y;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Limita à faixa válida e arredonda a 0,01%. NaN/infinito caem no padrão. */
export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_TRANSFORM.scale;
  return Math.round(clamp(scale, MIN_SCALE, MAX_SCALE) * SCALE_DECIMALS) / SCALE_DECIMALS;
}

function clampAxis(value: number, limit: number): number {
  if (!Number.isFinite(value)) return 0;
  // `+ 0` normaliza -0, que quebraria igualdade e histórico.
  return Math.round(clamp(value, -limit, limit)) + 0;
}

/** Sempre devolve uma transformação válida (usado por arrastes, que são contínuos). */
export function clampTransform(t: ClipTransform): ClipTransform {
  return {
    ...t,
    scale: clampScale(t.scale),
    x: clampAxis(t.x, MAX_POSITION_X),
    y: clampAxis(t.y, MAX_POSITION_Y),
  };
}

export interface Box {
  /** Canto superior esquerdo no canvas, em pixels lógicos (pode ser negativo). */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Tamanho da imagem em escala 1: maior encaixe proporcional dentro do canvas. */
export function fittedSize(mediaAspect: number, canvas: CanvasSize) {
  const canvasAspect = canvas.width / canvas.height;
  return mediaAspect >= canvasAspect
    ? { width: canvas.width, height: canvas.width / mediaAspect }
    : { width: canvas.height * mediaAspect, height: canvas.height };
}

/** Retângulo ocupado pela imagem transformada, em pixels lógicos do canvas. */
export function transformedBox(
  mediaAspect: number,
  transform: ClipTransform,
  canvas: CanvasSize,
): Box {
  const fitted = fittedSize(mediaAspect, canvas);
  const width = fitted.width * transform.scale;
  const height = fitted.height * transform.scale;
  return {
    x: (canvas.width - width) / 2 + transform.x,
    y: (canvas.height - height) / 2 + transform.y,
    width,
    height,
  };
}

/** Parte da imagem que aparece no canvas (null = totalmente fora). */
export function visibleBox(box: Box, canvas: CanvasSize): Box | null {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(canvas.width, box.x + box.width);
  const bottom = Math.min(canvas.height, box.y + box.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Transformação CSS do elemento de vídeo do monitor. O elemento tem exatamente o
 * tamanho do canvas e usa `object-fit: contain` (= escala 1); percentuais de `translate`
 * são relativos ao próprio elemento, logo o resultado não depende do tamanho da janela.
 */
export function previewCss(t: ClipTransform, canvas: CanvasSize): string {
  if (isDefaultTransform(t)) return '';
  const px = (t.x / canvas.width) * 100;
  const py = (t.y / canvas.height) * 100;
  return `translate(${px.toFixed(4)}%, ${py.toFixed(4)}%) scale(${t.scale})`;
}

/** Escala proporcional ao afastar/aproximar o ponteiro do centro da imagem (alças). */
export function scaleFromDrag(startScale: number, startDistance: number, distance: number): number {
  if (startDistance <= 0) return clampScale(startScale);
  return clampScale(startScale * (distance / startDistance));
}

/** Movimento do ponteiro na tela → pixels lógicos, conforme o tamanho atual do canvas. */
export function screenDeltaToCanvas(
  deltaPx: number,
  canvasScreenPx: number,
  canvasLogical: number,
) {
  return canvasScreenPx > 0 ? (deltaPx * canvasLogical) / canvasScreenPx : 0;
}

/**
 * Tolerância do encaixe nos centros, em pixels de TELA (hipótese de UX, T10): convertida
 * para pixels lógicos pelo tamanho atual do canvas, então vale igual em qualquer janela.
 */
export const CENTER_SNAP_SCREEN_PX = 8;

export interface CenterSnap {
  x: number;
  y: number;
  /** Centro horizontal da imagem alinhado ao do canvas: mostra a linha vertical. */
  centeredX: boolean;
  /** Centro vertical da imagem alinhado ao do canvas: mostra a linha horizontal. */
  centeredY: boolean;
}

/**
 * Como `x`/`y` já são o deslocamento do centro da imagem ao centro do canvas, alinhar é
 * valer 0 no eixo: o mesmo estado lógico do comando Centralizar, para qualquer escala e
 * proporção. É calculado da posição bruta a cada movimento, sem estado: afastar além da
 * tolerância solta o encaixe. Tolerância 0 desliga o encaixe (só o centro exato conta).
 */
export function snapToCenter(
  x: number,
  y: number,
  toleranceX: number,
  toleranceY: number,
): CenterSnap {
  const centeredX = Math.abs(x) <= toleranceX;
  const centeredY = Math.abs(y) <= toleranceY;
  return { x: centeredX ? 0 : x, y: centeredY ? 0 : y, centeredX, centeredY };
}

/** Texto curto para o rótulo do monitor e o painel. */
export const scalePercent = (scale: number) => Math.round(scale * 1000) / 10;
