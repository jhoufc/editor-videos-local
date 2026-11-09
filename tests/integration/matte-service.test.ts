/**
 * Serviço de remoção de fundo com worker SIMULADO (CARTA 006, T12, T13): estados, falhas,
 * cancelamento e cache, sem modelo. A inferência real está em `matte-real.test.ts`.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { MatteCache, sha256File } from '../../src/main/matting/matte-cache';
import { MatteService } from '../../src/main/matting/matte-service';
import {
  MATTE_MODEL_FILE,
  MATTE_MODEL_SHA256,
  MATTE_MODEL_URL,
  type MatteStatus,
} from '../../src/shared/matte';
import { videoAsset } from '../helpers';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const CLIP = 'cccccccc-0000-4000-8000-000000000001';
const FULL_CAPS = { encoders: new Set(['libvpx-vp9']), decoders: new Set(['libvpx-vp9']) };

/** Worker falso: segue o mesmo contrato de stdin/stdout do real. */
const FAKE_WORKER = `
const { spawnSync } = require('node:child_process');
let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  text += d;
  if (text.includes('cancel')) { process.stdout.write('{"type":"canceled"}\\n'); process.exit(0); }
  const at = text.indexOf('\\n');
  if (at < 0 || globalThis.started) return;
  globalThis.started = true;
  const job = JSON.parse(text.slice(0, at));
  const mode = process.env.FAKE_MODE;
  const frames = Math.round((job.durationUs / 1e6) * job.fps);
  process.stdout.write('{"type":"progress","frames":1}\\n');
  if (mode === 'crash') process.exit(3);
  if (mode === 'memory') { process.stdout.write('{"type":"error","code":"MATTE_MEMORY"}\\n'); process.exit(1); }
  if (mode === 'hang') { require('node:fs').writeFileSync(job.output, 'parcial'); return; }
  const r = spawnSync(job.ffmpeg, ['-v','error','-y','-f','lavfi','-i',
    'color=c=red@0.5:s=' + job.width + 'x' + job.height + ':r=' + job.fps + ',format=yuva420p',
    '-frames:v', String(mode === 'short' ? 3 : frames),
    '-c:v','libvpx-vp9','-pix_fmt','yuva420p','-cpu-used','8','-deadline','realtime', job.output]);
  if (r.status !== 0) process.exit(4);
  process.stdout.write(JSON.stringify({ type: 'done', frames: mode === 'lie' ? frames - 1 : frames }) + '\\n');
  process.exit(0);
});
`;

let root: string;
let model: string;
let worker: string;
let input: string;
let realSha: string;

function project(file = input, outS = 1): Project {
  const asset = videoAsset({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    path: file,
    width: 64,
    height: 36,
    durationUs: 2 * S,
    fps: { num: 10, den: 1 },
  });
  let p = createProject({ initialTracks: 'default', name: 't' });
  const added = addAsset(p, asset);
  if (!added.ok) throw new Error(added.error.message);
  p = added.value;
  const inserted = insertClip(p, {
    trackId: p.tracks[0]!.id,
    assetId: asset.id,
    timelineStartUs: 0,
    clipId: CLIP,
  });
  if (!inserted.ok) throw new Error(inserted.error.message);
  return {
    ...inserted.value,
    clips: inserted.value.clips.map((c) => ({ ...c, sourceOutUs: outS * S })),
  };
}

async function service(
  mode: string,
  extra: Partial<ConstructorParameters<typeof MatteService>[0]> = {},
) {
  process.env.FAKE_MODE = mode;
  const statuses: MatteStatus[] = [];
  const cacheRoot = path.join(root, 'cache');
  const modelsDir = path.join(root, 'models');
  await mkdir(modelsDir, { recursive: true });
  await writeFile(path.join(modelsDir, MATTE_MODEL_FILE), model);
  const s = new MatteService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    workerRuntime: process.execPath,
    workerScript: worker,
    modelsDir,
    cache: new MatteCache(cacheRoot),
    isAuthorized: () => true,
    capabilities: async () => FULL_CAPS,
    onStatus: (status) => statuses.push(status),
    ...extra,
  });
  // O serviço só aceita o hash oficial; nestes testes o pesos são falsos.
  (s as unknown as { modelReady(): Promise<boolean> }).modelReady = async () => true;
  return { s, statuses, cacheRoot };
}

