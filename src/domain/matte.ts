/**
 * Remoção de fundo no domínio (CARTA 006, D-083). Módulo-folha: limites, formato do efeito e
 * contas de quadros, sem depender do modelo de IA nem de arquivos. O resultado derivado fica
 * no cache do aplicativo; o projeto guarda só a identidade dele e nunca os pixels.
 */
export const MATTE_MAX_DURATION_US = 60_000_000;
export const MATTE_MAX_FPS = 60;
export const MATTE_MAX_FRAMES = MATTE_MAX_FPS * 60;
/** Lado maior do resultado: acima disto a imagem é reduzida antes da inferência. */
export const MATTE_MAX_LONG_SIDE = 1920;
/** Resolução interna em que o modelo enxerga a cena (docs/20: medido em vídeo real). */
export const MATTE_INFERENCE_LONG_SIDE = 512;
/** Sobe quando decodificação, inferência ou codificação mudarem o resultado. */
export const MATTE_PIPELINE_VERSION = 1;
export const MATTE_MODEL_ID = 'rvm_mobilenetv3_fp32';

const RESULT_ID_RE = /^[0-9a-f]{64}$/;
export const isMatteResultId = (value: unknown): value is string =>
  typeof value === 'string' && RESULT_ID_RE.test(value);

export interface ClipMatte {
  enabled: boolean;
  /** Identidade do resultado no cache (SHA-256 dos parâmetros do processamento). */
  resultId: string;
  modelId: string;
  pipelineVersion: number;
  /** Trecho da mídia processado; o clipe pode usar qualquer parte dele. */
  rangeStartUs: number;
  rangeEndUs: number;
}

export function isValidClipMatte(value: unknown): value is ClipMatte {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  const isTime = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  return (
    typeof m.enabled === 'boolean' &&
    isMatteResultId(m.resultId) &&
    typeof m.modelId === 'string' &&
    m.modelId.length > 0 &&
    m.modelId.length <= 64 &&
    Number.isSafeInteger(m.pipelineVersion) &&
    isTime(m.rangeStartUs) &&
    isTime(m.rangeEndUs) &&
    m.rangeEndUs > m.rangeStartUs
  );
}

type SourceRange = { sourceInUs: number; sourceOutUs: number };

/** O resultado cobre o trecho usado? Cortar por dentro mantém válido; ampliar invalida. */
export const matteCovers = (matte: ClipMatte, clip: SourceRange) =>
  matte.rangeStartUs <= clip.sourceInUs && clip.sourceOutUs <= matte.rangeEndUs;

/** Efeito ligado cujo resultado não serve mais: nunca aplicado em silêncio. */
export const matteIsStale = (clip: SourceRange & { matte: ClipMatte | null }) =>
  clip.matte !== null &&
  (!matteCovers(clip.matte, clip) ||
    clip.matte.pipelineVersion !== MATTE_PIPELINE_VERSION ||
    clip.matte.modelId !== MATTE_MODEL_ID);

/** Efeito que realmente vale agora para o clipe (prévia e exportação). */
export function activeMatte(clip: SourceRange & { matte: ClipMatte | null }): ClipMatte | null {
  return clip.matte?.enabled && !matteIsStale(clip) ? clip.matte : null;
}

/** Taxa constante do resultado: a da mídia, inteira e limitada (VFR vira CFR, docs/20). */
export function matteFps(fps: { num: number; den: number } | undefined, fallback: number): number {
  const value = fps ? fps.num / fps.den : fallback;
  return Math.min(MATTE_MAX_FPS, Math.max(1, Math.round(value)));
}

export const matteFrameCount = (durationUs: number, fps: number) =>
  Math.ceil((durationUs * fps) / 1_000_000);

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Tamanho de exibição (rotação e SAR), par e limitado. O FFprobe entrega o codificado. */
export function matteFrameSize(width: number, height: number, rotation = 0, sar = 1) {
  const quarterTurn = Math.abs(rotation) % 180 === 90;
  const shownWidth = width * (sar > 0 ? sar : 1);
  const w = quarterTurn ? height : shownWidth;
  const h = quarterTurn ? shownWidth : height;
  const reduce = Math.min(1, MATTE_MAX_LONG_SIDE / Math.max(w, h));
  return { width: even(w * reduce), height: even(h * reduce) };
}

export const matteDownsampleRatio = (width: number, height: number) =>
  Math.min(1, MATTE_INFERENCE_LONG_SIDE / Math.max(width, height));
