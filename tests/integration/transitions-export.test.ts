/**
 * Transições exportadas com FFmpeg REAL (CARTA 008, T2/T11). Os quadros do MP4 são
 * decodificados e comparados com `transitionVisual` — a mesma função que a prévia usa.
 * Mídias: A = metade esquerda branca | direita vermelha, tom 330 Hz;
 *         B = metade esquerda amarela | direita azul, tom 550 Hz. Canvas 320×180, 30 fps.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { setClipTransform } from '../../src/domain/edit';
import { addAsset, createProject, type Clip, type Project } from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { frameToUs } from '../../src/domain/time';
import { DEFAULT_TRANSFORM } from '../../src/domain/transform';
import {
  applyTransition,
  transitionVisual,
  type TransitionKind,
} from '../../src/domain/transitions';
import { checkFileAccess } from '../../src/main/files';
import { ExportService } from '../../src/main/export/export-service';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { toneAmplitude, window } from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const W = 320;
const H = 180;
const FPS = { num: 30, den: 1 };
/** Tolerância por canal: H.264 CRF 18 + conversões YUV ↔ RGB em cores sólidas. */
const TOL = 14;

let dir: string;
const files: Record<string, string> = {};

function gen(name: string, left: string, right: string, freq: number) {
  const out = path.join(dir, name);
  const r = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${right}:s=${W}x${H}:r=30:d=4,drawbox=x=0:y=0:w=${W / 2}:h=${H}:c=${left}:t=fill`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.25*sin(2*PI*${freq}*t):s=48000:d=4`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '10',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      out,
    ],
    { shell: false },
  );
  if (r.status !== 0) throw new Error(r.stderr.toString());
  files[name] = out;
}

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro transições ç-'));
  gen('a.mp4', 'white', 'red', 330);
  gen('b.mp4', 'yellow', 'blue', 550);
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

const COLORS = {
  white: [255, 255, 255],
  red: [255, 0, 0],
  yellow: [255, 255, 0],
  blue: [0, 0, 255],
  black: [0, 0, 0],
  green: [0, 128, 0],
} as const;
type Rgb = readonly [number, number, number];

const A_ID = '11111111-0000-4000-8000-00000000000a';
const B_ID = '11111111-0000-4000-8000-00000000000b';

/** A = [0, 2 s) lendo 1–3 s; B = [2, 4 s) lendo `bIn`–`bIn+2` s. */
async function project(bIn = 1): Promise<Project> {
  let p = createProject({ initialTracks: 'default', name: 'transições', width: W, height: H });
  const ids: string[] = [];
  for (const name of ['a.mp4', 'b.mp4']) {
    const probed = unwrap(await runFfprobe(files[name]!, { executable: FFPROBE }));
    const id = crypto.randomUUID();
    p = unwrap(addAsset(p, mediaAssetFromProbe(id, files[name]!, probed)));
    ids.push(id);
  }
  const track = p.tracks.find((t) => t.name === 'Vídeo 1')!.id;
  const clip = (id: string, assetId: string, start: number, inUs: number): Clip => ({
    id,
    trackId: track,
    assetId,
    timelineStartUs: start,
    sourceInUs: inUs,
    sourceOutUs: inUs + 2 * S,
    speed: 1,
    transform: { ...DEFAULT_TRANSFORM },
    matte: null,
  });
  return { ...p, clips: [clip(A_ID, ids[0]!, 0, S), clip(B_ID, ids[1]!, 2 * S, bIn * S)] };
}

let counter = 0;
async function exportOf(p: Project) {
  const file = path.join(dir, `saída ${++counter}.mp4`);
  const service = new ExportService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    probeSource: (f) => runFfprobe(f, { executable: FFPROBE }),
    checkAccess: checkFileAccess,
    onStatus: () => undefined,
  });
  const result = unwrap(
    await service.start({ project: p, destination: file, replaceExisting: false }),
  );
  return { file, frames: result.frames };
}

