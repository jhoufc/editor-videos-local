/**
 * Miniaturas de vídeo para a timeline (D-029/D-030).
 *
 * - FFmpeg local (decodificador real; o FFprobe só lê metadados), `spawn` sem shell.
 * - Fila com concorrência limitada, timeout por quadro, saída JPEG ≤ 256×72 e ≤ 256 KB.
 * - Cache por sessão em diretório temporário próprio, apagado ao sair; LRU por quantidade.
 * - Chave = SHA-256(caminho normalizado, tamanho, mtime, instante, altura): nome de
 *   arquivo não identifica cache e alterar a mídia invalida automaticamente.
 * - Pedidos antigos (ticket menor) ainda na fila são descartados (cancelados).
 * - Servidas por `claro-media://thumb/<chave>`; nunca por caminho.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { THUMB_MAX_TIMES_PER_REQUEST } from '../shared/ipc';
import { fail, ok, type Result } from '../shared/result';

export { THUMB_MAX_TIMES_PER_REQUEST };
import { pathKey } from './files';

export const THUMB_HEIGHT = 72;
export const THUMB_MAX_WIDTH = 256;
export const THUMB_MAX_BYTES = 256 * 1024;
export const THUMB_CONCURRENCY = 2;
export const THUMB_TIMEOUT_MS = 10_000;
export const THUMB_CACHE_MAX_ENTRIES = 1500;

export type ThumbStatus = 'ok' | 'error' | 'cancelled';
export interface ThumbItem {
  timeUs: number;
  status: ThumbStatus;
  /** Chave opaca para `claro-media://thumb/<key>` quando status = ok. */
  key?: string;
}

/** Executa o FFmpeg; resolve com o código de saída ou erro de spawn. */
export type FfmpegRunner = (
  args: string[],
  timeoutMs: number,
) => Promise<{ code: number | null; spawnError?: string; timedOut?: boolean }>;