beforeAll(async () => {
  if (!available) return;
  root = await mkdtemp(path.join(tmpdir(), 'claro fundo ç-'));
  worker = path.join(root, 'fake-worker.cjs');
  await writeFile(worker, FAKE_WORKER);
  model = 'pesos falsos';
  input = path.join(root, 'vídeo com espaço.mp4');
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    'color=c=blue:s=64x36:r=10:d=2', '-pix_fmt', 'yuv420p', input], { shell: false }); // prettier-ignore
  if (r.status !== 0) throw new Error(r.stderr.toString());
  realSha = await sha256File(input);
}, 30_000);

beforeEach(async () => {
  if (root) await rm(path.join(root, 'cache'), { recursive: true, force: true });
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

const entries = (dir: string) => readdir(dir).catch(() => [] as string[]);

describe.runIf(available)('serviço de remoção de fundo', () => {
  it('conclui, publica no cache e devolve o efeito ligado', async () => {
    const { s, statuses, cacheRoot } = await service('ok');
    const r = await s.start({ project: project(), clipId: CLIP });
    expect(r).toMatchObject({ ok: true, value: { enabled: true, rangeEndUs: S } });
    const states = statuses.map((x) => x.state);
    expect(states[0]).toBe('validating');
    expect(states).toContain('processing');
    expect(states.at(-1)).toBe('completed');
    const percents = statuses.flatMap((x) => (x.percent === null ? [] : [x.percent]));
    expect(Math.max(...percents)).toBeLessThan(100);
    expect((await entries(cacheRoot)).filter((n) => n.startsWith('.tmp-'))).toEqual([]);
    expect(await sha256File(input)).toBe(realSha);
  }, 30_000);

  it('segunda execução reaproveita o cache sem iniciar o worker', async () => {
    const { s } = await service('ok');
    const first = await s.start({ project: project(), clipId: CLIP });
    const { s: again, statuses } = await service('crash');
    const second = await again.start({ project: project(), clipId: CLIP });
    expect(second).toEqual(first);
    expect(statuses.map((x) => x.state)).not.toContain('processing');
  }, 30_000);

  it('resolve confere integridade: arquivo alterado não é usado', async () => {
    const { s, cacheRoot } = await service('ok');
    const r = await s.start({ project: project(), clipId: CLIP });
    if (!r.ok) throw new Error('falhou');
    expect((await s.resolve(r.value.resultId, input)).ok).toBe(true);
    await writeFile(path.join(cacheRoot, r.value.resultId, 'cutout.webm'), 'adulterado');
    expect(await s.resolve(r.value.resultId, input)).toMatchObject({
      error: { code: 'MATTE_CACHE_INVALID' },
    });
  }, 30_000);

  it('mídia trocada no mesmo caminho invalida o resultado', async () => {
    const other = path.join(root, 'cópia.mp4');
    await writeFile(other, await readFile(input));
    const { s } = await service('ok');
    const r = await s.start({ project: project(other), clipId: CLIP });
    if (!r.ok) throw new Error('falhou');
    await writeFile(other, 'outro conteúdo');
    expect(await s.resolve(r.value.resultId, other)).toMatchObject({
      error: { code: 'MATTE_CACHE_INVALID' },
    });
  }, 30_000);

  it('cache ausente é informado', async () => {
    const { s } = await service('ok');
    expect(await s.resolve('a'.repeat(64), input)).toMatchObject({
      error: { code: 'MATTE_CACHE_MISSING' },
    });
  });

  it('rejeita clipe acima do limite antes de iniciar o worker', async () => {
    const { s, statuses } = await service('crash');
    const long = project();
    const p = {
      ...long,
      assets: long.assets.map((a) => ({ ...a, durationUs: 120 * S })),
      clips: long.clips.map((c) => ({ ...c, sourceOutUs: 61 * S })),
    };
    expect(await s.start({ project: p, clipId: CLIP })).toMatchObject({
      error: { code: 'MATTE_TOO_LONG' },
    });
    expect(statuses.map((x) => x.state)).not.toContain('processing');
  });

  it('rejeita mídia não autorizada, FFmpeg sem VP9 e pouco disco', async () => {
    const denied = await service('ok', { isAuthorized: () => false });
    expect(await denied.s.start({ project: project(), clipId: CLIP })).toMatchObject({
      error: { code: 'MATTE_NOT_AUTHORIZED' },
    });
    const noCodec = await service('ok', {
      capabilities: async () => ({ encoders: new Set(), decoders: new Set() }),
    });
    expect(await noCodec.s.start({ project: project(), clipId: CLIP })).toMatchObject({
      error: { code: 'MATTE_CODEC_MISSING' },
    });
    const noDisk = await service('ok', { freeBytes: async () => 10 });
    expect(await noDisk.s.start({ project: project(), clipId: CLIP })).toMatchObject({
      error: { code: 'MATTE_NO_SPACE' },
    });
  });

  it('modelo com hash errado não conta como instalado e não é copiado', async () => {
    const dir = path.join(root, 'models-vazio');
    const { s } = await service('ok', { modelsDir: dir });
    const fake = path.join(root, 'falso.onnx');
    await writeFile(fake, 'não é o modelo');
    expect(await s.installModel(fake)).toMatchObject({ error: { code: 'MATTE_MODEL_INVALID' } });
    expect(await entries(dir)).toEqual([]);
  });

  it('encontra o modelo em models/ do repositório, só com o hash oficial', async () => {
    const dir = path.join(root, 'repo-models');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, MATTE_MODEL_FILE), 'outro arquivo');
    const s = new MatteService({
      ffmpeg: FFMPEG,
      ffprobe: FFPROBE,
      workerRuntime: process.execPath,
      workerScript: worker,
      modelsDir: path.join(root, 'perfil-vazio'),
      repoModelsDir: dir,
      cache: new MatteCache(path.join(root, 'cache')),
      isAuthorized: () => true,
      capabilities: async () => FULL_CAPS,
    });
    expect((await s.environment()).modelInstalled).toBe(false);
    const official = process.env.CLARO_TEST_MATTE_MODEL;
    if (official) {
      await writeFile(path.join(dir, MATTE_MODEL_FILE), await readFile(official));
      expect((await s.environment()).modelInstalled).toBe(true);
    }
  });

  it('script de instalação usa o mesmo arquivo e o mesmo hash do app', async () => {
    const script = await readFile('scripts/setup-model.mjs', 'utf8');
    expect(script).toContain(MATTE_MODEL_SHA256);
    expect(script).toContain(MATTE_MODEL_URL);
    expect(script).toContain(MATTE_MODEL_FILE);
  });

  it.each([
    ['crash', 'MATTE_WORKER_CRASHED'],
    ['memory', 'MATTE_MEMORY'],
    ['short', 'MATTE_OUTPUT_INVALID'],
    ['lie', 'MATTE_OUTPUT_INVALID'],
  ])(
    'falha "%s" não publica nada e permite tentar de novo',
    async (mode, code) => {
      const { s, statuses, cacheRoot } = await service(mode);
      expect(await s.start({ project: project(), clipId: CLIP })).toMatchObject({
        error: { code },
      });
      expect(statuses.at(-1)?.state).toBe('failed');
      expect(await entries(cacheRoot)).toEqual([]);
      process.env.FAKE_MODE = 'ok';
      expect((await s.start({ project: project(), clipId: CLIP })).ok).toBe(true);
    },
    30_000,
  );

  it('cancelar interrompe, remove o parcial e preserva a mídia', async () => {
    const { s, statuses, cacheRoot } = await service('hang');
    const running = s.start({ project: project(), clipId: CLIP });
    await expect.poll(() => s.getStatus().framesDone, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(await s.start({ project: project(), clipId: CLIP })).toMatchObject({
      error: { code: 'MATTE_BUSY' },
    });
    expect(s.cancel()).toBe(true);
    expect(await running).toMatchObject({ error: { code: 'MATTE_CANCELED' } });
    expect(statuses.at(-1)?.state).toBe('canceled');
    expect(await entries(cacheRoot)).toEqual([]);
    expect(await sha256File(input)).toBe(realSha);
    expect(s.cancel()).toBe(false);
  }, 30_000);

  it('limite de disco remove o resultado usado há mais tempo', async () => {
    const cacheRoot = path.join(root, 'cache');
    const limited = new MatteCache(cacheRoot, 1);
    const open = await service('ok', { cache: limited });
    const first = await open.s.start({ project: project(), clipId: CLIP });
    if (!first.ok) throw new Error('falhou');
    const old = new Date(2020, 0, 1);
    await utimes(path.join(cacheRoot, first.value.resultId, 'cutout.webm'), old, old);
    const second = await open.s.start({ project: project(input, 2), clipId: CLIP });
    if (!second.ok) throw new Error('falhou');
    expect(await entries(cacheRoot)).toEqual([second.value.resultId]);
  }, 30_000);

  it('limpa sobras de execuções interrompidas', async () => {
    const cache = new MatteCache(path.join(root, 'cache'));
    const staging = await cache.createStaging();
    await writeFile(staging.video, 'parcial');
    await cache.cleanStaging();
    expect(await entries(path.join(root, 'cache'))).toEqual([]);
  });
});
