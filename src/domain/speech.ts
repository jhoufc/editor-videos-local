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
  { id: 'arial', label: 'Arial', css: 'Arial', weight: 400, file: 'arial.ttf' },
  { id: 'arial-bold', label: 'Arial Negrito', css: 'Arial', weight: 700, file: 'arialbd.ttf' },
  { id: 'arial-black', label: 'Arial Black', css: 'Arial Black', weight: 900, file: 'ariblk.ttf' },
  { id: 'verdana', label: 'Verdana', css: 'Verdana', weight: 400, file: 'verdana.ttf' },
  {
    id: 'verdana-bold',
    label: 'Verdana Negrito',
    css: 'Verdana',
    weight: 700,
    file: 'verdanab.ttf',
  },
  { id: 'tahoma', label: 'Tahoma', css: 'Tahoma', weight: 400, file: 'tahoma.ttf' },
  { id: 'segoe', label: 'Segoe UI', css: 'Segoe UI', weight: 400, file: 'segoeui.ttf' },
  {
    id: 'segoe-bold',
    label: 'Segoe UI Negrito',
    css: 'Segoe UI',
    weight: 700,
    file: 'segoeuib.ttf',
  },
  { id: 'trebuchet', label: 'Trebuchet', css: 'Trebuchet MS', weight: 400, file: 'trebuc.ttf' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia', weight: 400, file: 'georgia.ttf' },
  { id: 'times', label: 'Times New Roman', css: 'Times New Roman', weight: 400, file: 'times.ttf' },
  { id: 'courier', label: 'Courier New', css: 'Courier New', weight: 400, file: 'cour.ttf' },
  { id: 'comic', label: 'Comic Sans', css: 'Comic Sans MS', weight: 400, file: 'comic.ttf' },
  { id: 'impact', label: 'Impact', css: 'Impact', weight: 400, file: 'impact.ttf' },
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
  /** Falso = só o contorno (letra vazada); exige contorno maior que 0 para aparecer. */
  fill: boolean;
  /** Caixa atrás de cada linha, do tamanho da própria linha mais a margem. */
  box: boolean;
  boxColor: string;
  /** 0–100. */
  boxOpacity: number;
  boxPadding: number;
  /** Sombra preta deslocada, sem desfoque: igual na prévia e na exportação. */
  shadow: boolean;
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
  fill: (v) => typeof v === 'boolean',
  box: (v) => typeof v === 'boolean',
  boxColor: (v) => typeof v === 'string' && COLOR_RE.test(v),
  boxOpacity: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100,
  boxPadding: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 200,
  shadow: (v) => typeof v === 'boolean',
};

/** Estilo novo herda daqui o que não informar (migração 6 → 7 e modelos). */
export const STYLE_EFFECT_DEFAULTS = {
  fill: true,
  box: false,
  boxColor: '#000000',
  boxOpacity: 70,
  boxPadding: 12,
  shadow: false,
} as const;

export const SHADOW_COLOR = '#000000';
export const SHADOW_OPACITY = 0.6;
/** Deslocamento da sombra, proporcional à fonte. */
export const shadowOffset = (fontSize: number) => Math.max(2, Math.round(fontSize * 0.05));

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
    ...STYLE_EFFECT_DEFAULTS,
  };
}

/** Modelos de texto (D-098): só valores de estilo; o texto e a posição ficam com o usuário. */
export const TEXT_TEMPLATES = [
  {
    id: 'classic',
    label: 'Título clássico',
    scale: 0.09,
    style: { fontId: 'arial-black', color: '#ffffff', outlineColor: '#000000', outline: 0.06 },
  },
  {
    id: 'highlight',
    label: 'Destaque amarelo',
    scale: 0.1,
    style: {
      fontId: 'impact',
      color: '#ffd400',
      outlineColor: '#000000',
      outline: 0.07,
      shadow: true,
    },
  },
  {
    id: 'black-box',
    label: 'Caixa preta',
    scale: 0.07,
    style: {
      fontId: 'arial-bold',
      color: '#ffffff',
      outline: 0,
      box: true,
      boxColor: '#000000',
      boxOpacity: 75,
    },
  },
  {
    id: 'color-band',
    label: 'Faixa colorida',
    scale: 0.07,
    style: {
      fontId: 'segoe-bold',
      color: '#ffffff',
      outline: 0,
      box: true,
      boxColor: '#e63946',
      boxOpacity: 100,
    },
  },
  {
    id: 'hollow',
    label: 'Contorno vazado',
    scale: 0.1,
    style: {
      fontId: 'arial-black',
      color: '#ffffff',
      outlineColor: '#ffffff',
      outline: 0.035,
      fill: false,
    },
  },
  {
    id: 'serif',
    label: 'Clássico serifado',
    scale: 0.08,
    style: { fontId: 'georgia', color: '#ffffff', outline: 0, shadow: true },
  },
  {
    id: 'typewriter',
    label: 'Máquina de escrever',
    scale: 0.06,
    style: {
      fontId: 'courier',
      color: '#111111',
      outline: 0,
      box: true,
      boxColor: '#ffffff',
      boxOpacity: 90,
    },
  },
] as const;
export type TextTemplateId = (typeof TEXT_TEMPLATES)[number]['id'];

/** Estilo completo de um modelo para o formato atual, preservando posição e alinhamento. */
export function templateStyle(
  templateId: TextTemplateId,
  canvas: { width: number; height: number },
  keep: Pick<CaptionStyle, 'x' | 'y' | 'align'> = { x: 0.5, y: 0.5, align: 'center' },
): CaptionStyle {
  const template = TEXT_TEMPLATES.find((t) => t.id === templateId)!;
  const t = template.style as {
    fontId: CaptionFontId;
    color: string;
    outlineColor?: string;
    outline: number;
    fill?: boolean;
    box?: boolean;
    boxColor?: string;
    boxOpacity?: number;
    shadow?: boolean;
  };
  const fontSize = Math.min(
    MAX_CAPTION_FONT,
    Math.max(MIN_CAPTION_FONT, Math.round(Math.min(canvas.width, canvas.height) * template.scale)),
  );
  return {
    ...STYLE_EFFECT_DEFAULTS,
    ...keep,
    fontId: t.fontId,
    fontSize,
    color: t.color,
    outlineColor: t.outlineColor ?? '#000000',
    outlineWidth: Math.min(MAX_CAPTION_OUTLINE, Math.round(fontSize * t.outline)),
    fill: t.fill ?? true,
    box: t.box ?? false,
    boxColor: t.boxColor ?? STYLE_EFFECT_DEFAULTS.boxColor,
    boxOpacity: t.boxOpacity ?? STYLE_EFFECT_DEFAULTS.boxOpacity,
    boxPadding: Math.round(fontSize * 0.22),
    shadow: t.shadow ?? false,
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

/** `caption` vem da fala; `title` é texto livre (título), com estilo completo e sem vínculo. */
export type TextKind = 'caption' | 'title';

export interface Caption {
  id: string;
  kind: TextKind;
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
  (c.kind === 'caption' || c.kind === 'title') &&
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
