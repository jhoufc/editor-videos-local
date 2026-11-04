import { spawn } from 'node:child_process';
import type { Rational } from '../../domain/project';
import { parseSecondsToUs } from '../../domain/time';
import type { ProbedMedia } from '../../shared/ipc';
import { fail, ok, type Result } from '../../shared/result';

export interface FfprobeOptions {
  /** Executável do FFprobe: caminho absoluto ou nome resolvido pelo PATH. */
  executable: string;
  timeoutMs?: number;
  /** Limite de saída aceita, para não acumular memória com arquivos patológicos. */
  maxOutputBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT = 4 * 1024 * 1024;

export function ffprobeArgs(filePath: string): string[] {
  return [
    '-v',
    'error',
    '-hide_banner',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    '-i',
    filePath,
  ];
}

/**
 * Executa o FFprobe real via spawn sem shell. `filePath` já deve ter sido
 * validado pelo chamador (absoluto, arquivo regular, extensão permitida).
 */
export function runFfprobe(
  filePath: string,
  options: FfprobeOptions,
): Promise<Result<ProbedMedia>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Result<ProbedMedia>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(options.executable, ffprobeArgs(filePath), {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';

    const timer = setTimeout(() => {
      child.kill();
      finish(fail('FFPROBE_TIMEOUT', `FFprobe não respondeu em ${timeoutMs / 1000} s.`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxOutput) {
        child.kill();
        finish(fail('FFPROBE_OUTPUT_TOO_LARGE', 'Saída do FFprobe excedeu o limite.'));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        finish(
          fail(
            'FFPROBE_NOT_FOUND',
            'FFprobe não encontrado. Instale o FFmpeg e coloque-o no PATH, ou defina ' +
              'CLARO_FFPROBE_PATH com o caminho absoluto de ffprobe.exe.',
          ),
        );
      } else {
        finish(
          fail(
            'FFPROBE_SPAWN_FAILED',
            `Não foi possível executar o FFprobe (${error.code ?? 'erro'}).`,
          ),
        );
      }
    });

    child.on('close', (code) => {
      if (code !== 0) {
        finish(
          fail(
            'MEDIA_UNREADABLE',
            'O FFprobe não conseguiu ler o arquivo; ele pode estar corrompido ou em formato não suportado.',
          ),
        );
        return;
      }
      finish(parseFfprobeOutput(Buffer.concat(stdout).toString('utf8')));
    });
  });
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseRational(text: unknown): Rational | undefined {
  if (typeof text !== 'string') return undefined;
  const match = /^(\d+)\/(\d+)$/.exec(text);
  if (!match) return undefined;
  const num = Number(match[1]);
  const den = Number(match[2]);
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || num <= 0 || den <= 0) {
    return undefined;
  }
  return { num, den };
}

const positiveInt = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined;

/** Interpreta o JSON do FFprobe e valida os metadados mínimos (pura, testável). */
export function parseFfprobeOutput(json: string): Result<ProbedMedia> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return fail('FFPROBE_BAD_OUTPUT', 'Resposta do FFprobe não é JSON válido.');
  }
  if (!isObject(data)) return fail('FFPROBE_BAD_OUTPUT', 'Resposta do FFprobe vazia.');
  const streams = Array.isArray(data.streams) ? data.streams.filter(isObject) : [];
  const format = isObject(data.format) ? data.format : {};

  // Capas embutidas (attached_pic) não são vídeo de verdade.
  const video = streams.find(
    (s) =>
      s.codec_type === 'video' && !(isObject(s.disposition) && s.disposition.attached_pic === 1),
  );
  const audio = streams.find((s) => s.codec_type === 'audio');

  if (!video && !audio) {
    return fail('MEDIA_NO_STREAMS', 'O arquivo não contém faixas de vídeo nem de áudio.');
  }

  const durationText =
    typeof format.duration === 'string'
      ? format.duration
      : typeof video?.duration === 'string'
        ? video.duration
        : typeof audio?.duration === 'string'
          ? audio.duration
          : undefined;
  const durationUs = durationText ? parseSecondsToUs(durationText) : null;
  if (durationUs === null || durationUs <= 0) {
    return fail('MEDIA_NO_DURATION', 'Não foi possível determinar a duração da mídia.');
  }

  const result: ProbedMedia = {
    kind: video ? 'video' : 'audio',
    durationUs,
    audio: Boolean(audio),
  };
  if (typeof format.format_name === 'string') result.formatName = format.format_name;

  if (video) {
    const width = positiveInt(video.width);
    const height = positiveInt(video.height);
    if (!width || !height) {
      return fail('MEDIA_NO_DIMENSIONS', 'O vídeo não informa largura e altura válidas.');
    }
    result.width = width;
    result.height = height;
    const fps = parseRational(video.avg_frame_rate) ?? parseRational(video.r_frame_rate);
    if (fps) result.fps = fps;
    if (typeof video.codec_name === 'string') result.videoCodec = video.codec_name;
  }
  if (audio && typeof audio.codec_name === 'string') result.audioCodec = audio.codec_name;
  return ok(result);
}
