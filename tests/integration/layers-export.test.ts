/**
 * Composição em camadas no MP4 REAL (CARTA 005.4, T15). Pixels vêm de quadros decodificados
 * do arquivo exportado; som, do áudio decodificado. Cores sintéticas, tolerância à compressão.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import {
  setClipSpeed,
  setClipTransform,
  setProjectFormat,
  setTrackHidden,
  setTrackMuted,
  trimClipStart,
} from '../../src/domain/edit';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { addTrack } from '../../src/domain/tracks';
import { transformedBox, type ClipTransform } from '../../src/domain/transform';
import { ExportService } from '../../src/main/export/export-service';
import { checkFileAccess } from '../../src/main/files';
import { mediaAssetFromProbe } from '../../src/shared/media';
import {
  boundsOf,
  regionColor,
  toneAmplitude,
  window as audioWindow,
  type ColorTest,
} from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const CANVAS = { width: 1920, height: 1080 };
const TOLERANCE = 4;

const isBlue: ColorTest = (r, g, b) => b > 130 && r < 90 && g < 90;
const isGreen: ColorTest = (r, g, b) => g > 90 && r < 90 && b < 90;

let dir: string;
const media: Record<string, string> = {};

function gen(name: string, args: string[]) {
  const file = path.join(dir, name);
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args, file], { shell: false });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  media[name] = file;
}
const av = (color: string, hz: number, size = '640x360') => [
  '-f',
  'lavfi',
  '-i',
  `color=c=${color}:s=${size}:r=30:d=3`,
  '-f',
  'lavfi',
  '-i',
  `aevalsrc=0.2*sin(2*PI*${hz}*t):s=48000:d=3`,
  '-shortest',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
];

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro camadas ç-'));
  gen('red.mp4', av('red', 330));
  gen('blue.mp4', av('blue', 550));
  gen('green.mp4', av('green', 880));
  gen('blue43.mp4', av('blue', 550, '480x360'));
  // Muda de cor a cada segundo: prova que a camada inferior acompanha o tempo.
  gen('steps.mp4', [
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=640x360:r=30:d=1',
    '-f',
    'lavfi',
    '-i',
    'color=c=green:s=640x360:r=30:d=1',
    '-f',
    'lavfi',
    '-i',
    'color=c=white:s=640x360:r=30:d=1',
    '-filter_complex',
    '[0][1][2]concat=n=3:v=1:a=0',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
  ]);
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const idOf = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;

class Scene {
  p: Project = createProject({ initialTracks: 'default', name: 'camadas' });
  async put(name: string, track: string, t?: Partial<ClipTransform>, startS = 0) {
    const probed = unwrap(await runFfprobe(media[name]!, { executable: FFPROBE }));
    const assetId = crypto.randomUUID();
    const clipId = crypto.randomUUID();
    this.p = unwrap(addAsset(this.p, mediaAssetFromProbe(assetId, media[name]!, probed)));
    this.p = unwrap(
      insertClip(this.p, {
        trackId: idOf(this.p, track),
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

/** Cor média de um retângulo do quadro, no formato do `crop` do FFmpeg. */
const at = (file: string, t: number, x: number, y: number, size = 40) =>
  regionColor(file, t, `${size}:${size}:${x}:${y}`);
const expectRed = (c: { r: number; g: number; b: number }) => {
  expect(c.r).toBeGreaterThan(150);
  expect(Math.max(c.g, c.b)).toBeLessThan(70);
};
const expectBlue = (c: { r: number; g: number; b: number }) => {
  expect(c.b).toBeGreaterThan(150);
  expect(Math.max(c.r, c.g)).toBeLessThan(70);
};
function expectBox(actual: ReturnType<typeof boundsOf>, t: ClipTransform, aspect = 16 / 9) {
  const expected = transformedBox(aspect, t, CANVAS);
  expect(actual).not.toBeNull();
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual![key] - expected[key])).toBeLessThanOrEqual(TOLERANCE);
  }
}