/** Todos os quadros, em RGB, na ordem (sem busca por tempo: índice de quadro exato). */
function decodeFrames(file: string): Buffer[] {
  const r = spawnSync(
    FFMPEG,
    ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    {
      shell: false,
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(r.stderr.toString());
  const size = W * H * 3;
  return Array.from({ length: r.stdout.length / size }, (_, i) =>
    r.stdout.subarray(i * size, (i + 1) * size),
  );
}

/** Média de um quadrado 9×9 em (x, y). */
function pixel(frame: Buffer, x: number, y = H / 2): Rgb {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const i = ((y + dy) * W + (x + dx)) * 3;
      r += frame[i]!;
      g += frame[i + 1]!;
      b += frame[i + 2]!;
      n++;
    }
  }
  return [r / n, g / n, b / n];
}

const mix = (...parts: [Rgb, number][]): Rgb =>
  [0, 1, 2].map((c) => parts.reduce((s, [rgb, w]) => s + rgb[c]! * w, 0)) as unknown as Rgb;

function expectRgb(actual: Rgb, expected: Rgb, label: string) {
  for (let c = 0; c < 3; c++) {
    expect(
      Math.abs(actual[c]! - expected[c]!),
      `${label}: ${actual.map(Math.round)} × ${expected.map(Math.round)}`,
    ).toBeLessThanOrEqual(TOL);
  }
}

/** Cor esperada num ponto x do canvas, calculada por `transitionVisual` (fonte única). */
function expected(kind: TransitionKind, p: number, x: number, a: [Rgb, Rgb], b: [Rgb, Rgb]): Rgb {
  const v = transitionVisual(kind, p);
  const sample = (side: typeof v.from, halves: [Rgb, Rgb]): [Rgb, number] => {
    if (!side) return [COLORS.black, 0];
    const fx = x / W;
    if (fx < side.clipLeft || fx >= side.clipRight) return [COLORS.black, 0];
    const local = fx - side.shiftX; // posição na imagem do clipe
    if (local < 0 || local >= 1) return [COLORS.black, 0];
    return [local < 0.5 ? halves[0] : halves[1], side.opacity];
  };
  const parts: [Rgb, number][] = [sample(v.from, a), sample(v.to, b)];
  if (v.color)
    parts.push([v.color.hex === '#000000' ? COLORS.black : COLORS.white, v.color.opacity]);
  return mix(...parts).map((c) => Math.min(255, c)) as unknown as Rgb;
}

const A: [Rgb, Rgb] = [COLORS.white, COLORS.red];
const B: [Rgb, Rgb] = [COLORS.yellow, COLORS.blue];

