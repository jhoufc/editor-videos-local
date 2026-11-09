/**
 * Inferência REAL com o RVM e exportação com alfa (CARTA 006, T21, T22, T24). Só roda com
 * pesos e vídeo locais, que não ficam no repositório:
 *   CLARO_TEST_MATTE_MODEL=<rvm_mobilenetv3_fp32.onnx>  CLARO_TEST_MATTE_VIDEO=<vídeo com pessoa>
 * Opcional: CLARO_TEST_MATTE_REPORT=<arquivo .json> grava as medições.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { setClipSpeed, setClipTransform } from '../../src/domain/edit';
import { setClipMatte, setMatteEnabled } from '../../src/domain/background-removal';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { setProjectFormat } from '../../src/domain/edit';
import { ExportService } from '../../src/main/export/export-service';
import { readCapabilities } from '../../src/main/export/ffmpeg-tools';
import { checkFileAccess } from '../../src/main/files';
import { MatteCache, sha256File } from '../../src/main/matting/matte-cache';
import { MatteService } from '../../src/main/matting/matte-service';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { peakOf, regionColor } from '../media-analysis';

const MODEL = process.env.CLARO_TEST_MATTE_MODEL;
const VIDEO = process.env.CLARO_TEST_MATTE_VIDEO;
const REPORT = process.env.CLARO_TEST_MATTE_REPORT;
const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const S = 1_000_000;
const CLIP = 'cccccccc-0000-4000-8000-000000000001';
const WORKER = path.resolve('dist/test/matte-worker.cjs');

let dir: string;
let service: MatteService;
let originalHash: string;
let background: string;
const report: Record<string, unknown> = {};

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const idOf = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;

async function scene(inS: number, outS: number) {
  const canvas = { width: 1080, height: 1920 };
  let p = unwrap(
    setProjectFormat(createProject({ initialTracks: 'default', name: 'real' }), canvas),
  );
  const probed = unwrap(await runFfprobe(VIDEO!, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  p = unwrap(addAsset(p, mediaAssetFromProbe(assetId, VIDEO!, probed)));
  p = unwrap(
    insertClip(p, {
      trackId: idOf(p, 'Vídeo 2'),
      assetId,
      timelineStartUs: 0,
      clipId: CLIP,
    }),
  );
  return {
    ...p,
    clips: p.clips.map((c) => ({ ...c, sourceInUs: inS * S, sourceOutUs: outS * S })),
  };
}

async function withBackground(p: Project) {
  const probed = unwrap(await runFfprobe(background, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  const next = unwrap(addAsset(p, mediaAssetFromProbe(assetId, background, probed)));
  return unwrap(
    insertClip(next, {
      trackId: idOf(next, 'Vídeo 1'),
      assetId,
      timelineStartUs: 0,
    }),
  );
}

let counter = 0;
async function exportProject(project: Project) {
  const destination = path.join(dir, `saída ${++counter}.mp4`);
  const exporter = new ExportService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    probeSource: (f) => runFfprobe(f, { executable: FFPROBE }),
    checkAccess: checkFileAccess,
    onStatus: () => undefined,
    resolveMatte: (id, asset) => service.resolve(id, asset),
  });
  unwrap(await exporter.start({ project, destination, replaceExisting: false }));
  return destination;
}

const isGreen = (c: { r: number; g: number; b: number }) => c.g > 150 && c.r < 90 && c.b < 110;

/** Alfa decodificado do resultado, quadro a quadro. */
function alphaFrames(resultFile: string, width: number, height: number) {
  const r = spawnSync(
    FFMPEG,
    ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', resultFile, '-vf', 'alphaextract,format=gray',
      '-f', 'rawvideo', 'pipe:1'],
    { shell: false, maxBuffer: 4 * 1024 ** 3 },
  ); // prettier-ignore
  const size = width * height;
  const count = Math.floor(r.stdout.length / size);
  return Array.from({ length: count }, (_, i) => r.stdout.subarray(i * size, (i + 1) * size));
}

beforeAll(async () => {
  if (!MODEL || !VIDEO) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro ia real ç-'));
  await build({
    entryPoints: ['src/main/matting/matte-worker.ts'],
    outfile: WORKER,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['onnxruntime-node'],
    logLevel: 'silent',
  });
  background = path.join(dir, 'fundo verde.mp4');
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00D020:s=1080x1920:r=30:d=70',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', background], { shell: false }); // prettier-ignore
  originalHash = await sha256File(VIDEO);
  service = new MatteService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    workerRuntime: process.execPath,
    workerScript: WORKER,
    modelsDir: path.join(dir, 'modelos'),
    cache: new MatteCache(path.join(dir, 'cache')),
    isAuthorized: () => true,
    capabilities: async () => {
      const caps = await readCapabilities(FFMPEG);
      return caps.ok ? caps.value : null;
    },
  });
  unwrap(await service.installModel(MODEL));
}, 120_000);

