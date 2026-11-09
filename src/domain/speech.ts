/**
 * Transcrição e legendas (CARTA 007, D-091). Módulo-folha: tipos, validação, estilo e geometria,
 * sem depender do motor de fala. Transcrição = o que foi dito, em tempo da MÍDIA. Legenda = o
 * que aparece, em tempo da SEQUÊNCIA. Todo texto é conteúdo não confiável.
 */
export const MAX_TEXT_LENGTH = 2000;
export const MAX_CAPTION_LINES = 6;
export const MIN_CAPTION_FONT = 12;
export const MAX_CAPTION_FONT = 400;
export const MAX_CAPTION_OUTLINE = 40;

const isTime = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[\w-]+$/.test(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f]/g;

/** Normaliza texto recebido: NFC, sem caracteres de controle (mantém quebra de linha). */
export const cleanText = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '').normalize('NFC');

const isText = (v: unknown, allowEmpty = false): v is string =>
  typeof v === 'string' && v.length <= MAX_TEXT_LENGTH && (allowEmpty || v.trim().length > 0);

// ---- transcrição ----

export interface TranscriptSegment {
  id: string;
  /** Tempo do ARQUIVO de mídia, em µs. */
  startUs: number;
  endUs: number;
  text: string;
  /** Corrigido à mão: nunca sobrescrito sem confirmação. */
  edited: boolean;
}

export interface Transcript {
  id: string;
  assetId: string;
  /** Clipe de origem; depois de dividir, a busca segue pela mídia e pelo intervalo. */
  clipId: string;
  language: string;
  modelId: string;
  rangeStartUs: number;
  rangeEndUs: number;
  segments: TranscriptSegment[];
  createdAt: string;
  updatedAt: string;
}

export const isValidSegment = (s: unknown): s is TranscriptSegment =>
  isObject(s) &&
  isId(s.id) &&
  isTime(s.startUs) &&
  isTime(s.endUs) &&
  s.endUs > s.startUs &&
  isText(s.text) &&
  typeof s.edited === 'boolean';

export const isValidTranscript = (t: unknown): t is Transcript =>
  isObject(t) &&
  isId(t.id) &&
  isId(t.assetId) &&
  isId(t.clipId) &&
  typeof t.language === 'string' &&
  t.language.length > 0 &&
  t.language.length <= 16 &&
  typeof t.modelId === 'string' &&
  t.modelId.length <= 64 &&
  isTime(t.rangeStartUs) &&
  isTime(t.rangeEndUs) &&
  t.rangeEndUs > t.rangeStartUs &&
  Array.isArray(t.segments) &&
  t.segments.every(isValidSegment) &&
  typeof t.createdAt === 'string' &&
  typeof t.updatedAt === 'string';

export const transcriptText = (t: Pick<Transcript, 'segments'>) =>
  t.segments.map((s) => s.text.trim()).join(' ');

// ---- legendas ----