describe.skipIf(!available)('transições exportadas (FFmpeg real)', () => {
  const N = 30; // 1 s
  const START = 60 - N / 2; // janela [45, 75)

  it.each<TransitionKind>([
    'dissolve',
    'dip-black',
    'dip-white',
    'wipe-left',
    'wipe-right',
    'slide-left',
    'slide-right',
  ])(
    '%s: quadros do MP4 batem com transitionVisual (CA-008-11)',
    async (kind) => {
      const base = await project();
      const p = unwrap(
        applyTransition(base, { kind, fromClipId: A_ID, toClipId: B_ID, durationUs: S }),
      );
      const { file, frames } = await exportOf(p);
      expect(frames).toBe(120); // duração da sequência inalterada
      const decoded = decodeFrames(file);
      expect(decoded).toHaveLength(120);
      // Fora da janela: só A antes, só B depois.
      expectRgb(pixel(decoded[START - 1]!, 240), COLORS.red, 'antes');
      expectRgb(pixel(decoded[START + N]!, 240), COLORS.blue, 'depois');
      // Pontos longe das bordas de corte (≥ 12 px) para não medir o desfoque do x264.
      for (const i of [0, 6, 10, 15, 20, 24, 29]) {
        const v = transitionVisual(kind, i / N);
        const edges = [v.from, v.to]
          .filter((s) => s !== null)
          .flatMap((s) =>
            [s.clipLeft, s.clipRight, s.shiftX, s.shiftX + 0.5, s.shiftX + 1].map((e) => e * W),
          );
        for (const x of [40, 120, 200, 280]) {
          if (edges.some((e) => Math.abs(e - x) < 12)) continue;
          expectRgb(
            pixel(decoded[START + i]!, x),
            expected(kind, i / N, x, A, B),
            `${kind} i=${i} x=${x}`,
          );
        }
      }
    },
    60_000,
  );

  it('mergulho com número ímpar de quadros: o meio cai entre dois quadros', async () => {
    const base = await project();
    const p = unwrap(
      applyTransition(base, {
        kind: 'dip-black',
        fromClipId: A_ID,
        toClipId: B_ID,
        durationUs: 500_000,
      }),
    );
    expect(p.transitions[0]!.durationUs).toBe(frameToUs(15, FPS));
    const { file } = await exportOf(p);
    const d = decodeFrames(file);
    const start = 60 - 7; // janela [53, 68)
    for (const i of [0, 3, 7, 8, 11, 14]) {
      expectRgb(
        pixel(d[start + i]!, 240),
        expected('dip-black', i / 15, 240, A, B),
        `ímpar i=${i}`,
      );
    }
  }, 60_000);

  it('Surgir e Sumir nas bordas, com áudio acompanhando (CA-008-12)', async () => {
    let p = await project();
    p = unwrap(
      applyTransition(p, { kind: 'fade-in', fromClipId: null, toClipId: A_ID, durationUs: S }),
    );
    p = unwrap(
      applyTransition(p, { kind: 'fade-out', fromClipId: B_ID, toClipId: null, durationUs: S }),
    );
    const { file } = await exportOf(p);
    const d = decodeFrames(file);
    expectRgb(pixel(d[15]!, 240), mix([COLORS.red, 0.5]), 'surgir 50%');
    expectRgb(pixel(d[0]!, 240), COLORS.black, 'surgir início');
    expectRgb(pixel(d[90 + 15]!, 240), mix([COLORS.blue, 0.5]), 'sumir 50%');
    expectRgb(pixel(d[119]!, 240), mix([COLORS.blue, 1 / 30]), 'sumir fim');
    // Som: ¼ de seno. No meio da rampa de entrada, 0,25 × sin(π/4).
    // Janelas de 100 ms: número inteiro de ciclos de 330 e 550 Hz (Goertzel sem vazamento).
    const mid = toneAmplitude(window(file, 0.45, 0.55), 330);
    expect(mid).toBeGreaterThan(0.25 * Math.sin(Math.PI / 4) - 0.03);
    expect(mid).toBeLessThan(0.25 * Math.sin(Math.PI / 4) + 0.03);
    expect(toneAmplitude(window(file, 0, 0.02), 330)).toBeLessThan(0.03);
    expect(toneAmplitude(window(file, 3.97, 3.995), 550)).toBeLessThan(0.03);
  }, 60_000);

  it('crossfade de áudio com potência constante (CA-008-10)', async () => {
    const base = await project();
    const p = unwrap(
      applyTransition(base, { kind: 'dissolve', fromClipId: A_ID, toClipId: B_ID, durationUs: S }),
    );
    const { file } = await exportOf(p);
    const at = (t: number) => {
      const w = window(file, t - 0.05, t + 0.05);
      return { a: toneAmplitude(w, 330), b: toneAmplitude(w, 550) };
    };
    const before = at(1.3);
    expect(before.a).toBeGreaterThan(0.22);
    expect(before.b).toBeLessThan(0.03);
    for (const t of [1.6, 2.0, 2.4]) {
      const { a, b } = at(t);
      const p01 = (t - 1.5) / 1;
      expect(Math.abs(a - 0.25 * Math.cos((p01 * Math.PI) / 2))).toBeLessThan(0.02);
      expect(Math.abs(b - 0.25 * Math.sin((p01 * Math.PI) / 2))).toBeLessThan(0.02);
      // Potência total constante (±1 dB).
      const power = a * a + b * b;
      expect(10 * Math.log10(power / 0.0625)).toBeGreaterThan(-1);
      expect(10 * Math.log10(power / 0.0625)).toBeLessThan(1);
    }
    const after = at(2.7);
    expect(after.a).toBeLessThan(0.03);
    expect(after.b).toBeGreaterThan(0.22);
  }, 60_000);

  it('sem material antes de B: imagem congela no 1º quadro, som espera a mídia (R2)', async () => {
    const base = await project(0); // B lê 0–2 s: nenhuma alça antes do corte
    const p = unwrap(
      applyTransition(base, { kind: 'dissolve', fromClipId: A_ID, toClipId: B_ID, durationUs: S }),
    );
    const plan = unwrap(buildRenderPlan(p));
    const layer = plan.video.find((s) => s.kind === 'layers');
    expect(
      layer &&
        layer.kind === 'layers' &&
        'layer' in layer.layers[0]! &&
        layer.layers[0].to?.freezeStartFrames,
    ).toBe(15);
    const { file, frames } = await exportOf(p);
    expect(frames).toBe(120);
    const d = decodeFrames(file);
    // B congelado já participa da mistura (não é transparente nem preto).
    expectRgb(pixel(d[START + 6]!, 280), expected('dissolve', 6 / N, 280, A, B), 'congelado');
    // Som de B só começa no corte (2 s), já dentro da rampa.
    expect(toneAmplitude(window(file, 1.6, 1.9), 550)).toBeLessThan(0.03);
    expect(toneAmplitude(window(file, 2.1, 2.3), 550)).toBeGreaterThan(0.1);
  }, 60_000);

  it('transição em faixa inferior com camada por cima e lado redimensionado (CA-008-09)', async () => {
    let p = await project();
    p = unwrap(setClipTransform(p, B_ID, { scale: 0.5 }));
    // Vídeo 2: A de novo, pequeno, no canto superior esquerdo, durante toda a janela.
    const top = p.tracks.find((t) => t.name === 'Vídeo 2')!.id;
    p = {
      ...p,
      clips: [
        ...p.clips,
        {
          id: '11111111-0000-4000-8000-00000000000c',
          trackId: top,
          assetId: p.clips[0]!.assetId,
          timelineStartUs: S,
          sourceInUs: 0,
          sourceOutUs: 2 * S,
          speed: 1,
          transform: { scale: 0.25, x: -120, y: -67 },
          matte: null,
        },
      ],
    };
    p = unwrap(
      applyTransition(p, { kind: 'dissolve', fromClipId: A_ID, toClipId: B_ID, durationUs: S }),
    );
    const { file } = await exportOf(p);
    const d = decodeFrames(file);
    const i = START + 15; // 50%
    // Fora da caixa de B (meia escala, centrada): só A a 50% sobre o preto.
    expectRgb(pixel(d[i]!, 300, 20), mix([COLORS.red, 0.5]), 'fora de B');
    // Dentro de B, metade direita: 50% vermelho + 50% azul.
    expectRgb(pixel(d[i]!, 200, 90), mix([COLORS.red, 0.5], [COLORS.blue, 0.5]), 'dentro de B');
    // Camada de cima intacta (metade direita vermelha do A pequeno).
    // Caixa do A pequeno: x 0–80, y 0–45; metade direita (40–80) vermelha.
    expectRgb(pixel(d[i]!, 62, 22), COLORS.red, 'camada superior');
    expectRgb(pixel(d[i]!, 18, 22), COLORS.white, 'camada superior (esquerda)');
  }, 60_000);

  it('mídias originais intactas', async () => {
    const hash = async (f: string) =>
      createHash('sha256')
        .update(await readFile(f))
        .digest('hex');
    const before = await hash(files['a.mp4']!);
    const base = await project();
    await exportOf(
      unwrap(applyTransition(base, { kind: 'dissolve', fromClipId: A_ID, toClipId: B_ID })),
    );
    expect(await hash(files['a.mp4']!)).toBe(before);
  }, 60_000);
});

// Uso de frameToUs/FPS mantém a janela documentada (45–75) coerente com o domínio.
void frameToUs(45, FPS);
