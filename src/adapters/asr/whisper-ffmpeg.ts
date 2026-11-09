/**
 * Motor de fala pelo filtro `whisper` do FFmpeg (CARTA 007, D-093). Puro: monta argumentos e
 * interpreta a saída. A mesma passada lê os silêncios, usados para ajustar o fim das falas.
 */
export interface AsrSegment {
  /** Relativo ao início do trecho, em µs. */
  startUs: number;
  endUs: number;
  text: string;
}

export interface AsrJob {
  input: string;
  /** Só o nome do arquivo: o processo roda na pasta do modelo (ver `whisperArgs`). */
  modelFile: string;
  destination: string;
  startUs: number;
  durationUs: number;
  language: string;
}

/** Trechos curtos trazem tempos reais de tokens, e já têm tamanho próximo de legenda. */
const MAX_SEGMENT_CHARS = 42;
const SILENCE_DB = -35;
const SILENCE_MIN_S = 0.35;
const seconds = (us: number) => (us / 1_000_000).toFixed(6);

/** Escapa um valor dentro de filtro: caminhos Windows têm `:`, que separa opções. */
export const filterValue = (value: string) =>
  `'${value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''")}'`;

/**
 * A fila cobre o trecho inteiro: blocos menores cortam o áudio às cegas e repetem ou perdem
 * palavras nas emendas (medido: WER de 3,2% para até 16% com blocos de 10 s). O modelo é
 * passado por nome relativo: o whisper.cpp não abre caminhos com acentos no Windows.
 */
export function whisperArgs(job: AsrJob): string[] {
  const queue = Math.ceil(job.durationUs / 1_000_000) + 5;
  const filter = [
    `silencedetect=n=${SILENCE_DB}dB:d=${SILENCE_MIN_S}`,
    'aresample=16000',
    'aformat=channel_layouts=mono',
    `whisper=model=${filterValue(job.modelFile)}:language=${job.language}:queue=${queue}:` +
      `use_gpu=false:max_len=${MAX_SEGMENT_CHARS}:destination=${filterValue(job.destination)}:format=json`,
  ].join(',');
  return [
    '-hide_banner', '-nostdin', '-nostats', '-v', 'info',
    '-ss', seconds(job.startUs), '-t', seconds(job.durationUs), '-i', job.input,
    '-map', '0:a:0', '-vn', '-af', filter, '-f', 'null', '-',
  ]; // prettier-ignore
}

/** Marcações que o modelo inventa em silêncio ou música: não são fala. */
export const isNonSpeech = (text: string) =>
  /^\s*[[(♪*].*[\])♪*]\s*$/u.test(text) || /^\s*[.…♪\s]*$/u.test(text);

/** Interpreta o JSON por linha do filtro (milissegundos), descartando o que não é válido. */
export function parseWhisperOutput(content: string, durationUs: number): AsrSegment[] {
  const segments: AsrSegment[] = [];
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    let raw: { start?: unknown; end?: unknown; text?: unknown };
    try {
      raw = JSON.parse(line) as typeof raw;
    } catch {
      continue;
    }
    if (typeof raw.start !== 'number' || typeof raw.end !== 'number') continue;
    if (typeof raw.text !== 'string' || isNonSpeech(raw.text)) continue;
    const startUs = Math.max(0, Math.round(raw.start) * 1000);
    const endUs = Math.min(durationUs, Math.round(raw.end) * 1000);
    if (endUs > startUs) segments.push({ startUs, endUs, text: raw.text.trim() });
  }
  return segments;
}

export interface Silence {
  startUs: number;
  endUs: number;
}

/** Lê os intervalos do `silencedetect` (stderr). Nunca devolve texto do log. */
export function parseSilences(log: string): Silence[] {
  const silences: Silence[] = [];
  let open: number | null = null;
  for (const match of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const us = Math.max(0, Math.round(Number(match[2]) * 1_000_000));
    if (match[1] === 'start') open = us;
    else if (open !== null) {
      silences.push({ startUs: open, endUs: us });
      open = null;
    }
  }
  return silences;
}

/**
 * O modelo estende a fala por cima das pausas. Se a borda do trecho cair num silêncio,
 * recua até a fala. Nunca inventa tempo: só encurta, e mantém ao menos metade do trecho.
 */
export function trimToSpeech(segments: AsrSegment[], silences: Silence[]): AsrSegment[] {
  return segments.map((segment) => {
    let { startUs, endUs } = segment;
    const inside = (t: number, s: Silence) => s.startUs <= t && t < s.endUs;
    const atEnd = silences.find((s) => inside(endUs - 1, s));
    if (atEnd) endUs = atEnd.startUs;
    const atStart = silences.find((s) => inside(startUs, s));
    if (atStart) startUs = atStart.endUs;
    const original = segment.endUs - segment.startUs;
    return endUs - startUs >= original / 2 ? { ...segment, startUs, endUs } : segment;
  });
}
