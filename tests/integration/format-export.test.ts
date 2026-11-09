/**
 * Formatos, visibilidade e mute no MP4 REAL (CARTA 005.3, T25). Dimensões vêm da sonda do
 * arquivo; enquadramento, de quadros decodificados; som, do áudio decodificado.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import {
  setClipTransform,
  setProjectFormat,
  setTrackHidden,
  setTrackMuted,
} from '../../src/domain/edit';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { addTrack, removeEmptyTracks } from '../../src/domain/tracks';
import { transformedBox, visibleBox, type ClipTransform } from '../../src/domain/transform';
import { ExportService } from '../../src/main/export/export-service';
import { checkFileAccess } from '../../src/main/files';
import { mediaAssetFromProbe } from '../../src/shared/media';
import {
  boundsOf,
  decodeAudio,
  frameColorAt,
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
const TOLERANCE = 4;
const isRed: ColorTest = (r, g, b) => r > 130 && g < 90 && b < 90;

let dir: string;
const media: Record<string, string> = {};

function gen(name: string, args: string[]) {
  const file = path.join(dir, name);
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args, file], { shell: false });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  media[name] = file;
}
const av = (color: string, hz: number) => [
  '-f',
  'lavfi',
  '-i',
  `color=c=${color}:s=640x360:r=30:d=2`,
  '-f',
  'lavfi',
  '-i',
  `aevalsrc=0.25*sin(2*PI*${hz}*t):s=48000:d=2`,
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
  dir = await mkdtemp(path.join(tmpdir(), 'claro formatos ç-'));
  gen('red.mp4', av('red', 440));
  gen('blue.mp4', av('blue', 1000));
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const idOf = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;

async function put(p: Project, name: string, track: string, startS = 0) {
  const probed = unwrap(await runFfprobe(media[name]!, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  const clipId = crypto.randomUUID();
  const withAsset = unwrap(addAsset(p, mediaAssetFromProbe(assetId, media[name]!, probed)));
  const next = unwrap(
    insertClip(withAsset, {
      trackId: idOf(withAsset, track),
      assetId,
      timelineStartUs: startS * S,
      clipId,
    }),
  );
  return { project: next, clipId };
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

async function sizeOf(file: string) {
  const probed = unwrap(await runFfprobe(file, { executable: FFPROBE }));
  return { width: probed.width, height: probed.height };
}

function expectFramed(
  file: string,
  canvas: { width: number; height: number },
  transform: ClipTransform = { scale: 1, x: 0, y: 0 },
) {
  const measured = boundsOf(file, 1, isRed, canvas);
  const expected = visibleBox(transformedBox(16 / 9, transform, canvas), canvas);
  expect(measured).not.toBeNull();
  expect(expected).not.toBeNull();
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(measured![key] - expected![key])).toBeLessThanOrEqual(TOLERANCE);
  }
}

const sha256 = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

describe.runIf(available)('formatos no MP4 real (T15, T25-D)', () => {
  const baseProject = () => createProject({ initialTracks: 'default', name: 'formatos' });

  it.each([
    ['16:9', 1920, 1080],
    ['9:16', 1080, 1920],
    ['1:1', 1080, 1080],
    ['4:3', 1440, 1080],
    ['personalizado 3:2', 1620, 1080],
    ['personalizado menor', 640, 480],
  ])(
    '%s: resolução exata e imagem sem deformação',
    async (_label, width, height) => {
      const { project } = await put(baseProject(), 'red.mp4', 'Vídeo 1');
      const formatted =
        width === 1920 && height === 1080
          ? project
          : unwrap(setProjectFormat(project, { width, height }));
      const file = await exportProject(formatted);
      expect(await sizeOf(file)).toEqual({ width, height });
      // Encaixe 16:9 preservado: comparar com a geometria comum à prévia detecta deformação.
      expectFramed(file, { width, height });
    },
    60_000,
  );

  it('escala e posição mantêm os valores ao mudar o formato', async () => {
    const { project, clipId } = await put(baseProject(), 'red.mp4', 'Vídeo 1');
    const t = { scale: 0.5, x: 120, y: -200 };
    const moved = unwrap(setClipTransform(project, clipId, t));
    const canvas = { width: 1080, height: 1920 };
    const vertical = unwrap(setProjectFormat(moved, canvas));
    expect(vertical.clips[0]!.transform).toEqual(t);
    expectFramed(await exportProject(vertical), canvas, t);
  }, 60_000);

  it('imagem transformada cortada no canvas vertical', async () => {
    const { project, clipId } = await put(baseProject(), 'red.mp4', 'Vídeo 1');
    const canvas = { width: 1080, height: 1920 };
    const t = { scale: 3, x: 0, y: 0 };
    const zoomed = unwrap(setProjectFormat(unwrap(setClipTransform(project, clipId, t)), canvas));
    expectFramed(await exportProject(zoomed), canvas, t);
  }, 60_000);

  it('FPS do formato chega ao arquivo', async () => {
    const { project } = await put(baseProject(), 'red.mp4', 'Vídeo 1');
    const fps = { num: 25, den: 1 };
    const next = unwrap(setProjectFormat(project, { width: 1080, height: 1080, fps }));
    const probed = unwrap(await runFfprobe(await exportProject(next), { executable: FFPROBE }));
    expect(probed.fps).toEqual(fps);
  }, 60_000);
});

describe.runIf(available)('visibilidade e mute no MP4 real (T25-B)', () => {
  const layered = async () => {
    const first = await put(
      createProject({ initialTracks: 'default', name: 'camadas' }),
      'red.mp4',
      'Vídeo 1',
    );
    return (await put(first.project, 'blue.mp4', 'Vídeo 2')).project;
  };
  const tones = (file: string) => {
    const samples = audioWindow(file, 0.5, 1.5);
    return { low: toneAmplitude(samples, 440), high: toneAmplitude(samples, 1000) };
  };

  it('faixa superior oculta: imagem da inferior e áudio das duas', async () => {
    const p = await layered();
    const shown = await exportProject(p);
    expect(frameColorAt(shown, 1)).toBe('blue');
    const hidden = await exportProject(unwrap(setTrackHidden(p, idOf(p, 'Vídeo 2'), true)));
    expect(frameColorAt(hidden, 1)).toBe('red');
    const { low, high } = tones(hidden);
    expect(low).toBeGreaterThan(0.05);
    expect(high).toBeGreaterThan(0.05);
  }, 60_000);

  it('mute tira só o som: a imagem da faixa continua', async () => {
    const p = await layered();
    const muted = await exportProject(unwrap(setTrackMuted(p, idOf(p, 'Vídeo 2'), true)));
    expect(frameColorAt(muted, 1)).toBe('blue');
    const { low, high } = tones(muted);
    expect(low).toBeGreaterThan(0.05);
    expect(high).toBeLessThan(0.01);
  }, 60_000);

  it('todas as faixas ocultas: preto com áudio e duração preservados', async () => {
    let p = await layered();
    p = unwrap(setTrackHidden(p, idOf(p, 'Vídeo 2'), true));
    p = unwrap(setTrackHidden(p, idOf(p, 'Vídeo 1'), true));
    const file = await exportProject(p);
    expect(boundsOf(file, 1, (r, g, b) => r > 60 || g > 60 || b > 60)).toBeNull();
    expect(decodeAudio(file).length / 48_000).toBeCloseTo(2, 1);
  }, 60_000);
});

describe.runIf(available)('fluxo completo (CA-0053-25, sem interface)', () => {
  it('9:16, várias faixas, ocultar, mutar, remover vazias, salvar, reabrir e exportar', async () => {
    const originals = [await sha256(media['red.mp4']!), await sha256(media['blue.mp4']!)];
    let p = createProject({ initialTracks: 'default', name: 'vertical' });
    p = unwrap(setProjectFormat(p, { width: 1080, height: 1920 }));
    p = unwrap(addTrack(p, 'video')).project;
    p = (await put(p, 'red.mp4', 'Vídeo 1')).project;
    p = (await put(p, 'blue.mp4', 'Vídeo 2')).project;
    p = unwrap(setTrackMuted(p, idOf(p, 'Vídeo 1'), true));
    p = unwrap(setTrackHidden(p, idOf(p, 'Vídeo 2'), true));

    const { project, removed } = unwrap(removeEmptyTracks(p));
    expect(removed).toBe(3); // Vídeo 3, Áudio 1 e Áudio 2
    expect(project.tracks.map((t) => t.name).sort()).toEqual(['Vídeo 1', 'Vídeo 2']);

    const reopened = unwrap(parseProject(serializeProject(project)));
    expect(reopened).toMatchObject({ width: 1080, height: 1920 });
    const file = await exportProject(reopened);

    expect(await sizeOf(file)).toEqual({ width: 1080, height: 1920 });
    expectFramed(file, { width: 1080, height: 1920 });
    const samples = audioWindow(file, 0.5, 1.5);
    expect(toneAmplitude(samples, 440)).toBeLessThan(0.01); // Vídeo 1 mudo
    expect(toneAmplitude(samples, 1000)).toBeGreaterThan(0.05); // Vídeo 2 oculto, com som
    expect([await sha256(media['red.mp4']!), await sha256(media['blue.mp4']!)]).toEqual(originals);
  }, 60_000);
});
