/**
 * Legendas no MP4 REAL (CARTA 007, T24, T30): presença e ausência por quadro, posição, cor,
 * contorno, formatos e áudio, medidos em imagens decodificadas do arquivo exportado.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { setProjectFormat } from '../../src/domain/edit';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { captionGeometry, defaultCaptionStyle, type CaptionStyle } from '../../src/domain/speech';
import { ExportService } from '../../src/main/export/export-service';
import { checkFileAccess } from '../../src/main/files';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { boundsOf, peakOf, regionColor, type ColorTest } from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  process.platform === 'win32' &&
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const TOLERANCE = 8;
const isWhite: ColorTest = (r, g, b) => r > 200 && g > 200 && b > 200;
const isRed: ColorTest = (r, g, b) => r > 170 && g < 90 && b < 90;
const isBlue: ColorTest = (r, g, b) => b > 170 && r < 90 && g < 90;

let dir: string;
let scratch: string;
let tone: string;
let green: string;

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro legendas ç-'));
  scratch = path.join(dir, 'pasta auxiliar ação');
  await mkdir(scratch);
  tone = path.join(dir, 'preto.mp4');
  green = path.join(dir, 'verde.mp4');
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=4',
    '-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*440*t):s=48000:d=4', '-shortest',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tone], { shell: false }); // prettier-ignore
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:s=640x360:r=30:d=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', green], { shell: false }); // prettier-ignore
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function scene(canvas = { width: 1920, height: 1080 }): Promise<Project> {
  let p = unwrap(
    setProjectFormatOr(createProject({ initialTracks: 'default', name: 'l' }), canvas),
  );
  const probed = unwrap(await runFfprobe(tone, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  p = unwrap(addAsset(p, mediaAssetFromProbe(assetId, tone, probed)));
  return unwrap(
    insertClip(p, {
      trackId: p.tracks.find((t) => t.name === 'Vídeo 1')!.id,
      assetId,
      timelineStartUs: 0,
    }),
  );
}
const setProjectFormatOr = (p: Project, canvas: { width: number; height: number }) =>
  canvas.width === 1920 && canvas.height === 1080
    ? { ok: true as const, value: p }
    : setProjectFormat(p, canvas);

function caption(
  p: Project,
  text: string,
  startS: number,
  endS: number,
  style: Partial<CaptionStyle> = {},
): Project {
  return {
    ...p,
    captions: [
      ...p.captions,
      {
        id: crypto.randomUUID(),
        kind: 'caption' as const,
        text,
        startUs: startS * S,
        endUs: endS * S,
        link: null,
        style,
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
    scratchRoot: scratch,
  });
  unwrap(await service.start({ project, destination, replaceExisting: false }));
  return destination;
}

describe.runIf(available)('legendas no MP4 real', () => {
  it('aparece só no intervalo, com áudio preservado', async () => {
    const file = await exportProject(caption(await scene(), 'Legenda de teste', 1, 2));
    expect(boundsOf(file, 0.5, isWhite)).toBeNull();
    expect(boundsOf(file, 1.5, isWhite)).not.toBeNull();
    expect(boundsOf(file, 2.5, isWhite)).toBeNull();
    expect(peakOf(file)).toBeGreaterThan(0.15);
  }, 60_000);

  it('borda exata: sai no primeiro quadro depois do fim', async () => {
    const file = await exportProject(caption(await scene(), 'Corte exato', 1, 2));
    expect(boundsOf(file, 1.02, isWhite)).not.toBeNull();
    expect(boundsOf(file, 2.05, isWhite)).toBeNull();
  }, 60_000);

  it.each([
    ['16:9', 1920, 1080],
    ['9:16', 1080, 1920],
    ['1:1', 1080, 1080],
  ])(
    '%s: posição confere com a geometria da prévia',
    async (_l, width, height) => {
      const canvas = { width, height };
      const style = { ...defaultCaptionStyle(width, height), outlineWidth: 0 };
      let p = await scene(canvas);
      p = { ...p, captionStyle: style };
      const file = await exportProject(caption(p, 'HHHHHH', 1, 3));
      const box = boundsOf(file, 2, isWhite, canvas)!;
      const { anchorX, baselines } = captionGeometry(style, 1, canvas);
      expect(Math.abs(box.x + box.width / 2 - anchorX)).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(box.y + box.height - baselines[0]!)).toBeLessThanOrEqual(TOLERANCE);
      // Altura da maiúscula do Arial é ~0,716 da fonte: confere o tamanho.
      expect(Math.abs(box.height - style.fontSize * 0.716)).toBeLessThanOrEqual(TOLERANCE);
    },
    60_000,
  );

  it('alinhamento à esquerda e à direita ancora a borda certa', async () => {
    const style = { fontSize: 80, outlineWidth: 0, x: 0.5, y: 0.5 };
    const left = await exportProject(
      caption(await scene(), 'HHHH', 1, 3, { ...style, align: 'left' }),
    );
    expect(Math.abs(boundsOf(left, 2, isWhite)!.x - 960)).toBeLessThanOrEqual(TOLERANCE);
    const right = await exportProject(
      caption(await scene(), 'HHHH', 1, 3, { ...style, align: 'right' }),
    );
    const box = boundsOf(right, 2, isWhite)!;
    expect(Math.abs(box.x + box.width - 960)).toBeLessThanOrEqual(TOLERANCE);
  }, 60_000);

  it('várias linhas descem pela altura de linha', async () => {
    const style = { fontSize: 80, outlineWidth: 0, x: 0.5, y: 0.5 };
    const one = boundsOf(
      await exportProject(caption(await scene(), 'HH', 1, 3, style)),
      2,
      isWhite,
    )!;
    const two = boundsOf(
      await exportProject(caption(await scene(), 'HH\nHH', 1, 3, style)),
      2,
      isWhite,
    )!;
    expect(Math.abs(two.height - (one.height + 96))).toBeLessThanOrEqual(TOLERANCE);
  }, 60_000);

  it('cor e contorno aparecem', async () => {
    const file = await exportProject(
      caption(await scene(), 'Cor', 1, 3, {
        color: '#ff0000',
        outlineColor: '#0000ff',
        outlineWidth: 8,
        fontSize: 200,
      }),
    );
    const red = boundsOf(file, 2, isRed)!;
    const blue = boundsOf(file, 2, isBlue)!;
    expect(red).not.toBeNull();
    expect(blue.width).toBeGreaterThan(red.width);
  }, 60_000);

  it('acentos, cedilha, aspas e caracteres de filtro não quebram a exportação', async () => {
    const file = await exportProject(
      caption(await scene(), `Ação coração ÇÃÕ "x" 'y' 100%: {a}; [b], \\c`, 1, 3),
    );
    expect(boundsOf(file, 2, isWhite)).not.toBeNull();
  }, 60_000);

  it('fica acima das camadas de vídeo', async () => {
    let p = await scene();
    const probed = unwrap(await runFfprobe(green, { executable: FFPROBE }));
    const assetId = crypto.randomUUID();
    p = unwrap(addAsset(p, mediaAssetFromProbe(assetId, green, probed)));
    p = unwrap(
      insertClip(p, {
        trackId: p.tracks.find((t) => t.name === 'Vídeo 2')!.id,
        assetId,
        timelineStartUs: 0,
      }),
    );
    const file = await exportProject(caption(p, 'Por cima', 1, 3, { outlineWidth: 0 }));
    expect(boundsOf(file, 2, isWhite)).not.toBeNull();
    const background = regionColor(file, 2, '40:40:40:40');
    expect(background.g).toBeGreaterThan(90);
  }, 60_000);

  it('oculta não aparece; fonte ausente é recusada com orientação', async () => {
    const hidden = caption(await scene(), 'Oculta', 1, 3);
    hidden.captions[0]!.visible = false;
    expect(boundsOf(await exportProject(hidden), 2, isWhite)).toBeNull();
    const service = new ExportService({
      ffmpeg: FFMPEG,
      ffprobe: FFPROBE,
      probeSource: (f) => runFfprobe(f, { executable: FFPROBE }),
      checkAccess: checkFileAccess,
      onStatus: () => undefined,
      fontDir: path.join(dir, 'sem-fontes'),
    });
    const r = await service.start({
      project: caption(await scene(), 'Texto', 1, 3),
      destination: path.join(dir, 'x.mp4'),
      replaceExisting: false,
    });
    expect(r).toMatchObject({ error: { code: 'EXPORT_FONT_MISSING' } });
  }, 60_000);
});
