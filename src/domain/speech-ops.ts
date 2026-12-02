/**
 * Operações de transcrição e legenda (CARTA 007). Puras e atômicas: devolvem um novo Project
 * validado ou erro. O mapeamento de tempo usa o MESMO cálculo dos clipes (D-092).
 */
import { fail, ok, type Result } from '../shared/result';
import { timelineToSourceUs } from './edit';
import { sourceToTimelineUs } from './preview';
import {
  clipTimelineEndUs,
  randomId,
  validateProject,
  type Clip,
  type IdFactory,
  type Project,
} from './project';
import {
  captionLines,
  captionMaxChars,
  cleanText,
  MAX_CAPTION_LINES,
  MAX_TEXT_LENGTH,
  isValidStyleChange,
  isValidTranscript,
  resolveCaptionStyle,
  transcriptText,
  wrapWords,
  templateStyle,
  type Caption,
  type CaptionLink,
  type CaptionStyle,
  type TextTemplateId,
  type Transcript,
  type TranscriptSegment,
} from './speech';
import { frameDurationUs, isMicroseconds, type Microseconds } from './time';

export const TRANSCRIPT_JSON_VERSION = 1;
/** Hipóteses da geração (T14), ajustáveis com uso real. */
export const CAPTION_MAX_LINES = 2;
export const CAPTION_MAX_DURATION_US = 6_000_000;
export const CAPTION_MIN_DURATION_US = 700_000;
export const CAPTION_JOIN_GAP_US = 300_000;

function commit(project: Project, change: Partial<Project>): Result<Project> {
  const next: Project = { ...project, ...change };
  const issues = validateProject(next);
  if (issues.length > 0) return fail('EDIT_INVALID', `Operação inválida: ${issues[0]}`);
  return ok(next);
}

const textProblem = (text: string) =>
  text.trim().length === 0
    ? 'O texto não pode ficar vazio.'
    : text.length > MAX_TEXT_LENGTH
      ? `Use até ${MAX_TEXT_LENGTH} caracteres.`
      : null;

// ---- transcrição ----

/** Registra o resultado. `replace` troca a transcrição do mesmo clipe, com histórico. */
export function addTranscript(
  project: Project,
  transcript: Transcript,
  replace = false,
): Result<Project> {
  if (!isValidTranscript(transcript)) return fail('TRANSCRIPT_INVALID', 'Transcrição inválida.');
  if (!project.assets.some((a) => a.id === transcript.assetId)) {
    return fail('ASSET_NOT_FOUND', 'Mídia da transcrição não encontrada.');
  }
  const kept = replace
    ? project.transcripts.filter((t) => t.clipId !== transcript.clipId)
    : project.transcripts;
  return commit(project, { transcripts: [...kept, transcript] });
}

/** Transcrição que cobre o clipe: do próprio, ou da mesma mídia depois de dividir. */
export function transcriptForClip(project: Project, clip: Clip): Transcript | undefined {
  return (
    project.transcripts.find((t) => t.clipId === clip.id) ??
    project.transcripts.find(
      (t) =>
        t.assetId === clip.assetId &&
        t.rangeStartUs < clip.sourceOutUs &&
        clip.sourceInUs < t.rangeEndUs,
    )
  );
}

function updateSegments(
  project: Project,
  transcriptId: string,
  change: (segments: TranscriptSegment[]) => Result<TranscriptSegment[]>,
  now: Date,
): Result<Project> {
  const transcript = project.transcripts.find((t) => t.id === transcriptId);
  if (!transcript) return fail('TRANSCRIPT_NOT_FOUND', 'Transcrição não encontrada.');
  const segments = change(transcript.segments);
  if (!segments.ok) return segments;
  const updated = { ...transcript, segments: segments.value, updatedAt: now.toISOString() };
  return commit(project, {
    transcripts: project.transcripts.map((t) => (t.id === transcriptId ? updated : t)),
  });
}

