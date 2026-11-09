/**
 * Análise do arquivo EXPORTADO para os testes (decodificação pelo próprio FFmpeg).
 * - frameColorAt: cor dominante do centro do quadro em t.
 * - audioWindow: amostras mono float32 de uma janela do áudio decodificado.
 * - toneAmplitude: amplitude de uma frequência (Goertzel) numa janela.
 */
import { spawnSync } from 'node:child_process';
import { centerColor, dominant, type Dominant } from './pixels';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const RATE = 48_000;

export function frameAt(file: string, seconds: number): Buffer {
  const r = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-ss',
      seconds.toFixed(3),
      '-i',
      file,
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'png',
      'pipe:1',
    ],
    { shell: false, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`frameAt: ${r.stderr.toString()}`);
  return r.stdout;
}

export function frameColorAt(file: string, seconds: number, fraction = 3): Dominant {
  return dominant(centerColor(frameAt(file, seconds), fraction));
}

export type ColorTest = (r: number, g: number, b: number) => boolean;

/**
 * Retângulo que contém os pixels aprovados em `test` no quadro em `seconds` (null se
 * nenhum). Ignora pontos isolados: uma linha/coluna só conta com ao menos 8 pixels,
 * para não medir artefatos de compressão.
 */
export function boundsOf(
  file: string,
  seconds: number,
  test: ColorTest,
  size = { width: 1920, height: 1080 },
) {
  const r = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-ss',
      seconds.toFixed(3),
      '-i',
      file,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { shell: false, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`boundsOf: ${r.stderr.toString()}`);
  const { width: WIDTH, height: HEIGHT } = size;
  const columns = new Uint32Array(WIDTH);
  const rows = new Uint32Array(HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      if (test(r.stdout[i]!, r.stdout[i + 1]!, r.stdout[i + 2]!)) {
        columns[x]! += 1;
        rows[y]! += 1;
      }
    }
  }
  const span = (counts: Uint32Array) => {
    const hits = [...counts.keys()].filter((i) => counts[i]! >= 8);
    return hits.length > 0 ? ([hits[0]!, hits[hits.length - 1]! + 1] as const) : null;
  };
  const xs = span(columns);
  const ys = span(rows);
  if (!xs || !ys) return null;
  return { x: xs[0], y: ys[0], width: xs[1] - xs[0], height: ys[1] - ys[0] };
}

/** Pixel médio de uma faixa vertical (para conferir barras pretas laterais). */
export function regionColor(file: string, seconds: number, crop: string) {
  const png = frameAt(file, seconds);
  const r = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-vf',
      `crop=${crop},scale=1:1:flags=area`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { input: png, shell: false },
  );
  return { r: r.stdout[0]!, g: r.stdout[1]!, b: r.stdout[2]! };
}

export function decodeAudio(file: string, startS = 0, durationS?: number): Float32Array {
  const args = ['-v', 'error', '-ss', startS.toFixed(3), '-i', file];
  if (durationS !== undefined) args.push('-t', durationS.toFixed(3));
  args.push('-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1');
  const r = spawnSync(FFMPEG, args, { shell: false, maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodeAudio: ${r.stderr.toString()}`);
  const buf = r.stdout;
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
}

/** Estéreo, para medir pico real de saída (sem misturar canais). */
export function peakOf(file: string): number {
  const r = spawnSync(
    FFMPEG,
    ['-v', 'error', '-i', file, '-vn', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
    { shell: false, maxBuffer: 512 * 1024 * 1024 },
  );
  const s = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 4));
  let max = 0;
  for (const v of s) max = Math.max(max, Math.abs(v));
  return max;
}

/** Amplitude estimada da senoide de `freq` Hz na janela (Goertzel). */
export function toneAmplitude(samples: Float32Array, freq: number): number {
  const n = samples.length;
  if (n === 0) return 0;
  const k = Math.round((n * freq) / RATE);
  const w = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = samples[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / n;
}

export function window(file: string, fromS: number, toS: number) {
  return decodeAudio(file, fromS, toS - fromS);
}

/** Primeiro instante (s) em que a frequência passa de `threshold`, varrendo janelas de 10 ms. */
export function onsetOf(
  samples: Float32Array,
  freq: number,
  threshold: number,
  offsetS: number,
): number | null {
  const step = RATE / 100;
  for (let i = 0; i + step * 2 <= samples.length; i += step) {
    if (toneAmplitude(samples.subarray(i, i + step * 2), freq) > threshold)
      return offsetS + i / RATE;
  }
  return null;
}
