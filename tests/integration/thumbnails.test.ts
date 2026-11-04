import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHandlers } from '../../src/main/ipc-handlers';
import { MediaAccess } from '../../src/main/media-access';
import { handleMediaRequest } from '../../src/main/media-protocol';
import {
  spawnFfmpegRunner,
  ThumbnailService,
  type FfmpegRunner,
} from '../../src/main/thumbnail-service';
import { IPC_CHANNELS } from '../../src/shared/ipc';
import { ok } from '../../src/shared/result';
import { centerColor, dominant } from '../pixels';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const ffmpegAvailable = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;

let dir: string;
let media: string;
const S = 1_000_000;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro thumbs ç&-'));
  media = path.join(dir, 'vídeo vermelho e azul.mp4');
  await writeFile(media, 'placeholder');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Runner falso: grava um JPEG mínimo no destino e registra concorrência. */
function fakeRunner(opts: { delayMs?: number; fail?: boolean; enoent?: boolean } = {}) {
  const state = { calls: 0, running: 0, maxRunning: 0, args: [] as string[][] };
  const runner: FfmpegRunner = async (args) => {
    state.calls += 1;
    state.args.push(args);
    state.running += 1;
    state.maxRunning = Math.max(state.maxRunning, state.running);
    await new Promise((r) => setTimeout(r, opts.delayMs ?? 5));
    state.running -= 1;
    if (opts.enoent) return { code: null, spawnError: 'ENOENT' };
    if (opts.fail) return { code: 1 };
    await writeFile(args[args.length - 1]!, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    return { code: 0 };
  };
  return { runner, state };
}

async function newService(
  runner: FfmpegRunner,
  extra: Partial<ConstructorParameters<typeof ThumbnailService>[0]> = {},
) {
  const cacheDir = await mkdtemp(path.join(dir, 'cache-'));
  return { service: new ThumbnailService({ cacheDir, runner, ...extra }), cacheDir };
}

describe('ThumbnailService (D-030, CA-003-06)', () => {
  it('limita concorrência, deduplica e reaproveita cache', async () => {
    const { runner, state } = fakeRunner({ delayMs: 20 });
    const { service } = await newService(runner);
    const times = [0, 1, 2, 3, 4, 5].map((i) => i * S);
    const [a, b] = await Promise.all([
      service.request(media, times, 1),
      service.request(media, times, 1),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(state.calls).toBe(6); // duplicatas simultâneas compartilham trabalho
    expect(state.maxRunning).toBeLessThanOrEqual(2);
    const again = await service.request(media, times, 2);
    expect(state.calls).toBe(6); // tudo do cache
    if (again.ok) expect(again.value.every((i) => i.status === 'ok' && i.key)).toBe(true);
  });

  it('chave muda quando a mídia de origem muda (invalidação)', async () => {
    const { runner, state } = fakeRunner();
    const { service } = await newService(runner);
    const first = await service.request(media, [0], 1);
    const future = new Date(Date.now() + 60_000);
    await utimes(media, future, future);
    const second = await service.request(media, [0], 1);
    expect(state.calls).toBe(2);
    if (first.ok && second.ok) expect(first.value[0]!.key).not.toBe(second.value[0]!.key);
  });

  it('chave não depende do nome: dois arquivos com mesmo nome em pastas diferentes', async () => {
    const otherDir = await mkdtemp(path.join(dir, 'outra-'));
    const twin = path.join(otherDir, path.basename(media));
    await writeFile(twin, 'placeholder');
    const { runner } = fakeRunner();
    const { service } = await newService(runner);
    const a = await service.request(media, [0], 1);
    const b = await service.request(twin, [0], 1);
    if (a.ok && b.ok) expect(a.value[0]!.key).not.toBe(b.value[0]!.key);
  });

  it('ticket novo cancela trabalhos antigos ainda na fila', async () => {
    const { runner, state } = fakeRunner({ delayMs: 30 });
    const { service } = await newService(runner, { concurrency: 1 });
    const old = service.request(
      media,
      [10, 11, 12, 13, 14].map((i) => i * S),
      1,
    );
    await new Promise((r) => setTimeout(r, 5));
    const current = await service.request(media, [20 * S], 2);
    const oldResult = await old;
    expect(current.ok && current.value[0]!.status).toBe('ok');
    if (!oldResult.ok) throw new Error();
    const statuses = oldResult.value.map((i) => i.status);
    expect(statuses[0]).toBe('ok'); // já em execução: termina
    expect(statuses.slice(1)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(state.calls).toBe(2);
  });

  it('falha do decodificador, FFmpeg ausente e mídia ausente', async () => {
    const failing = await newService(fakeRunner({ fail: true }).runner);
    const r = await failing.service.request(media, [0], 1);
    expect(r.ok && r.value[0]!.status).toBe('error');
    expect(await readdir(failing.cacheDir)).toEqual([]);

    const missingBin = await newService(fakeRunner({ enoent: true }).runner);
    expect(await missingBin.service.request(media, [0], 1)).toMatchObject({
      error: { code: 'FFMPEG_NOT_FOUND' },
    });

    const ok1 = await newService(fakeRunner().runner);
    expect(await ok1.service.request(path.join(dir, 'nao-existe.mp4'), [0], 1)).toMatchObject({
      error: { code: 'MEDIA_MISSING' },
    });
  });

  it('LRU remove arquivos além do limite', async () => {
    const { service, cacheDir } = await newService(fakeRunner().runner, { maxEntries: 3 });
    await service.request(
      media,
      [0, 1, 2, 3, 4].map((i) => i * S),
      1,
    );
    expect((await readdir(cacheDir)).length).toBe(3);
  });

  it('argumentos: spawn sem shell com caminho como argumento separado e saída limitada', async () => {
    const { runner, state } = fakeRunner();
    const { service } = await newService(runner);
    await service.request(media, [1_500_000], 1);
    const args = state.args[0]!;
    expect(args[args.indexOf('-i') + 1]).toBe(media);
    expect(args[args.indexOf('-ss') + 1]).toBe('1.500000');
    expect(args.join(' ')).toContain('scale=w=256:h=72:force_original_aspect_ratio=decrease');
  });
});

describe.skipIf(!ffmpegAvailable)('miniaturas reais com FFmpeg (CA-003-04)', () => {
  let real: string;
  beforeAll(() => {
    real = path.join(dir, 'vermelho→azul.mp4');
    const r = spawnSync(
      FFMPEG,
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x240:r=25:d=1',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:r=25:d=1',
        '-filter_complex',
        '[0:v][1:v]concat=n=2:v=1[v]',
        '-map',
        '[v]',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        real,
      ],
      { shell: false },
    );
    if (r.status !== 0) throw new Error(r.stderr.toString());
  });

  it('extrai o quadro do instante pedido e o serve pelo protocolo', async () => {
    const cacheDir = await mkdtemp(path.join(dir, 'real-'));
    const service = new ThumbnailService({ cacheDir, runner: spawnFfmpegRunner(FFMPEG) });
    const hash = createHash('sha256')
      .update(await readFile(real))
      .digest('hex');
    const result = await service.request(real, [500_000, 1_500_000], 1);
    if (!result.ok) throw new Error(result.error.message);
    const [first, second] = result.value;
    expect(first!.status).toBe('ok');
    const red = await readFile(service.fileForKey(first!.key!)!);
    const blue = await readFile(service.fileForKey(second!.key!)!);
    expect(dominant(centerColor(red))).toBe('red');
    expect(dominant(centerColor(blue))).toBe('blue');
    expect(red.length).toBeLessThanOrEqual(256 * 1024);

    const res = await handleMediaRequest(
      new Request(`claro-media://thumb/${first!.key}`),
      new MediaAccess(),
      service,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    // Instante após o fim da mídia: sem quadro → erro, sem arquivo inválido.
    const beyond = await service.request(real, [9 * S], 1);
    expect(beyond.ok && beyond.value[0]!.status).toBe('error');
    // Original intacto.
    expect(
      createHash('sha256')
        .update(await readFile(real))
        .digest('hex'),
    ).toBe(hash);
  });
});

describe('controle de acesso das miniaturas (CA-003-15)', () => {
  it('protocolo só serve chaves emitidas; formato inválido é rejeitado', async () => {
    const thumbs = { fileForKey: () => undefined };
    const access = new MediaAccess();
    const unknown = await handleMediaRequest(
      new Request(`claro-media://thumb/${'a'.repeat(64)}`),
      access,
      thumbs,
    );
    expect(unknown.status).toBe(404);
    const malformed = await handleMediaRequest(
      new Request('claro-media://thumb/..%2F..%2Fsegredo'),
      access,
      thumbs,
    );
    expect(malformed.status).toBe(400);
  });

  it('IPC valida payload e exige mídia concedida', async () => {
    const calls: unknown[] = [];
    const handlers = createHandlers({
      showOpenMediaDialog: async () => media,
      showOpenProjectDialog: async () => null,
      showSaveProjectDialog: async () => null,
      isRegularFile: async () => true,
      fileSize: async () => 1,
      readTextFile: async () => '',
      atomicWriteFile: async () => undefined,
      probe: async () =>
        ok({ kind: 'video' as const, durationUs: 1, width: 1, height: 1, audio: false }),
      thumbnails: {
        request: async (input, timesUs, ticket) => {
          calls.push({ input, timesUs, ticket });
          return ok(
            timesUs.map((timeUs) => ({ timeUs, status: 'ok' as const, key: 'b'.repeat(64) })),
          );
        },
      },
    });
    const req = handlers[IPC_CHANNELS.requestThumbnails];
    expect(await req({ path: media, timesUs: [0], ticket: 1 })).toMatchObject({
      error: { code: 'MEDIA_NOT_GRANTED' },
    });
    await handlers[IPC_CHANNELS.openMedia]();
    for (const bad of [
      { path: media, timesUs: [], ticket: 1 },
      { path: media, timesUs: [-1], ticket: 1 },
      { path: media, timesUs: [1.5], ticket: 1 },
      { path: media, timesUs: Array(49).fill(0), ticket: 1 },
      { path: media, timesUs: [0], ticket: -1 },
      { path: 'relativo.mp4', timesUs: [0], ticket: 1 },
      { path: media, timesUs: [0], ticket: 1, extra: true },
    ]) {
      expect(await req(bad)).toMatchObject({ error: { code: 'IPC_BAD_ARGS' } });
    }
    expect(calls).toHaveLength(0);
    expect(await req({ path: media, timesUs: [0, 40_000], ticket: 3 })).toEqual(
      ok({
        items: [
          { timeUs: 0, status: 'ok', url: `claro-media://thumb/${'b'.repeat(64)}` },
          { timeUs: 40_000, status: 'ok', url: `claro-media://thumb/${'b'.repeat(64)}` },
        ],
      }),
    );
  });
});