/** Corrige o texto sem mexer nos tempos nem em outras falas (T10). */
export function editSegmentText(
  project: Project,
  transcriptId: string,
  segmentId: string,
  rawText: string,
  now = new Date(),
): Result<Project> {
  const text = cleanText(rawText).trim();
  const problem = textProblem(text);
  if (problem) return fail('SEGMENT_TEXT_INVALID', problem);
  return updateSegments(
    project,
    transcriptId,
    (segments) => {
      const current = segments.find((s) => s.id === segmentId);
      if (!current) return fail('SEGMENT_NOT_FOUND', 'Trecho não encontrado.');
      if (current.text === text) return fail('EDIT_NOOP', 'Nada mudou.');
      return ok(segments.map((s) => (s.id === segmentId ? { ...s, text, edited: true } : s)));
    },
    now,
  );
}

/** Une um trecho ao seguinte; o resultado cobre os dois intervalos. */
export function mergeSegmentWithNext(
  project: Project,
  transcriptId: string,
  segmentId: string,
  now = new Date(),
): Result<Project> {
  return updateSegments(
    project,
    transcriptId,
    (segments) => {
      const i = segments.findIndex((s) => s.id === segmentId);
      const a = segments[i];
      const b = segments[i + 1];
      if (!a || !b) return fail('SEGMENT_NO_NEXT', 'Não há trecho seguinte para unir.');
      const merged: TranscriptSegment = {
        ...a,
        endUs: b.endUs,
        text: `${a.text} ${b.text}`.slice(0, MAX_TEXT_LENGTH),
        edited: true,
      };
      return ok([...segments.slice(0, i), merged, ...segments.slice(i + 2)]);
    },
    now,
  );
}

/** Intervalo do trecho na sequência, se algum clipe ainda o usa. */
export function segmentTimelineRange(
  project: Project,
  transcript: Transcript,
  s: TranscriptSegment,
) {
  const clip = clipCovering(project, transcript.assetId, s.startUs, s.endUs, transcript.clipId);
  return clip && timelineRange(clip, s.startUs, s.endUs);
}

export function removeTranscript(project: Project, transcriptId: string): Result<Project> {
  if (!project.transcripts.some((t) => t.id === transcriptId)) {
    return fail('TRANSCRIPT_NOT_FOUND', 'Transcrição não encontrada.');
  }
  return commit(project, {
    transcripts: project.transcripts.filter((t) => t.id !== transcriptId),
  });
}

export interface TranscriptJson {
  schemaVersion: typeof TRANSCRIPT_JSON_VERSION;
  /** Base de `segments`: tempo do arquivo de mídia original, em microssegundos. */
  timeBase: 'media';
  timeUnit: 'microseconds';
  source: {
    mediaId: string;
    /** Só o nome do arquivo: nunca o caminho completo. */
    mediaName: string;
    language: string;
    model: string;
    rangeStartUs: number;
    rangeEndUs: number;
  };
  createdAt: string;
  updatedAt: string;
  text: string;
  segments: { id: string; startUs: number; endUs: number; text: string; edited: boolean }[];
  /** Mapeamento separado: onde cada trecho aparece hoje na sequência (null = fora de clipes). */
  timeline: { segmentId: string; startUs: number; endUs: number }[];
}

/** JSON UTF-8 versionado da transcrição, com as correções (T11, docs/21). */
export function buildTranscriptJson(
  project: Project,
  transcriptId: string,
): Result<TranscriptJson> {
  const t = project.transcripts.find((x) => x.id === transcriptId);
  if (!t) return fail('TRANSCRIPT_NOT_FOUND', 'Transcrição não encontrada.');
  const asset = project.assets.find((a) => a.id === t.assetId);
  return ok({
    schemaVersion: TRANSCRIPT_JSON_VERSION,
    timeBase: 'media',
    timeUnit: 'microseconds',
    source: {
      mediaId: t.assetId,
      mediaName: asset ? (asset.path.split(/[\\/]/).pop() ?? '') : '',
      language: t.language,
      model: t.modelId,
      rangeStartUs: t.rangeStartUs,
      rangeEndUs: t.rangeEndUs,
    },
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    text: transcriptText(t),
    segments: t.segments.map(({ id, startUs, endUs, text, edited }) => ({
      id,
      startUs,
      endUs,
      text,
      edited,
    })),
    timeline: t.segments.flatMap((s) => {
      const range = segmentTimelineRange(project, t, s);
      return range ? [{ segmentId: s.id, ...range }] : [];
    }),
  });
}

