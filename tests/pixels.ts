import { spawnSync } from 'node:child_process';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';

/**
 * Cor média do centro de uma imagem (PNG/JPEG em memória), decodificada pelo
 * próprio FFmpeg — sem dependências extras de imagem nos testes.
 */
/** `fraction` = fração da largura/altura amostrada no centro (padrão 1/3). */
export function centerColor(image: Buffer, fraction = 3): { r: number; g: number; b: number } {
  const out = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-vf',
      `crop=iw/${fraction}:ih/${fraction},scale=1:1:flags=area`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { input: image, shell: false, maxBuffer: 1024 },
  );
  if (out.status !== 0 || out.stdout.length < 3) {
    throw new Error(`Falha ao ler pixels: ${out.stderr?.toString()}`);
  }
  return { r: out.stdout[0]!, g: out.stdout[1]!, b: out.stdout[2]! };
}

export type Dominant = 'red' | 'blue' | 'green' | 'black' | 'other';

export function dominant({ r, g, b }: { r: number; g: number; b: number }): Dominant {
  if (r < 40 && g < 40 && b < 40) return 'black';
  if (r > 150 && g < 90 && b < 90) return 'red';
  if (b > 150 && r < 90 && g < 90) return 'blue';
  if (g > 100 && r < 90 && b < 90) return 'green';
  return 'other';
}