describe.runIf(available)('vídeo sobre vídeo (T15)', () => {
  it('A: azul a 40% sobre vermelho, sem preto ao redor', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    const t = { scale: 0.4, x: 0, y: 0 };
    await s.put('blue.mp4', 'Vídeo 2', t);
    const file = await exportProject(s.p);

    expectBlue(at(file, 1, 940, 520));
    for (const [x, y] of [
      [20, 20],
      [1860, 20],
      [20, 1020],
      [1860, 1020],
      [400, 540],
      [1500, 540],
      [940, 150],
      [940, 900],
    ] as const) {
      expectRed(at(file, 1, x, y));
    }
    expectBox(boundsOf(file, 1, isBlue), t);
    // Nada escuro na borda do azul: lá só pode haver azul ou vermelho.
    const justOutside = at(file, 1, 540, 524, 6);
    expect(Math.max(justOutside.r, justOutside.b)).toBeGreaterThan(120);
  }, 60_000);

  it('B: deslocado, na posição geométrica exata e cortado na borda', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    const t = { scale: 0.3, x: -500, y: 280 };
    await s.put('blue.mp4', 'Vídeo 2', t);
    const file = await exportProject(s.p);
    expectBox(boundsOf(file, 1, isBlue), t);
    expectRed(at(file, 1, 1600, 200));

    const cut = new Scene();
    await cut.put('red.mp4', 'Vídeo 1');
    await cut.put('blue.mp4', 'Vídeo 2', { scale: 0.5, x: 900, y: 0 });
    const cutFile = await exportProject(cut.p);
    expectBlue(at(cutFile, 1, 1850, 520));
    expectRed(at(cutFile, 1, 900, 520));
  }, 60_000);

  it('C: três camadas com escalas e posições diferentes, na ordem das faixas', async () => {
    const s = new Scene();
    s.p = unwrap(addTrack(s.p, 'video')).project;
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('green.mp4', 'Vídeo 2', { scale: 0.6, x: -300, y: 0 });
    await s.put('blue.mp4', 'Vídeo 3', { scale: 0.3, x: -300, y: 0 });
    const file = await exportProject(s.p);
    expectRed(at(file, 1, 1700, 520)); // só a inferior
    const middle = at(file, 1, 240, 520); // verde, fora do azul
    expect(middle.g).toBeGreaterThan(90);
    expect(Math.max(middle.r, middle.b)).toBeLessThan(70);
    expectBlue(at(file, 1, 640, 520)); // azul por cima do verde
    expectBox(boundsOf(file, 1, isBlue), { scale: 0.3, x: -300, y: 0 });
  }, 60_000);

  it('barras do encaixe também são transparentes: 4:3 sobre 16:9', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('blue43.mp4', 'Vídeo 2');
    const file = await exportProject(s.p);
    expectBlue(at(file, 1, 940, 520));
    expectRed(at(file, 1, 60, 520));
    expectRed(at(file, 1, 1820, 520));
  }, 60_000);

  it('sem camada num pixel, o fundo do canvas continua preto', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1', { scale: 0.5 });
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.25 });
    const file = await exportProject(s.p);
    const corner = at(file, 1, 40, 40);
    expect(Math.max(corner.r, corner.g, corner.b)).toBeLessThan(40);
    expectRed(at(file, 1, 600, 540));
    expectBlue(at(file, 1, 940, 520));
  }, 60_000);

  it('D: ocultar a superior mostra a inferior inteira, mantendo o áudio dela', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.4 });
    const file = await exportProject(unwrap(setTrackHidden(s.p, idOf(s.p, 'Vídeo 2'), true)));
    expectRed(at(file, 1, 940, 520));
    expect(toneAmplitude(audioWindow(file, 0.5, 1.5), 550)).toBeGreaterThan(0.05);
  }, 60_000);

  it('E: dois tons simultâneos, sem perder nem duplicar fontes', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.4 });
    const file = await exportProject(s.p);
    const both = audioWindow(file, 0.5, 2);
    const low = toneAmplitude(both, 330);
    const high = toneAmplitude(both, 550);
    // Ganho igual ao de uma única fonte: duplicar dobraria a amplitude.
    expect(low).toBeGreaterThan(0.12);
    expect(low).toBeLessThan(0.26);
    expect(high).toBeGreaterThan(0.12);
    expect(high).toBeLessThan(0.26);

    const muted = await exportProject(unwrap(setTrackMuted(s.p, idOf(s.p, 'Vídeo 2'), true)));
    expect(toneAmplitude(audioWindow(muted, 0.5, 2), 550)).toBeLessThan(0.01);
    expectBlue(at(muted, 1, 940, 520));
  }, 60_000);

  it('aparo e velocidade próprios: a inferior acompanha o tempo sob a superior', async () => {
    const s = new Scene();
    const lower = await s.put('steps.mp4', 'Vídeo 1');
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.3 });
    // Original: vermelho 0–1 s, verde 1–2 s, branco 2–3 s. A 2x: troca a cada 0,5 s.
    const fast = unwrap(setClipSpeed(s.p, lower, 2));
    const file = await exportProject(fast);
    expectRed(at(file, 0.25, 40, 40));
    const green = at(file, 0.75, 40, 40);
    expect(green.g).toBeGreaterThan(90);
    expect(Math.min(at(file, 1.25, 40, 40).r, at(file, 1.25, 40, 40).g)).toBeGreaterThan(180);
    expectBlue(at(file, 1.25, 940, 520));

    const trimmed = unwrap(trimClipStart(s.p, lower, S));
    const trimmedFile = await exportProject(trimmed);
    // Aparo do primeiro segundo: a inferior começa no verde, a partir do instante 1 s.
    expect(at(trimmedFile, 1.5, 40, 40).g).toBeGreaterThan(90);
    expect(boundsOf(trimmedFile, 1.5, isGreen)).not.toBeNull();
  }, 60_000);

  it('camada parcial no tempo: composição só no trecho em que as duas existem', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.4 }, 1);
    const file = await exportProject(s.p);
    expectRed(at(file, 0.5, 940, 520));
    expectBlue(at(file, 1.5, 940, 520));
    expectRed(at(file, 1.5, 40, 40));
  }, 60_000);

  it('formato vertical com camadas e salvar/reabrir', async () => {
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1', { scale: 3.5 });
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.5, y: 300 });
    const canvas = { width: 1080, height: 1920 };
    const vertical = unwrap(setProjectFormat(s.p, canvas));
    const reopened = unwrap(parseProject(serializeProject(vertical)));
    const file = await exportProject(reopened);
    const box = boundsOf(file, 1, isBlue, canvas);
    const expected = transformedBox(16 / 9, { scale: 0.5, x: 0, y: 300 }, canvas);
    expect(Math.abs(box!.y - expected.y)).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(box!.height - expected.height)).toBeLessThanOrEqual(TOLERANCE);
    expectRed(at(file, 1, 500, 100));
  }, 60_000);

  it('a mídia original não muda', async () => {
    const hash = async (f: string) =>
      createHash('sha256')
        .update(await readFile(f))
        .digest('hex');
    const before = [await hash(media['red.mp4']!), await hash(media['blue.mp4']!)];
    const s = new Scene();
    await s.put('red.mp4', 'Vídeo 1');
    await s.put('blue.mp4', 'Vídeo 2', { scale: 0.4 });
    await exportProject(s.p);
    expect([await hash(media['red.mp4']!), await hash(media['blue.mp4']!)]).toEqual(before);
  }, 60_000);
});