// ---- mapeamento mídia ↔ sequência ----

const midpoint = (a: number, b: number) => Math.floor((a + b) / 2);
const covers = (clip: Clip, t: number) => clip.sourceInUs <= t && t < clip.sourceOutUs;

function clipCovering(
  project: Project,
  assetId: string,
  startUs: number,
  endUs: number,
  preferredId?: string,
): Clip | undefined {
  const mid = midpoint(startUs, endUs);
  const preferred = project.clips.find((c) => c.id === preferredId);
  if (preferred && preferred.assetId === assetId && covers(preferred, mid)) return preferred;
  return project.clips.find((c) => c.assetId === assetId && covers(c, mid));
}

/** Trecho da mídia → sequência, cortado às bordas do clipe. */
function timelineRange(clip: Clip, startUs: number, endUs: number) {
  const start = Math.max(startUs, clip.sourceInUs);
  const end = Math.min(endUs, clip.sourceOutUs);
  const clipEnd = clipTimelineEndUs(clip);
  return {
    startUs: Math.max(sourceToTimelineUs(clip, start), clip.timelineStartUs),
    endUs: Math.min(sourceToTimelineUs(clip, end), clipEnd),
  };
}

// ---- geração ----

interface Block {
  startUs: number;
  endUs: number;
  text: string;
  segmentId: string;
}