/** Fontes do sistema, as mesmas para Chromium e FFmpeg; nenhuma é distribuída pelo projeto. */
export const CAPTION_FONTS = [
  { id: 'arial', label: 'Arial', css: 'Arial', file: 'arial.ttf' },
  { id: 'verdana', label: 'Verdana', css: 'Verdana', file: 'verdana.ttf' },
  { id: 'tahoma', label: 'Tahoma', css: 'Tahoma', file: 'tahoma.ttf' },
  { id: 'segoe', label: 'Segoe UI', css: 'Segoe UI', file: 'segoeui.ttf' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia', file: 'georgia.ttf' },
  { id: 'impact', label: 'Impact', css: 'Impact', file: 'impact.ttf' },
] as const;
export type CaptionFontId = (typeof CAPTION_FONTS)[number]['id'];
export type CaptionAlign = 'left' | 'center' | 'right';

export const captionFont = (id: CaptionFontId) => CAPTION_FONTS.find((f) => f.id === id)!;

export interface CaptionStyle {
  fontId: CaptionFontId;
  /** Pixels lógicos do canvas. */
  fontSize: number;
  color: string;
  outlineColor: string;
  outlineWidth: number;
  align: CaptionAlign;
  /** Âncora em fração do canvas (0–1): independe do tamanho da janela. */
  x: number;
  y: number;
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;
const STYLE_CHECKS: { [K in keyof CaptionStyle]: (v: unknown) => boolean } = {
  fontId: (v) => CAPTION_FONTS.some((f) => f.id === v),
  fontSize: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= MIN_CAPTION_FONT && v <= MAX_CAPTION_FONT,
  color: (v) => typeof v === 'string' && COLOR_RE.test(v),
  outlineColor: (v) => typeof v === 'string' && COLOR_RE.test(v),
  outlineWidth: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_CAPTION_OUTLINE,
  align: (v) => v === 'left' || v === 'center' || v === 'right',
  x: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1,
  y: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1,
};

export function isValidStyleChange(value: unknown): value is Partial<CaptionStyle> {
  if (!isObject(value)) return false;
  return Object.entries(value).every(([key, v]) => {
    const check = STYLE_CHECKS[key as keyof CaptionStyle] as ((x: unknown) => boolean) | undefined;
    return check !== undefined && check(v);
  });
}

export const isValidCaptionStyle = (value: unknown): value is CaptionStyle =>
  isValidStyleChange(value) && Object.keys(value).length === Object.keys(STYLE_CHECKS).length;

export function defaultCaptionStyle(width: number, height: number): CaptionStyle {
  const fontSize = Math.max(MIN_CAPTION_FONT, Math.round(Math.min(width, height) * 0.055));
  return {
    fontId: 'arial',
    fontSize,
    color: '#ffffff',
    outlineColor: '#000000',
    outlineWidth: Math.max(1, Math.round(fontSize * 0.08)),
    align: 'center',
    x: 0.5,
    y: 0.85,
  };
}

export interface CaptionLink {
  transcriptId: string;
  segmentId: string;
  clipId: string;
  assetId: string;
  /** Trecho da fala na mídia: a verdade do vínculo; o tempo na sequência deriva dele. */
  sourceStartUs: number;
  sourceEndUs: number;
  /** O trecho saiu de todos os clipes: legenda preservada, mas não exibida. */
  lost: boolean;
}

export interface Caption {
  id: string;
  /** Pode ter quebras de linha explícitas: nunca há quebra automática ao exibir. */
  text: string;
  /** Tempo global da sequência, em µs. */
  startUs: number;
  endUs: number;
  link: CaptionLink | null;
  /** Só o que difere do estilo padrão do projeto. */
  style: Partial<CaptionStyle>;
  visible: boolean;
}

const isValidLink = (l: unknown): l is CaptionLink =>
  isObject(l) &&
  isId(l.transcriptId) &&
  isId(l.segmentId) &&
  isId(l.clipId) &&
  isId(l.assetId) &&
  isTime(l.sourceStartUs) &&
  isTime(l.sourceEndUs) &&
  l.sourceEndUs > l.sourceStartUs &&
  typeof l.lost === 'boolean';

export const captionLines = (text: string) => text.split('\n');

export const isValidCaption = (c: unknown): c is Caption =>
  isObject(c) &&
  isId(c.id) &&
  isText(c.text) &&
  captionLines(c.text).length <= MAX_CAPTION_LINES &&
  isTime(c.startUs) &&
  isTime(c.endUs) &&
  c.endUs > c.startUs &&
  (c.link === null || isValidLink(c.link)) &&
  isValidStyleChange(c.style) &&
  typeof c.visible === 'boolean';

export const resolveCaptionStyle = (caption: Caption, base: CaptionStyle): CaptionStyle => ({
  ...base,
  ...caption.style,
});

/** Altura de linha como múltiplo da fonte; igual na prévia e na exportação. */
export const CAPTION_LINE_HEIGHT = 1.2;
/** Da borda superior da linha até a linha de base, como fração da fonte. */
const BASELINE_OFFSET = 0.95;

/**
 * Geometria única das legendas em pixels lógicos (T24). As duas saídas posicionam cada linha
 * pela linha de base e por uma âncora horizontal: o texto só difere pelos motores de fonte.
 */
export function captionGeometry(
  style: Pick<CaptionStyle, 'fontSize' | 'x' | 'y'>,
  lineCount: number,
  canvas: { width: number; height: number },
) {
  const lineHeight = style.fontSize * CAPTION_LINE_HEIGHT;
  const top = style.y * canvas.height - (lineCount * lineHeight) / 2;
  return {
    anchorX: style.x * canvas.width,
    baselines: Array.from(
      { length: lineCount },
      (_, i) => top + i * lineHeight + style.fontSize * BASELINE_OFFSET,
    ),
  };
}

/** Quebra gulosa por palavras, sem dividir palavras (só usada ao gerar a legenda). */
export function wrapWords(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && line.length + 1 + word.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Caracteres que cabem numa linha: aproxima a largura média de um glifo a 0,55 da fonte. */
export const captionMaxChars = (fontSize: number, canvasWidth: number) =>
  Math.max(8, Math.floor((canvasWidth * 0.9) / (fontSize * 0.55)));
