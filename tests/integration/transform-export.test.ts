/**
 * Fidelidade das transformações (CARTA 005.2, T15): cada cenário mede o enquadramento
 * em quadros REALMENTE decodificados do MP4 exportado, comparando com `transformedBox`,
 * a mesma definição geométrica usada pelo monitor.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { setClipTransform, splitClip } from '../../src/domain/edit';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { transformedBox, visibleBox, type ClipTransform } from '../../src/domain/transform';
import { checkFileAccess } from '../../src/main/files';
import { ExportService } from '../../src/main/export/export-service';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { boundsOf, peakOf, regionColor, type ColorTest } from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const CANVAS = { width: 1920, height: 1080 };
/** Compressão com perdas e arredondamento de filtros: ±4 px lógicos. */
const TOLERANCE = 4;

const isRed: ColorTest = (r, g, b) => r > 130 && g < 90 && b < 90;
const isWhite: ColorTest = (r, g, b) => r > 170 && g > 170 && b > 170;
const isLit: ColorTest = (r, g, b) => r > 60 || g > 60 || b > 60;

let dir: string;
const media: Record<string, string> = {};

function gen(name: string, args: string[]) {
  const file = path.join(dir, name);
  const r = spawnSync(
    FFMPEG,
    ['-v', 'error', '-y', ...args, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file],
    { shell: false },
  );
  if (r.status !== 0) throw new Error(r.stderr.toString());
  media[name] = file;
}
const lavfi = (spec: string) => ['-f', 'lavfi', '-i', spec];

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro transformação ç-'));
  gen('red169.mp4', lavfi('color=c=red:s=640x360:r=30:d=2'));
  gen('red43.mp4', lavfi('color=c=red:s=640x480:r=30:d=2'));
  gen('green.mp4', lavfi('color=c=green:s=640x360:r=30:d=2'));
  // Quadrado branco central (1/4 da largura e da altura) para medir a ampliação.
  gen(
    'patch.mp4',
    lavfi('color=c=black:s=640x360:r=30:d=2,drawbox=x=240:y=135:w=160:h=90:color=white:t=fill'),
  );
  gen('tone.mp4', [
    ...lavfi('color=c=red:s=640x360:r=30:d=2'),
    ...lavfi('aevalsrc=0.25*sin(2*PI*440*t):s=48000:d=2'),
    '-shortest',
    '-c:a',
    'aac',
  ]);
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

class Scene {
  p: Project = createProject({ initialTracks: 'default', name: 'transformações' });
  async put(
    name: string,
    track: 'Vídeo 1' | 'Vídeo 2',
    startS: number,
    t?: Partial<ClipTransform>,
  ) {
    const probed = unwrap(await runFfprobe(media[name]!, { executable: FFPROBE }));
    const assetId = crypto.randomUUID();
    const clipId = crypto.randomUUID();
    this.p = unwrap(addAsset(this.p, mediaAssetFromProbe(assetId, media[name]!, probed)));
    this.p = unwrap(
      insertClip(this.p, {
        trackId: this.p.tracks.find((x) => x.name === track)!.id,
        assetId,
        timelineStartUs: startS * S,
        clipId,
      }),
    );
    if (t) this.p = unwrap(setClipTransform(this.p, clipId, t));
    return clipId;
  }
}

let counter = 0;
async function exportProject(project: Project) {
  const destination = path.join(dir, `saída ${++counter}.mp4`);
  const service = new ExportService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    probeSource: (f) => runFfprobe(f, { executable: FFPROBE }),
    checkAccess: checkFileAccess,
    onStatus: () => undefined,
  });
  unwrap(await service.start({ project, destination, replaceExisting: false }));
  return destination;
}

function expectBox(
  actual: { x: number; y: number; width: number; height: number } | null,
  expected: { x: number; y: number; width: number; height: number } | null,
) {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  expect(Math.abs(actual!.x - expected!.x)).toBeLessThanOrEqual(TOLERANCE);
  expect(Math.abs(actual!.y - expected!.y)).toBeLessThanOrEqual(TOLERANCE);
  expect(Math.abs(actual!.width - expected!.width)).toBeLessThanOrEqual(TOLERANCE);
  expect(Math.abs(actual!.height - expected!.height)).toBeLessThanOrEqual(TOLERANCE);
}

const expected = (aspect: number, t: ClipTransform) =>
  visibleBox(transformedBox(aspect, t, CANVAS), CANVAS);