afterAll(async () => {
  if (REPORT) await writeFile(REPORT, JSON.stringify(report, null, 2));
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe.runIf(MODEL && VIDEO)('remoção de fundo real', () => {
  let project: Project;
  let cutout: string;

  it('processa só o trecho, com alfa contínuo e sem perder o sujeito', async () => {
    const before = await scene(8, 14);
    const t = performance.now();
    const matte = unwrap(await service.start({ project: before, clipId: CLIP }));
    report.seconds6 = Math.round((performance.now() - t) / 100) / 10;
    project = unwrap(setClipMatte(before, CLIP, matte));
    cutout = unwrap(await service.resolve(matte.resultId, VIDEO!));

    const frames = alphaFrames(cutout, 576, 1024);
    expect(Math.abs(frames.length - 180)).toBeLessThanOrEqual(1);
    const stats = frames.map((f) => {
      let opaque = 0;
      let soft = 0;
      for (const v of f) {
        if (v > 245) opaque += 1;
        else if (v > 10) soft += 1;
      }
      return { opaque: opaque / f.length, soft: soft / f.length };
    });
    const opaque = stats.map((s) => s.opaque);
    report.opaqueMin = Math.min(...opaque);
    report.softMean = stats.reduce((a, s) => a + s.soft, 0) / stats.length;
    // Sujeito presente em todos os quadros, com variação pequena.
    expect(Math.min(...opaque)).toBeGreaterThan(0.3);
    expect(Math.max(...opaque) - Math.min(...opaque)).toBeLessThan(0.15);
    // Alfa graduado: não é máscara binária.
    expect(report.softMean as number).toBeGreaterThan(0.01);
    // Canto superior esquerdo é cenário; centro inferior é a pessoa.
    const first = frames[60]!;
    expect(first[0]).toBeLessThan(20);
    expect(first[576 * 800 + 288]).toBeGreaterThan(240);
    let flicker = 0;
    for (let i = 1; i < frames.length; i++) {
      let sum = 0;
      for (let k = 0; k < frames[i]!.length; k += 7) {
        sum += Math.abs(frames[i]![k]! - frames[i - 1]![k]!);
      }
      flicker = Math.max(flicker, sum / (frames[i]!.length / 7) / 255);
    }
    report.flickerMax = flicker;
    expect(flicker).toBeLessThan(0.03);
  }, 300_000);

  it('repetir reaproveita o cache, sem inferência', async () => {
    const t = performance.now();
    unwrap(await service.start({ project: await scene(8, 14), clipId: CLIP }));
    report.cacheHitMs = Math.round(performance.now() - t);
    expect(report.cacheHitMs as number).toBeLessThan(5000);
  }, 60_000);

  it('MP4: pessoa sobre o vídeo de baixo, sem preto no lugar do fundo', async () => {
    const p = await withBackground(project);
    const reopened = unwrap(parseProject(serializeProject(p)));
    const file = await exportProject(reopened);
    expect(isGreen(regionColor(file, 2, '60:60:30:30'))).toBe(true);
    const person = regionColor(file, 2, '100:100:490:1500');
    expect(isGreen(person)).toBe(false);
    expect(Math.max(person.r, person.g, person.b)).toBeGreaterThan(50);
    expect(peakOf(file)).toBeGreaterThan(0.01);
    report.frameSample = spawnSync(FFMPEG, ['-v', 'error', '-y', '-ss', '2', '-i', file, '-frames:v', '1',
      path.join(path.dirname(REPORT ?? dir), 'export-sample.png')], { shell: false }).status; // prettier-ignore
  }, 120_000);

  it('escala, posição e velocidade valem com o alfa; duração confere', async () => {
    let p = await withBackground(project);
    p = unwrap(setClipTransform(p, CLIP, { scale: 0.5, x: -250, y: 400 }));
    p = unwrap(setClipSpeed(p, CLIP, 2));
    const file = await exportProject(p);
    // Metade direita sem pessoa: só o fundo verde.
    expect(isGreen(regionColor(file, 1, '200:200:800:800'))).toBe(true);
    const probed = unwrap(await runFfprobe(file, { executable: FFPROBE }));
    expect(probed.durationUs / S).toBeGreaterThan(60); // fundo verde dita a sequência
  }, 120_000);

  it('desligado, volta o cenário original; resultado perdido bloqueia', async () => {
    const off = unwrap(setMatteEnabled(project, CLIP, false));
    const file = await exportProject(off);
    expect(isGreen(regionColor(file, 2, '60:60:30:30'))).toBe(false);
    const missing = {
      ...project,
      clips: project.clips.map((c) => ({
        ...c,
        matte: c.matte && { ...c.matte, resultId: 'd'.repeat(64) },
      })),
    };
    await expect(exportProject(missing)).rejects.toThrow(/cache|Reprocesse/);
  }, 120_000);

  it('o vídeo original continua idêntico', async () => {
    expect(await sha256File(VIDEO!)).toBe(originalHash);
    expect((await readFile(VIDEO!)).length).toBeGreaterThan(0);
  });
});