export const spawnFfmpegRunner =
  (executable: string): FfmpegRunner =>
  (args, timeoutMs) =>
    new Promise((resolve) => {
      let done = false;
      const finish = (r: { code: number | null; spawnError?: string; timedOut?: boolean }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(r);
      };
      const child = spawn(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      // stderr é drenado e descartado (pode conter caminhos).
      child.stderr.resume();
      const timer = setTimeout(() => {
        child.kill();
        finish({ code: null, timedOut: true });
      }, timeoutMs);
      child.on('error', (e: NodeJS.ErrnoException) =>
        finish({ code: null, spawnError: e.code ?? 'ERR' }),
      );
      child.on('close', (code) => finish({ code }));
    });

export function thumbnailArgs(input: string, timeUs: number, output: string): string[] {
  return [
    '-v',
    'error',
    '-nostdin',
    '-y',
    '-ss',
    (timeUs / 1_000_000).toFixed(6),
    '-i',
    input,
    '-frames:v',
    '1',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    `scale=w=${THUMB_MAX_WIDTH}:h=${THUMB_HEIGHT}:force_original_aspect_ratio=decrease`,
    '-q:v',
    '5',
    '-f',
    'image2',
    output,
  ];
}

interface Job {
  key: string;
  input: string;
  timeUs: number;
  ticket: number;
  resolve: (status: ThumbStatus) => void;
}

export interface ThumbnailServiceOptions {
  cacheDir: string;
  runner: FfmpegRunner;
  concurrency?: number;
  timeoutMs?: number;
  maxEntries?: number;
}

export class ThumbnailService {
  private readonly ready = new Map<string, string>(); // key → arquivo (ordem = LRU)
  private readonly inFlight = new Map<string, Promise<ThumbStatus>>();
  private readonly queue: Job[] = [];
  private running = 0;
  private latestTicket = 0;
  private ffmpegMissing = false;
  private readonly concurrency: number;
  private readonly timeoutMs: number;
  private readonly maxEntries: number;

  constructor(private readonly options: ThumbnailServiceOptions) {
    this.concurrency = options.concurrency ?? THUMB_CONCURRENCY;
    this.timeoutMs = options.timeoutMs ?? THUMB_TIMEOUT_MS;
    this.maxEntries = options.maxEntries ?? THUMB_CACHE_MAX_ENTRIES;
  }

  /** Arquivo de uma miniatura pronta (para o protocolo); undefined se desconhecida. */
  fileForKey(key: string): string | undefined {
    return this.ready.get(key);
  }

  get pending(): number {
    return this.queue.length + this.running;
  }

  /**
   * Gera (ou reaproveita) miniaturas de `input` nos instantes pedidos. `input` já
   * deve ter sido autorizado e validado pelo chamador.
   */
  async request(input: string, timesUs: number[], ticket: number): Promise<Result<ThumbItem[]>> {
    let info;
    try {
      info = await stat(input);
      if (!info.isFile()) throw new Error();
    } catch {
      return fail('MEDIA_MISSING', 'Arquivo de mídia não encontrado.');
    }
    if (this.ffmpegMissing) return this.ffmpegMissingError();
    if (ticket > this.latestTicket) {
      this.latestTicket = ticket;
      this.dropObsolete();
    }
    const fingerprint = `${pathKey(input)}|${info.size}|${info.mtimeMs}|${THUMB_HEIGHT}`;
    const items = await Promise.all(
      timesUs.map(async (timeUs): Promise<ThumbItem> => {
        const key = createHash('sha256').update(`${fingerprint}|${timeUs}`).digest('hex');
        const status = await this.ensure(key, input, timeUs, ticket);
        return status === 'ok' ? { timeUs, status, key } : { timeUs, status };
      }),
    );
    if (this.ffmpegMissing) return this.ffmpegMissingError();
    return ok(items);
  }

  private ffmpegMissingError(): Result<ThumbItem[]> {
    return fail(
      'FFMPEG_NOT_FOUND',
      'FFmpeg não encontrado para gerar miniaturas. Instale-o no PATH ou defina CLARO_FFMPEG_PATH.',
    );
  }

  private ensure(key: string, input: string, timeUs: number, ticket: number): Promise<ThumbStatus> {
    const cached = this.ready.get(key);
    if (cached) {
      // Toque LRU: reinsere no fim.
      this.ready.delete(key);
      this.ready.set(key, cached);
      return Promise.resolve('ok');
    }
    const existing = this.inFlight.get(key);
    if (existing) {
      // Pedido atual reaproveita trabalho enfileirado: herda o ticket mais novo.
      const queued = this.queue.find((j) => j.key === key);
      if (queued) queued.ticket = Math.max(queued.ticket, ticket);
      return existing;
    }
    const promise: Promise<ThumbStatus> = new Promise<ThumbStatus>((resolve) => {
      this.queue.push({ key, input, timeUs, ticket, resolve });
      this.pump();
    }).finally(() => {
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  private dropObsolete(): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const job = this.queue[i]!;
      if (job.ticket < this.latestTicket) {
        this.queue.splice(i, 1);
        this.inFlight.delete(job.key); // um pedido novo da mesma chave reenfileira
        job.resolve('cancelled');
      }
    }
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.running += 1;
      void this.run(job).finally(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }

  private async run(job: Job): Promise<void> {
    const output = path.join(this.options.cacheDir, `${job.key}.jpg`);
    const result = await this.options.runner(
      thumbnailArgs(job.input, job.timeUs, output),
      this.timeoutMs,
    );
    if (result.spawnError === 'ENOENT') this.ffmpegMissing = true;
    let valid = false;
    if (result.code === 0) {
      try {
        const info = await stat(output);
        valid = info.isFile() && info.size > 0 && info.size <= THUMB_MAX_BYTES;
      } catch {
        valid = false; // FFmpeg pode sair com 0 sem gerar quadro (instante após o fim)
      }
    }
    if (!valid) {
      await unlink(output).catch(() => undefined);
      job.resolve('error');
      return;
    }
    this.ready.set(job.key, output);
    await this.evict();
    job.resolve('ok');
  }

  private async evict(): Promise<void> {
    while (this.ready.size > this.maxEntries) {
      const [oldestKey, file] = this.ready.entries().next().value as [string, string];
      this.ready.delete(oldestKey);
      await unlink(file).catch(() => undefined);
    }
  }
}