describe.skipIf(!available)('exportação com transformações (T15)', () => {
  it('A: redução a 50% centralizada ocupa as dimensões esperadas', async () => {
    const s = new Scene();
    await s.put('red169.mp4', 'Vídeo 1', 0, { scale: 0.5 });
    const file = await exportProject(s.p);
    expectBox(boundsOf(file, 1, isRed), { x: 480, y: 270, width: 960, height: 540 });
    const corner = regionColor(file, 1, '100:100:50:50');
    expect(Math.max(corner.r, corner.g, corner.b)).toBeLessThan(40);
  }, 60_000);

  it('A2: redução preserva proporção 4:3', async () => {
    const s = new Scene();
    await s.put('red43.mp4', 'Vídeo 1', 0, { scale: 0.5 });
    const box = boundsOf(await exportProject(s.p), 1, isRed);
    expectBox(box, expected(4 / 3, { scale: 0.5, x: 0, y: 0 }));
    expect(box!.width / box!.height).toBeCloseTo(4 / 3, 1);
  }, 60_000);

  it('B: ampliação a 200% mantém proporção e corta nas bordas do canvas', async () => {
    const s = new Scene();
    await s.put('patch.mp4', 'Vídeo 1', 0, { scale: 2 });
    const file = await exportProject(s.p);
    // Quadrado de 1/4 do canvas em escala 1 (480×270) → 960×540 a 200%.
    const box = boundsOf(file, 1, isWhite);
    expectBox(box, { x: 480, y: 270, width: 960, height: 540 });
    expect(box!.width / box!.height).toBeCloseTo(16 / 9, 1);
  }, 60_000);

  it('B2: ampliação a 400% funciona e continua 1920×1080', async () => {
    const s = new Scene();
    await s.put('patch.mp4', 'Vídeo 1', 0, { scale: 4 });
    const file = await exportProject(s.p);
    // 1920×1080: o quadrado ocupa exatamente o canvas inteiro.
    expectBox(boundsOf(file, 1, isWhite), { x: 0, y: 0, width: 1920, height: 1080 });
  }, 60_000);

  it('C: deslocamentos horizontal e vertical, inclusive para fora do canvas', async () => {
    const cases: ClipTransform[] = [
      { scale: 0.5, x: 300, y: 0 },
      { scale: 0.5, x: 0, y: -200 },
      { scale: 0.5, x: -700, y: 121 },
    ];
    for (const t of cases) {
      const s = new Scene();
      await s.put('red169.mp4', 'Vídeo 1', 0, t);
      expectBox(boundsOf(await exportProject(s.p), 1, isRed), expected(16 / 9, t));
    }
  }, 120_000);

  it('C2: imagem totalmente fora do canvas exporta preto, sem erro', async () => {
    const s = new Scene();
    await s.put('red169.mp4', 'Vídeo 1', 0, { scale: 0.1, x: 3000 });
    expect(boundsOf(await exportProject(s.p), 1, isLit)).toBeNull();
  }, 60_000);

  it('D: transformação sobrevive a salvar, reabrir e exportar', async () => {
    const s = new Scene();
    const t = { scale: 0.75, x: -160, y: 90 };
    await s.put('red169.mp4', 'Vídeo 1', 0, t);
    const reopened = unwrap(parseProject(serializeProject(s.p)));
    expectBox(boundsOf(await exportProject(reopened), 1, isRed), expected(16 / 9, t));
  }, 60_000);

  it('E: camada superior reduzida revela a inferior (D-078, substitui D-064)', async () => {
    const s = new Scene();
    await s.put('green.mp4', 'Vídeo 1', 0);
    await s.put('red169.mp4', 'Vídeo 2', 0, { scale: 0.5 });
    const file = await exportProject(s.p);
    expectBox(boundsOf(file, 1, isRed), { x: 480, y: 270, width: 960, height: 540 });
    const around = regionColor(file, 1, '200:200:100:100');
    expect(around.g).toBeGreaterThan(90);
    expect(Math.max(around.r, around.b)).toBeLessThan(70);
  }, 60_000);

  it('dividir: cada segmento usa sua transformação no ponto certo', async () => {
    const s = new Scene();
    const a = await s.put('red169.mp4', 'Vídeo 1', 0, { scale: 0.5 });
    const b = crypto.randomUUID();
    s.p = unwrap(splitClip(s.p, a, S, () => b));
    s.p = unwrap(setClipTransform(s.p, b, { x: 400 }));
    const file = await exportProject(s.p);
    expectBox(boundsOf(file, 0.5, isRed), expected(16 / 9, { scale: 0.5, x: 0, y: 0 }));
    expectBox(boundsOf(file, 1.5, isRed), expected(16 / 9, { scale: 0.5, x: 400, y: 0 }));
  }, 60_000);

  it('preserva áudio e duração do clipe transformado; não altera a mídia', async () => {
    const before = await readFile(media['tone.mp4']!);
    const s = new Scene();
    await s.put('tone.mp4', 'Vídeo 1', 0, { scale: 0.5, x: 100, y: 100 });
    const file = await exportProject(s.p);
    expect(peakOf(file)).toBeGreaterThan(0.2);
    expect((await readFile(media['tone.mp4']!)).equals(before)).toBe(true);
  }, 60_000);
});