const endsSentence = (text: string) => /[.!?…]["')\]]*$/.test(text.trim());

/** Junta trechos seguidos enquanto couberem; não atravessa pausas nem fim de frase. */
function buildBlocks(segments: TranscriptSegment[], maxChars: number): Block[] {
  const fits = (text: string) => wrapWords(text, maxChars).length <= CAPTION_MAX_LINES;
  const blocks: Block[] = [];
  for (const s of segments) {
    const last = blocks[blocks.length - 1];
    const text = s.text.trim();
    if (
      last &&
      s.startUs - last.endUs <= CAPTION_JOIN_GAP_US &&
      s.endUs - last.startUs <= CAPTION_MAX_DURATION_US &&
      !endsSentence(last.text) &&
      fits(`${last.text} ${text}`)
    ) {
      last.endUs = s.endUs;
      last.text = `${last.text} ${text}`;
    } else {
      blocks.push({ startUs: s.startUs, endUs: s.endUs, text, segmentId: s.id });
    }
  }
  return blocks.flatMap((b) => splitLongBlock(b, maxChars));
}

/**
 * Texto maior que a legenda: divide por palavras, com o tempo proporcional ao número de
 * caracteres. É uma aproximação de exibição; a transcrição mantém os tempos do modelo.
 */
function splitLongBlock(block: Block, maxChars: number): Block[] {
  const lines = wrapWords(block.text, maxChars);
  if (lines.length <= CAPTION_MAX_LINES) return [block];
  const parts: string[] = [];
  for (let i = 0; i < lines.length; i += CAPTION_MAX_LINES) {
    parts.push(lines.slice(i, i + CAPTION_MAX_LINES).join(' '));
  }
  const total = parts.reduce((sum, l) => sum + l.length, 0);
  const duration = block.endUs - block.startUs;
  let consumed = 0;
  return parts.map((text) => {
    const startUs = block.startUs + Math.round((consumed / total) * duration);
    consumed += text.length;
    const endUs = block.startUs + Math.round((consumed / total) * duration);
    return { ...block, startUs, endUs, text };
  });
}

/**
 * Gera legendas ligadas ao clipe. Substitui só as legendas já geradas deste clipe e
 * transcrição: quem chama confirma antes, e desfazer devolve as anteriores.
 */
export function generateCaptions(
  project: Project,
  transcriptId: string,
  clipId: string,
  newId: IdFactory = randomId,
): Result<Project> {
  const transcript = project.transcripts.find((t) => t.id === transcriptId);
  const clip = project.clips.find((c) => c.id === clipId);
  if (!transcript) return fail('TRANSCRIPT_NOT_FOUND', 'Transcrição não encontrada.');
  if (!clip) return fail('CLIP_NOT_FOUND', 'Clipe não encontrado.');
  const used = transcript.segments.filter((s) => covers(clip, midpoint(s.startUs, s.endUs)));
  if (used.length === 0) return fail('CAPTIONS_NO_SPEECH', 'Não há fala transcrita neste clipe.');
  const maxChars = captionMaxChars(project.captionStyle.fontSize, project.width);
  const created: Caption[] = buildBlocks(used, maxChars).flatMap((block) => {
    const range = timelineRange(clip, block.startUs, block.endUs);
    if (range.endUs <= range.startUs) return [];
    const text = wrapWords(block.text, maxChars).slice(0, MAX_CAPTION_LINES).join('\n');
    const link: CaptionLink = {
      transcriptId,
      segmentId: block.segmentId,
      clipId,
      assetId: clip.assetId,
      sourceStartUs: Math.max(block.startUs, clip.sourceInUs),
      sourceEndUs: Math.min(block.endUs, clip.sourceOutUs),
      lost: false,
    };
    return [
      { id: newId(), kind: 'caption' as const, text, ...range, link, style: {}, visible: true },
    ];
  });
  const others = project.captions.filter(
    (c) => !(c.link?.clipId === clipId && c.link.transcriptId === transcriptId),
  );
  return commit(project, { captions: extendShortCaptions([...others, ...created]) });
}

/** Legenda rápida demais vira leitura impossível: estende só para dentro da pausa seguinte. */
function extendShortCaptions(captions: Caption[]): Caption[] {
  const sorted = [...captions].sort((a, b) => a.startUs - b.startUs);
  return sorted.map((c, i) => {
    if (c.link === null || c.endUs - c.startUs >= CAPTION_MIN_DURATION_US) return c;
    const next = sorted[i + 1];
    const limit = next ? next.startUs : c.startUs + CAPTION_MIN_DURATION_US;
    return { ...c, endUs: Math.max(c.endUs, Math.min(limit, c.startUs + CAPTION_MIN_DURATION_US)) };
  });
}

export const captionsLinkedTo = (project: Project, clipId: string, transcriptId: string) =>
  project.captions.filter((c) => c.link?.clipId === clipId && c.link.transcriptId === transcriptId)
    .length;

// ---- sincronia com a timeline ----

/**
 * Aplicada a TODA edição (no reducer, um único ponto): a legenda ligada segue o clipe
 * movido, dividido, aparado ou com nova velocidade. Se o trecho sair de todos os clipes,
 * a legenda fica marcada e deixa de aparecer, sem perder texto nem estilo (T22).
 */
export function reconcileCaptions(before: Project, after: Project): Project {
  if (after.captions.length === 0 || before.clips === after.clips) return after;
  const known = new Set(before.clips.map((c) => c.id));
  let changed = false;
  const captions = after.captions.map((caption) => {
    const { link } = caption;
    if (!link) return caption;
    const mid = midpoint(link.sourceStartUs, link.sourceEndUs);
    const own = after.clips.find((c) => c.id === link.clipId);
    const clip =
      own && covers(own, mid)
        ? own
        : (after.clips.find(
            (c) => !known.has(c.id) && c.assetId === link.assetId && covers(c, mid),
          ) ?? after.clips.find((c) => c.assetId === link.assetId && covers(c, mid)));
    let next: Caption;
    if (!clip) {
      next = link.lost ? caption : { ...caption, link: { ...link, lost: true } };
    } else {
      const range = timelineRange(clip, link.sourceStartUs, link.sourceEndUs);
      next =
        range.startUs === caption.startUs &&
        range.endUs === caption.endUs &&
        clip.id === link.clipId &&
        !link.lost
          ? caption
          : { ...caption, ...range, link: { ...link, clipId: clip.id, lost: false } };
    }
    if (next !== caption) changed = true;
    return next;
  });
  return changed ? { ...after, captions } : after;
}

// ---- edição ----

function updateCaption(
  project: Project,
  id: string,
  change: (caption: Caption) => Result<Caption>,
): Result<Project> {
  const caption = project.captions.find((c) => c.id === id);
  if (!caption) return fail('CAPTION_NOT_FOUND', 'Legenda não encontrada.');
  const next = change(caption);
  if (!next.ok) return next;
  return commit(project, {
    captions: project.captions.map((c) => (c.id === id ? next.value : c)),
  });
}

export function setCaptionText(project: Project, id: string, rawText: string): Result<Project> {
  const text = cleanText(rawText).trim();
  const problem = textProblem(text);
  if (problem) return fail('CAPTION_TEXT_INVALID', problem);
  if (captionLines(text).length > MAX_CAPTION_LINES) {
    return fail('CAPTION_TOO_MANY_LINES', `Use até ${MAX_CAPTION_LINES} linhas.`);
  }
  return updateCaption(project, id, (c) =>
    c.text === text ? fail('EDIT_NOOP', 'Nada mudou.') : ok({ ...c, text }),
  );
}

/**
 * Novo intervalo na sequência (mover ou aparar). Mantém a legenda ligada se continuar dentro
 * do clipe, atualizando o trecho de origem; fora dele, passa a ser independente.
 */
export function setCaptionTiming(
  project: Project,
  id: string,
  startUs: Microseconds,
  endUs: Microseconds,
): Result<Project> {
  if (!isMicroseconds(startUs) || !isMicroseconds(endUs) || endUs <= startUs) {
    return fail('CAPTION_TIMING_INVALID', 'Intervalo de legenda inválido.');
  }
  if (endUs - startUs < frameDurationUs(project.fps)) {
    return fail('CAPTION_TOO_SHORT', 'A legenda precisa ter ao menos 1 quadro.');
  }
  return updateCaption(project, id, (c) => {
    if (c.startUs === startUs && c.endUs === endUs) return fail('EDIT_NOOP', 'Nada mudou.');
    const clip = project.clips.find((x) => x.id === c.link?.clipId);
    if (!c.link || !clip || startUs < clip.timelineStartUs || endUs > clipTimelineEndUs(clip)) {
      return ok({ ...c, startUs, endUs, link: null });
    }
    return ok({
      ...c,
      startUs,
      endUs,
      link: {
        ...c.link,
        sourceStartUs: timelineToSourceUs(clip, startUs),
        sourceEndUs: Math.min(timelineToSourceUs(clip, endUs), clip.sourceOutUs),
      },
    });
  });
}

/** Divide no instante: texto vai para os dois lados, e o usuário corrige cada um. */
export function splitCaption(
  project: Project,
  id: string,
  atUs: Microseconds,
  newId: IdFactory = randomId,
): Result<Project> {
  const caption = project.captions.find((c) => c.id === id);
  if (!caption) return fail('CAPTION_NOT_FOUND', 'Legenda não encontrada.');
  const minUs = frameDurationUs(project.fps);
  if (atUs - caption.startUs < minUs || caption.endUs - atUs < minUs) {
    return fail('CAPTION_SPLIT_OUTSIDE', 'Posicione o playhead dentro da legenda selecionada.');
  }
  const clip = project.clips.find((x) => x.id === caption.link?.clipId);
  const sourceAt = clip ? timelineToSourceUs(clip, atUs) : null;
  const leftLink = caption.link && sourceAt !== null && { ...caption.link, sourceEndUs: sourceAt };
  const rightLink = caption.link &&
    sourceAt !== null && { ...caption.link, sourceStartUs: sourceAt };
  const left: Caption = { ...caption, endUs: atUs, link: leftLink || null };
  const right: Caption = { ...caption, id: newId(), startUs: atUs, link: rightLink || null };
  return commit(project, {
    captions: project.captions.flatMap((c) => (c.id === id ? [left, right] : [c])),
  });
}

export function removeCaption(project: Project, id: string): Result<Project> {
  if (!project.captions.some((c) => c.id === id)) {
    return fail('CAPTION_NOT_FOUND', 'Legenda não encontrada.');
  }
  return commit(project, { captions: project.captions.filter((c) => c.id !== id) });
}

export const setCaptionVisible = (project: Project, id: string, visible: boolean) =>
  updateCaption(project, id, (c) =>
    c.visible === visible ? fail('EDIT_NOOP', 'Nada mudou.') : ok({ ...c, visible }),
  );

/** Desfaz o vínculo: a legenda passa a valer exatamente onde está. */
export const unlinkCaption = (project: Project, id: string) =>
  updateCaption(project, id, (c) => (c.link ? ok({ ...c, link: null }) : fail('EDIT_NOOP', '')));

/** Ajuste individual: só as propriedades alteradas deixam de herdar o padrão (T18). */
export function setCaptionStyle(
  project: Project,
  id: string,
  change: Partial<CaptionStyle>,
): Result<Project> {
  if (!isValidStyleChange(change)) return fail('CAPTION_STYLE_INVALID', 'Estilo inválido.');
  return updateCaption(project, id, (c) => ok({ ...c, style: { ...c.style, ...change } }));
}

export const resetCaptionStyle = (project: Project, id: string) =>
  updateCaption(project, id, (c) =>
    Object.keys(c.style).length === 0 ? fail('EDIT_NOOP', '') : ok({ ...c, style: {} }),
  );

/** Muda o padrão; legendas com ajustes próprios mantêm o que personalizaram. */
export function setDefaultCaptionStyle(
  project: Project,
  change: Partial<CaptionStyle>,
): Result<Project> {
  if (!isValidStyleChange(change)) return fail('CAPTION_STYLE_INVALID', 'Estilo inválido.');
  return commit(project, { captionStyle: { ...project.captionStyle, ...change } });
}

/** "Salvar como padrão": promove o visual da legenda e a devolve à herança. */
export function promoteCaptionStyle(project: Project, id: string): Result<Project> {
  const caption = project.captions.find((c) => c.id === id);
  if (!caption) return fail('CAPTION_NOT_FOUND', 'Legenda não encontrada.');
  return commit(project, {
    captionStyle: resolveCaptionStyle(caption, project.captionStyle),
    captions: project.captions.map((c) => (c.id === id ? { ...c, style: {} } : c)),
  });
}

/** Duração inicial de um texto novo. */
export const TITLE_DURATION_US = 3_000_000;

/**
 * Texto livre (título) no instante pedido, com o estilo completo do modelo: não herda o
 * padrão das legendas. Fica centralizado; o usuário ajusta texto, tempo e lugar.
 */
export function addTitle(
  project: Project,
  templateId: TextTemplateId,
  startUs: Microseconds,
  newId: IdFactory = randomId,
): Result<{ project: Project; id: string }> {
  if (!isMicroseconds(startUs)) return fail('TITLE_INVALID_START', 'Instante inválido.');
  const id = newId();
  const title: Caption = {
    id,
    kind: 'title',
    text: 'Seu texto aqui',
    startUs,
    endUs: startUs + TITLE_DURATION_US,
    link: null,
    style: templateStyle(templateId, project),
    visible: true,
  };
  const result = commit(project, { captions: [...project.captions, title] });
  return result.ok ? ok({ project: result.value, id }) : result;
}

/** Troca o visual pelo do modelo, mantendo texto, tempo, posição e alinhamento. */
export function applyTextTemplate(
  project: Project,
  id: string,
  templateId: TextTemplateId,
): Result<Project> {
  return updateCaption(project, id, (c) => {
    const current = resolveCaptionStyle(c, project.captionStyle);
    const style = templateStyle(templateId, project, {
      x: current.x,
      y: current.y,
      align: current.align,
    });
    return ok({ ...c, style });
  });
}

/**
 * Textos exibidos no instante; início inclusivo, fim exclusivo, como os clipes. Legendas
 * primeiro e títulos por cima, na ordem de criação: a mesma ordem da exportação.
 */
export const activeCaptions = (project: Project, t: Microseconds) =>
  project.captions
    .filter((c) => c.visible && !c.link?.lost && c.startUs <= t && t < c.endUs)
    .sort((a, b) => Number(a.kind === 'title') - Number(b.kind === 'title'));
