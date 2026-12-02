/** Efeitos de texto no MP4 REAL (D-098): só contorno, caixa e sombra, por pixels decodificados. */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { templateStyle, type CaptionStyle } from '../../src/domain/speech';
import { ExportService } from '../../src/main/export/export-service';
import { checkFileAccess } from '../../src/main/files';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { boundsOf, regionColor, type ColorTest } from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  process.platform === 'win32' &&
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const isWhite: ColorTest = (r, g, b) => r > 200 && g > 200 && b > 200;
const isRed: ColorTest = (r, g, b) => r > 170 && g < 90 && b < 90;
const isYellow: ColorTest = (r, g, b) => r > 180 && g > 180 && b < 90;
const isDark: ColorTest = (r, g, b) => r < 60 && g < 70 && b < 60;

let dir: string;
const media: Record<string, string> = {};

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro efeitos ç-'));
  for (const color of ['black', 'green']) {
    media[color] = path.join(dir, `${color}.mp4`);
    spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=30:d=4`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', media[color]!], { shell: false }); // prettier-ignore
  }
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function scene(background: 'black' | 'green', text: string, style: Partial<CaptionStyle>) {
  let p: Project = createProject({ initialTracks: 'default', name: 'efeitos' });
  const probed = unwrap(await runFfprobe(media[background]!, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  p = unwrap(addAsset(p, mediaAssetFromProbe(assetId, media[background]!, probed)));
  p = unwrap(insertClip(p, { trackId: p.tracks[0]!.id, assetId, timelineStartUs: 0 }));
  return {
    ...p,
    captions: [
      {
        id: crypto.randomUUID(),
        kind: 'title' as const,
        text,
        startUs: S,
        endUs: 3 * S,
        link: null,
        style: { ...templateStyle('classic', p), outlineWidth: 0, ...style },
        visible: true,
      },
    ],
  };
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
    scratchRoot: dir,
  });
  unwrap(await service.start({ project, destination, replaceExisting: false }));
  return destination;
}

describe.runIf(available)('efeitos de texto no MP4 real', () => {
  it('só contorno: anel na cor do contorno e miolo transparente, só no intervalo', async () => {
    const file = await exportProject(
      await scene('black', 'O', {
        fontId: 'arial-black',
        fontSize: 400,
        fill: false,
        outlineWidth: 10,
        outlineColor: '#ffff00',
      }),
    );
    const ring = boundsOf(file, 2, isYellow)!;
    expect(ring.width).toBeGreaterThan(200);
    const cx = ring.x + Math.round(ring.width / 2) - 3;
    const cy = ring.y + Math.round(ring.height / 2) - 3;
    const center = regionColor(file, 2, `6:6:${cx}:${cy}`);
    expect(Math.max(center.r, center.g, center.b)).toBeLessThan(40);
    expect(boundsOf(file, 0.5, isYellow)).toBeNull();
    expect(boundsOf(file, 3.5, isYellow)).toBeNull();
  }, 60_000);

  it('fundo da caixa envolve a linha com a margem pedida', async () => {
    const plain = boundsOf(
      await exportProject(await scene('black', 'HHHH', { fontSize: 100 })),
      2,
      isWhite,
    )!;
    const file = await exportProject(
      await scene('black', 'HHHH', {
        fontSize: 100,
        box: true,
        boxColor: '#ff0000',
        boxOpacity: 100,
        boxPadding: 20,
      }),
    );
    const box = boundsOf(file, 2, isRed)!;
    // A caixa do drawtext usa a largura de avanço (com o espaço lateral das letras).
    expect(box.width - plain.width).toBeGreaterThanOrEqual(36);
    expect(box.width - plain.width).toBeLessThanOrEqual(60);
    expect(Math.abs(box.height - (plain.height + 40))).toBeLessThanOrEqual(8);
    expect(boundsOf(file, 2, isWhite)).not.toBeNull();
  }, 60_000);

  it('sombra aparece deslocada para baixo e para a direita', async () => {
    const file = await exportProject(await scene('green', 'HHHH', { fontSize: 200, shadow: true }));
    const text = boundsOf(file, 2, isWhite)!;
    const shadow = boundsOf(file, 2, isDark)!;
    expect(shadow.x).toBeGreaterThan(text.x);
    expect(shadow.y).toBeGreaterThan(text.y);
  }, 60_000);

  it('todos os modelos exportam sem erro', async () => {
    for (const id of ['highlight', 'color-band', 'hollow', 'serif', 'typewriter'] as const) {
      const p = await scene('green', 'Título ação', {});
      p.captions[0]!.style = templateStyle(id, p);
      const file = await exportProject(p);
      expect(boundsOf(file, 2, () => true)).not.toBeNull();
    }
  }, 120_000);
});
