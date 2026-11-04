/**
 * Exportação com FFmpeg REAL e mídias sintéticas (T18–T22). As verificações leem o
 * MP4 gerado (quadros e áudio decodificados), não o estado do domínio.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import {
  moveClip,
  setClipSpeed,
  setTrackMuted,
  setTrackVolume,
  trimClipStart,
  trimClipEnd,
} from '../../src/domain/edit';
import { resolvePreview } from '../../src/domain/preview';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { checkFileAccess } from '../../src/main/files';
import { ExportService, type ExportDeps } from '../../src/main/export/export-service';
import { readCapabilities } from '../../src/main/export/ffmpeg-tools';
import type { ExportStatus } from '../../src/shared/export';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { centerColor } from '../pixels';
import {
  frameColorAt,
  onsetOf,
  peakOf,
  regionColor,
  toneAmplitude,
  window,
} from '../media-analysis';

const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available =
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;

let dir: string;
const media: Record<string, string> = {};

function gen(name: string, args: string[]) {
  const out = path.join(dir, name);
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args, out], { shell: false });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  media[name] = out;
}
const tone = (freq: number, amp: number, d: number) => [
  '-f',
  'lavfi',
  '-i',
  `aevalsrc=${amp}*sin(2*PI*${freq}*t):s=48000:d=${d}`,
];
const enc = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro exportação ç&#-'));
  gen('red.mp4', [
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=640x360:r=25:d=4',
    ...tone(330, 0.25, 4),
    ...enc,
    '-c:a',
    'aac',
    '-shortest',
  ]);
  gen('blue.mp4', [
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=640x360:r=30:d=4',
    ...tone(440, 0.25, 4),
    ...enc,
    '-c:a',
    'aac',
    '-shortest',
  ]);
  gen('green.mp4', ['-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=25:d=2', ...enc]);
  gen('tom550.wav', tone(550, 0.25, 4));
  // Sequência de cores (vermelho, verde, azul, branco — 1 s cada) em fps diferentes.
  for (const fps of [24, 25, 60]) {
    gen(`seq${fps}.mp4`, [
      '-f',
      'lavfi',
      '-i',
      `color=c=red:s=320x240:r=${fps}:d=1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=green:s=320x240:r=${fps}:d=1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=blue:s=320x240:r=${fps}:d=1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=white:s=320x240:r=${fps}:d=1`,
      '-filter_complex',
      '[0:v][1:v][2:v][3:v]concat=n=4:v=1[v]',
      '-map',
      '[v]',
      ...enc,
    ]);
  }
  gen('vertical.mp4', ['-f', 'lavfi', '-i', 'color=c=red:s=360x640:r=30:d=1', ...enc]);
  for (const [n, f] of [
    ['forte1.wav', 300],
    ['forte2.wav', 500],
    ['forte3.wav', 700],
  ] as const) {
    gen(n, tone(f, 0.9, 2));
  }
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

// ---- utilitários ----
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
type TrackName = 'Vídeo 1' | 'Vídeo 2' | 'Áudio 1' | 'Áudio 2';

class Builder {
  p: Project = createProject({ initialTracks: 'default', name: 'exportação' });
  private assets = new Map<string, string>();
  async asset(name: string) {
    if (!this.assets.has(name)) {
      const probed = unwrap(await runFfprobe(media[name]!, { executable: FFPROBE }));
      const id = crypto.randomUUID();
      this.p = unwrap(addAsset(this.p, mediaAssetFromProbe(id, media[name]!, probed)));
      this.assets.set(name, id);
    }
    return this.assets.get(name)!;
  }
  track(name: TrackName) {
    return this.p.tracks.find((t) => t.name === name)!.id;
  }
  async put(
    name: string,
    track: TrackName,
    startS: number,
    opts: { in?: number; out?: number; speed?: number } = {},
  ) {
    const assetId = await this.asset(name);
    const clipId = crypto.randomUUID();
    this.p = unwrap(
      insertClip(this.p, {
        trackId: this.track(track),
        assetId,
        timelineStartUs: Math.round(startS * S),
        clipId,
      }),
    );
    if (opts.in !== undefined)
      this.p = unwrap(trimClipStart(this.p, clipId, Math.round((startS + opts.in) * S)));
    if (opts.in !== undefined) this.p = unwrap(moveClip(this.p, clipId, Math.round(startS * S)));
    if (opts.out !== undefined) {
      const clip = this.p.clips.find((c) => c.id === clipId)!;
      this.p = unwrap(
        trimClipEnd(
          this.p,
          clipId,
          clip.timelineStartUs + Math.round((opts.out - (opts.in ?? 0)) * S),
        ),
      );
    }
    if (opts.speed !== undefined && opts.speed !== 1)
      this.p = unwrap(setClipSpeed(this.p, clipId, opts.speed));
    return clipId;
  }
}

function service(extra: Partial<ExportDeps> = {}, statuses: ExportStatus[] = []) {
  return new ExportService({
    ffmpeg: FFMPEG,
    ffprobe: FFPROBE,
    probeSource: (f) => runFfprobe(f, { executable: FFPROBE }),
    checkAccess: checkFileAccess,
    onStatus: (s) => statuses.push(s),
    ...extra,
  });
}
let outCounter = 0;
const out = () => path.join(dir, `saída ${++outCounter}.mp4`);
const hashOf = async (f: string) =>
  createHash('sha256')
    .update(await readFile(f))
    .digest('hex');
const ffprobeJson = (f: string) =>
  JSON.parse(
    spawnSync(
      FFPROBE,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-count_packets',
        f,
      ],
      {
        shell: false,
      },
    ).stdout.toString(),
  );

describe.skipIf(!available)('exportação real (FFmpeg)', () => {
  it('composição: camadas, lacunas, aparo, proporção e metadados (T18, CA-005-02..08)', async () => {
    const b = new Builder();
    await b.put('red.mp4', 'Vídeo 1', 0, { in: 0.5, out: 3.5 }); // 0–3 s (aparado)
    await b.put('blue.mp4', 'Vídeo 2', 1, { out: 1 }); // 1–2 s sobre o vermelho
    await b.put('green.mp4', 'Vídeo 1', 4, { out: 1 }); // lacuna 3–4 s nas duas faixas
    const before = await hashOf(media['red.mp4']!);
    const statuses: ExportStatus[] = [];
    const file = out();
    const result = unwrap(
      await service({}, statuses).start({
        project: b.p,
        destination: file,
        replaceExisting: false,
      }),
    );
    expect(result.frames).toBe(150);
    const meta = ffprobeJson(file);
    const v = meta.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
    const a = meta.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
    expect(meta.format.format_name).toContain('mp4');
    expect([v.codec_name, v.width, v.height, v.r_frame_rate, v.pix_fmt]).toEqual([
      'h264',
      1920,
      1080,
      '30/1',
      'yuv420p',
    ]);
    expect([a.codec_name, Number(a.sample_rate), a.channels]).toEqual(['aac', 48000, 2]);
    expect(Math.abs(Number(meta.format.duration) - 5)).toBeLessThan(0.05);
    // Quadros em instantes definidos.
    expect(frameColorAt(file, 0.5)).toBe('red');
    expect(frameColorAt(file, 1.5)).toBe('blue');
    expect(frameColorAt(file, 2.5)).toBe('red');
    expect(frameColorAt(file, 3.5)).toBe('black');
    expect(frameColorAt(file, 4.5)).toBe('green');
    // 4:3 (320×240) em 16:9: barras pretas laterais, imagem centrada sem corte.
    expect(regionColor(file, 4.5, '200:1080:0:0')).toMatchObject({ r: expect.any(Number) });
    const left = regionColor(file, 4.5, '200:1080:0:0');
    expect(left.r + left.g + left.b).toBeLessThan(30);
    // Progresso monotônico, 100% só ao concluir; estados na ordem.
    const states = [...new Set(statuses.map((s) => s.state))];
    expect(states).toEqual(['validating', 'preparing', 'rendering', 'finalizing', 'completed']);
    const percents = statuses.filter((s) => s.state === 'rendering').map((s) => s.percent!);
    expect(percents.every((p, i) => i === 0 || p >= percents[i - 1]!)).toBe(true);
    expect(Math.max(...percents)).toBeLessThan(100);
    expect(statuses.at(-1)!.percent).toBe(100);
    expect(await hashOf(media['red.mp4']!)).toBe(before);
    expect((await readdir(dir)).filter((f) => f.includes('claro-export'))).toEqual([]);
  }, 120_000);

  it('vídeo vertical em 16:9 e conteúdo intacto no centro (CA-005-04)', async () => {
    const b = new Builder();
    await b.put('vertical.mp4', 'Vídeo 1', 0);
    const file = out();
    unwrap(await service().start({ project: b.p, destination: file, replaceExisting: false }));
    expect(frameColorAt(file, 0.5)).toBe('red');
    const side = regionColor(file, 0.5, '600:1080:0:0');
    expect(side.r + side.g + side.b).toBeLessThan(30); // barras laterais
    const centerStrip = regionColor(file, 0.5, '600:200:660:0'); // topo do centro: imagem, sem corte vertical
    expect(centerStrip.r).toBeGreaterThan(150);
  }, 120_000);

  it('velocidade 0,5x/1x/2x, cortes, lacuna e fps diferentes seguem o domínio (T19, CA-005-09)', async () => {
    const b = new Builder();
    await b.put('seq25.mp4', 'Vídeo 1', 0, { out: 2, speed: 0.5 }); // 0–4 s: vermelho, verde
    await b.put('seq60.mp4', 'Vídeo 1', 4, { in: 2, out: 3 }); // 4–5 s: azul (60 fps)
    await b.put('seq24.mp4', 'Vídeo 1', 6, { speed: 2 }); // 6–8 s: 4 cores (24 fps); lacuna 5–6
    const file = out();
    const result = unwrap(
      await service().start({ project: b.p, destination: file, replaceExisting: false }),
    );
    expect(result.frames).toBe(240);
    const colorOfSource = (sourceUs: number) =>
      ['red', 'green', 'blue', 'white'][Math.floor(sourceUs / S)]!;
    for (const t of [1.0, 3.0, 4.5, 5.5, 6.25, 6.75, 7.25, 7.75]) {
      const target = resolvePreview(b.p, Math.round(t * S)); // a mesma regra da prévia
      const expected = target.kind === 'clip' ? colorOfSource(target.sourceUs) : 'black';
      const got = frameColorAt(file, t);
      if (expected === 'white') {
        const c = centerColor((await import('../media-analysis')).frameAt(file, t));
        expect(Math.min(c.r, c.g, c.b)).toBeGreaterThan(200);
      } else {
        expect([t, got]).toEqual([t, expected]);
      }
    }
  }, 120_000);

  it('áudio: fontes simultâneas, vídeo encoberto, mute, 50%, 2x com tom preservado, lacunas (T20)', async () => {
    const b = new Builder();
    await b.put('red.mp4', 'Vídeo 1', 0); // 330 Hz, 0–4 s
    await b.put('blue.mp4', 'Vídeo 2', 1, { out: 2 }); // 440 Hz, 1–3 s (cobre o vermelho)
    await b.put('tom550.wav', 'Áudio 1', 2, { speed: 2 }); // 550 Hz a 2x: 2–4 s
    const file = out();
    unwrap(await service().start({ project: b.p, destination: file, replaceExisting: false }));
    const amp = (from: number, to: number, f: number) => toneAmplitude(window(file, from, to), f);
    const ON = 0.12; // tons de 0,25 (≈ −12 dBFS); AAC e mistura reduzem pouco
    const OFF = 0.01;
    expect(frameColorAt(file, 1.5)).toBe('blue'); // imagem de cima…
    expect(amp(1.2, 1.8, 330)).toBeGreaterThan(ON); // …e o som do vídeo encoberto continua
    expect(amp(1.2, 1.8, 440)).toBeGreaterThan(ON);
    expect(amp(0.2, 0.8, 440)).toBeLessThan(OFF); // fora do intervalo do azul
    expect(amp(3.2, 3.8, 440)).toBeLessThan(OFF);
    expect(amp(2.2, 2.8, 550)).toBeGreaterThan(ON); // 2x com tom preservado (não 1100 Hz)
    expect(amp(2.2, 2.8, 1100)).toBeLessThan(OFF);
    expect(amp(1.2, 1.8, 550)).toBeLessThan(OFF);
    // Alinhamento: início do 440 Hz ~ 1,0 s (quando o azul aparece) e do 550 Hz ~ 2,0 s.
    const onset440 = onsetOf(window(file, 0.8, 1.3), 440, 0.06, 0.8)!;
    const onset550 = onsetOf(window(file, 1.8, 2.3), 550, 0.06, 1.8)!;
    console.log(
      `[medição] início 440 Hz ${onset440.toFixed(3)} s; 550 Hz ${onset550.toFixed(3)} s`,
    );
    expect(Math.abs(onset440 - 1.0)).toBeLessThan(0.035);
    expect(Math.abs(onset550 - 2.0)).toBeLessThan(0.035);
    const base330 = amp(0.2, 0.8, 330);

    // Mute de Vídeo 2 e volume 50% em Vídeo 1.
    b.p = unwrap(setTrackMuted(b.p, b.track('Vídeo 2'), true));
    b.p = unwrap(setTrackVolume(b.p, b.track('Vídeo 1'), 0.5));
    const file2 = out();
    unwrap(await service().start({ project: b.p, destination: file2, replaceExisting: false }));
    expect(toneAmplitude(window(file2, 1.2, 1.8), 440)).toBeLessThan(OFF);
    expect(frameColorAt(file2, 1.5)).toBe('blue'); // mute não muda a imagem
    const ratio = toneAmplitude(window(file2, 0.2, 0.8), 330) / base330;
    console.log(`[medição] volume 50%: razão ${ratio.toFixed(3)}`);
    expect(ratio).toBeGreaterThan(0.45);
    expect(ratio).toBeLessThan(0.55);
  }, 120_000);

  it('proteção de pico: 3 fontes a 0,9 não geram clipping; fonte fraca não é alterada (T10, CA-005-12)', async () => {
    const b = new Builder();
    await b.put('forte1.wav', 'Áudio 1', 0);
    await b.put('forte2.wav', 'Áudio 2', 0);
    await b.put('red.mp4', 'Vídeo 1', 0, { out: 2 }); // dá imagem; 330 Hz a 0,25
    b.p = unwrap(setTrackVolume(b.p, b.track('Vídeo 1'), 2)); // 0,5 de pico
    await b.put('forte3.wav', 'Vídeo 2', 0).catch(() => undefined); // áudio não entra em faixa de vídeo
    const file = out();
    unwrap(await service().start({ project: b.p, destination: file, replaceExisting: false }));
    const peak = peakOf(file);
    console.log(
      `[medição] 3 fontes (0,9 + 0,9 + 0,5 = 2,3 de soma): pico decodificado ${peak.toFixed(3)}`,
    );
    expect(peak).toBeLessThan(1.0);
    expect(peak).toBeLessThan(0.8); // limite 0,708 + sobra do AAC
    // Fonte única abaixo do limite: amplitude preservada (sem auto-nível/normalização).
    const q = new Builder();
    await q.put('red.mp4', 'Vídeo 1', 0, { out: 1 });
    const quiet = out();
    unwrap(await service().start({ project: q.p, destination: quiet, replaceExisting: false }));
    const a = toneAmplitude(window(quiet, 0.2, 0.8), 330);
    console.log(`[medição] fonte única 0,25: amplitude exportada ${a.toFixed(3)}`);
    expect(Math.abs(a - 0.25)).toBeLessThan(0.02);
  }, 120_000);
});

describe.skipIf(!available)('erros, cancelamento e integridade (T22)', () => {
  const simple = async () => {
    const b = new Builder();
    await b.put('red.mp4', 'Vídeo 1', 0);
    return b;
  };

  it('projeto vazio e mídia necessária ausente bloqueiam; mídia não usada não bloqueia', async () => {
    const empty = new Builder();
    expect(
      await service().start({ project: empty.p, destination: out(), replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_EMPTY' },
    });
    const b = await simple();
    await b.asset('green.mp4'); // importada e não usada
    b.p = {
      ...b.p,
      assets: b.p.assets.map((a) =>
        a.path.endsWith('green.mp4') ? { ...a, status: 'missing' as const } : a,
      ),
    };
    expect(
      (await service().start({ project: b.p, destination: out(), replaceExisting: false })).ok,
    ).toBe(true);
    const gone = path.join(dir, 'some.mp4');
    const c = new Builder();
    media['some.mp4'] = gone;
    await writeFile(gone, await readFile(media['red.mp4']!));
    await c.put('some.mp4', 'Vídeo 1', 0);
    await rm(gone);
    const r = await service().start({ project: c.p, destination: out(), replaceExisting: false });
    expect(r).toMatchObject({ error: { code: 'EXPORT_MEDIA_MISSING' } });
    expect(!r.ok && r.error.message).toContain('Localizar');
  }, 120_000);

  it('sem permissão, codec de origem e encoder indisponíveis, sem espaço, destino inválido', async () => {
    const b = await simple();
    expect(
      await service({ checkAccess: async () => 'permission' }).start({
        project: b.p,
        destination: out(),
        replaceExisting: false,
      }),
    ).toMatchObject({ error: { code: 'EXPORT_MEDIA_PERMISSION' } });
    const caps = unwrap(await readCapabilities(FFMPEG));
    const noDecoder = {
      ...caps,
      decoders: new Set([...caps.decoders].filter((d) => d !== 'h264')),
    };
    expect(
      await service({ capabilities: async () => ({ ok: true, value: noDecoder }) }).start({
        project: b.p,
        destination: out(),
        replaceExisting: false,
      }),
    ).toMatchObject({ error: { code: 'EXPORT_MEDIA_CODEC' } });
    const noX264 = {
      ...caps,
      encoders: new Set([...caps.encoders].filter((e) => e !== 'libx264')),
    };
    const enc = await service({ capabilities: async () => ({ ok: true, value: noX264 }) }).start({
      project: b.p,
      destination: out(),
      replaceExisting: false,
    });
    expect(enc).toMatchObject({ error: { code: 'EXPORT_ENCODER_MISSING' } });
    expect(!enc.ok && enc.error.message).toContain('Nenhum formato alternativo');
    expect(
      await service({ freeBytes: async () => 1000 }).start({
        project: b.p,
        destination: out(),
        replaceExisting: false,
      }),
    ).toMatchObject({ error: { code: 'EXPORT_NO_SPACE' } });
    expect(
      await service().start({
        project: b.p,
        destination: path.join(dir, 'nao-existe', 'x.mp4'),
        replaceExisting: false,
      }),
    ).toMatchObject({ error: { code: 'EXPORT_DEST_NOT_WRITABLE' } });
    expect(
      await service().start({ project: b.p, destination: 'relativo.mp4', replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_DEST_INVALID' },
    });
    expect(
      await service().start({
        project: b.p,
        destination: media['red.mp4']!,
        replaceExisting: true,
      }),
    ).toMatchObject({ error: { code: 'EXPORT_DEST_IS_SOURCE' } });
    expect(
      await service({ ffmpeg: path.join(dir, 'sem-ffmpeg.exe') }).start({
        project: b.p,
        destination: out(),
        replaceExisting: false,
      }),
    ).toMatchObject({
      error: { code: 'FFMPEG_NOT_FOUND' },
    });
  }, 120_000);

  it('destino existente: exige confirmação; substituição preserva o anterior se a publicação falhar', async () => {
    const b = await simple();
    const file = out();
    await writeFile(file, 'anterior');
    expect(
      await service().start({ project: b.p, destination: file, replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_DEST_EXISTS' },
    });
    expect(await readFile(file, 'utf8')).toBe('anterior');
    unwrap(await service().start({ project: b.p, destination: file, replaceExisting: true }));
    expect((await stat(file)).size).toBeGreaterThan(1000);
    // Falha na publicação: destino é uma pasta (rename não pode substituí-la).
    const blocked = path.join(dir, 'bloqueado.mp4');
    await mkdir(blocked);
    await writeFile(path.join(blocked, 'dentro.txt'), 'x');
    const r = await service().start({ project: b.p, destination: blocked, replaceExisting: true });
    expect(r).toMatchObject({ error: { code: 'EXPORT_PUBLISH_FAILED' } });
    expect(await readFile(path.join(blocked, 'dentro.txt'), 'utf8')).toBe('x');
    expect((await readdir(dir)).filter((f) => f.includes('claro-export'))).toEqual([]);
  }, 120_000);

  it('cancelar na renderização e perto do fim não publica nada e permite nova exportação', async () => {
    const b = new Builder();
    await b.put('seq25.mp4', 'Vídeo 1', 0, { speed: 0.5 }); // 8 s: tempo para cancelar
    const file = out();
    const statuses: ExportStatus[] = [];
    const svc = service({}, statuses);
    const running = svc.start({ project: b.p, destination: file, replaceExisting: false });
    await new Promise<void>((resolve) => {
      const t = setInterval(() => {
        if (svc.getStatus().state === 'rendering' && (svc.getStatus().percent ?? 0) > 1) {
          clearInterval(t);
          resolve();
        }
      }, 20);
    });
    // Segunda exportação simultânea é recusada.
    expect(
      await svc.start({ project: b.p, destination: out(), replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_BUSY' },
    });
    expect(svc.cancel()).toBe(true);
    expect(await running).toMatchObject({ error: { code: 'EXPORT_CANCELED' } });
    expect(statuses.at(-1)!.state).toBe('canceled');
    await expect(stat(file)).rejects.toThrow();
    expect((await readdir(dir)).filter((f) => f.includes('claro-export'))).toEqual([]);

    // Cancelar na finalização (verificação) também não publica.
    const near: ExportStatus[] = [];
    const svc2: ExportService = service({
      onStatus: (s) => {
        near.push(s);
        if (s.state === 'finalizing' && !near.some((x) => x.state === 'canceled')) svc2.cancel();
      },
    });
    const file2 = out();
    expect(
      await svc2.start({ project: b.p, destination: file2, replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_CANCELED' },
    });
    await expect(stat(file2)).rejects.toThrow();
    // Depois de cancelar, uma nova exportação funciona.
    expect(
      (
        await svc2.start({
          project: (await simple()).p,
          destination: out(),
          replaceExisting: false,
        })
      ).ok,
    ).toBe(true);
  }, 120_000);

  it('FFmpeg encerrado inesperadamente e mídia alterada durante a exportação', async () => {
    const b = new Builder();
    await b.put('seq25.mp4', 'Vídeo 1', 0, { speed: 0.5 });
    const svc = service();
    const running = svc.start({ project: b.p, destination: out(), replaceExisting: false });
    await new Promise<void>((resolve) => {
      const t = setInterval(() => {
        const pid = (svc as unknown as { child: { pid?: number } | null }).child?.pid;
        if (svc.getStatus().state === 'rendering' && pid) {
          clearInterval(t);
          spawnSync('taskkill', ['/PID', String(pid), '/F'], { shell: false });
          resolve();
        }
      }, 20);
    });
    const crashed = await running;
    expect(crashed).toMatchObject({ error: { code: 'EXPORT_FFMPEG_FAILED' } });
    // No Windows o processo morto por TerminateProcess sai com código 1 (não há sinal).
    expect(!crashed.ok && crashed.error.message).toMatch(/FFmpeg (falhou|foi encerrado)/);
    expect((await readdir(dir)).filter((f) => f.includes('claro-export'))).toEqual([]);

    const copy = path.join(dir, 'muda.mp4');
    await writeFile(copy, await readFile(media['red.mp4']!));
    media['muda.mp4'] = copy;
    const c = new Builder();
    await c.put('muda.mp4', 'Vídeo 1', 0);
    const touched = service({
      onStatus: (s) => {
        if (s.state === 'rendering' && s.percent === 0)
          void utimes(copy, new Date(), new Date(Date.now() + 60_000));
      },
    });
    const file = out();
    expect(
      await touched.start({ project: c.p, destination: file, replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_SOURCE_CHANGED' },
    });
    await expect(stat(file)).rejects.toThrow();
  }, 120_000);
});
