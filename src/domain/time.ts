/** Todas as grandezas temporais do domínio são microssegundos inteiros. */
export type Microseconds = number;

export const US_PER_SECOND = 1_000_000;

export function isMicroseconds(value: unknown): value is Microseconds {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Converte segundos decimais em texto (ex.: "12.345678", saída do FFprobe) para
 * microssegundos inteiros sem passar por ponto flutuante. Frações além de 1 µs
 * são arredondadas para o microssegundo mais próximo.
 */
export function parseSecondsToUs(text: string): Microseconds | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = match[2] ?? '';
  let micros = Number((fraction + '000000').slice(0, 6));
  if (fraction.length > 6 && Number(fraction[6]) >= 5) micros += 1;
  const result = whole * US_PER_SECOND + micros;
  return Number.isSafeInteger(result) ? result : null;
}

/** Formata microssegundos como H:MM:SS.mmm (ou M:SS.mmm abaixo de 1 hora). */
export function formatUs(us: Microseconds): string {
  const totalMs = Math.round(us / 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const mmm = String(ms).padStart(3, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}.${mmm}` : `${m}:${ss}.${mmm}`;
}

/** Taxa de quadros racional (num/den quadros por segundo). */
export interface FrameRate {
  num: number;
  den: number;
}

/** Instante de início do quadro `index`, arredondado ao µs (sem acumular erro). */
export function frameToUs(index: number, fps: FrameRate): Microseconds {
  return Math.round((index * US_PER_SECOND * fps.den) / fps.num);
}

/** Índice do quadro mais próximo de `us`. */
export function nearestFrame(us: Microseconds, fps: FrameRate): number {
  return Math.round((us * fps.num) / (US_PER_SECOND * fps.den));
}

/** Índice do quadro que contém `us` (o último que começou em ou antes de `us`). */
export function frameContaining(us: Microseconds, fps: FrameRate): number {
  const index = Math.floor((us * fps.num) / (US_PER_SECOND * fps.den));
  // Corrige arredondamento: o início do próximo quadro pode cair exatamente em `us`.
  return frameToUs(index + 1, fps) <= us ? index + 1 : index;
}

/** Ajusta `us` ao início de quadro mais próximo da grade do projeto. */
export function snapToFrame(us: Microseconds, fps: FrameRate): Microseconds {
  return frameToUs(nearestFrame(us, fps), fps);
}

/** Duração nominal de um quadro (arredondada; use frameToUs para posições). */
export function frameDurationUs(fps: FrameRate): Microseconds {
  return frameToUs(1, fps);
}

/** Timecode HH:MM:SS:FF na grade do projeto (FF = quadro dentro do segundo). */
export function formatTimecode(us: Microseconds, fps: FrameRate): string {
  const frame = frameContaining(Math.max(0, us), fps);
  const fpsRounded = Math.round(fps.num / fps.den);
  const totalSeconds = Math.floor((frame * fps.den) / fps.num);
  const ff = frame - nearestFrame(totalSeconds * US_PER_SECOND, fps);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(Math.min(Math.max(ff, 0), fpsRounded - 1))}`;
}
