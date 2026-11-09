/**
 * Serviço de transcrição (CARTA 007, T26). A parte real só roda com o modelo local:
 *   CLARO_TEST_ASR_MODEL=<ggml-small.bin>  (opcional) CLARO_TEST_ASR_VIDEO=<vídeo com fala>
 * A voz sintética pt-BR do Windows dá uma referência exata; não representa fala natural.
 */
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { transcriptText } from '../../src/domain/speech';
import { readCapabilities } from '../../src/main/export/ffmpeg-tools';
import { sha256File } from '../../src/main/matting/matte-cache';
import { TranscriptionService } from '../../src/main/transcription/transcription-service';
import { mediaAssetFromProbe } from '../../src/shared/media';
import { ASR_MODEL_FILE } from '../../src/shared/transcription';

const MODEL = process.env.CLARO_TEST_ASR_MODEL;
const VIDEO = process.env.CLARO_TEST_ASR_VIDEO;
const REPORT = process.env.CLARO_TEST_ASR_REPORT;
const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const available = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;
const S = 1_000_000;
const CLIP = 'cccccccc-0000-4000-8000-000000000001';
const REFERENCE =
  'Olá pessoal, hoje vamos aprender a editar vídeos no computador. ' +
  'O João disse que a reunião de terça-feira começará às três horas da tarde. ' +
  'Não é necessário pagar nada: o programa funciona sem internet.';

let dir: string;
let speech: string;
let modelDir: string;
const report: Record<string, unknown> = {};

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

function service(extra: Partial<ConstructorParameters<typeof TranscriptionService>[0]> = {}) {
  return new TranscriptionService({
    ffmpeg: FFMPEG,
    modelDirs: [modelDir],
    isAuthorized: () => true,
    filters: async () => {
      const caps = await readCapabilities(FFMPEG);
      return caps.ok ? caps.value.filters : null;
    },
    tempRoot: dir,
    ...extra,
  });
}

async function project(file: string, inS = 0, outS?: number): Promise<Project> {
  let p = createProject({ initialTracks: 'default', name: 'fala' });
  const probed = unwrap(await runFfprobe(file, { executable: FFPROBE }));
  const assetId = crypto.randomUUID();
  p = unwrap(addAsset(p, mediaAssetFromProbe(assetId, file, probed)));
  p = unwrap(
    insertClip(p, {
      trackId: p.tracks.find((t) => t.kind === (probed.kind === 'video' ? 'video' : 'audio'))!.id,
      assetId,
      timelineStartUs: 0,
      clipId: CLIP,
    }),
  );
  return {
    ...p,
    clips: p.clips.map((c) => ({
      ...c,
      sourceInUs: inS * S,
      sourceOutUs: outS === undefined ? c.sourceOutUs : outS * S,
    })),
  };
}

const words = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

function distance(a: string[], b: string[]) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  a.forEach((x, i) => {
    const cur = [i + 1];
    b.forEach((y, j) =>
      cur.push(Math.min(prev[j + 1]! + 1, cur[j]! + 1, prev[j]! + (x === y ? 0 : 1))),
    );
    prev = cur;
  });
  return prev[b.length]!;
}

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(path.join(tmpdir(), 'claro fala ç-'));
  modelDir = path.join(dir, 'modelos');
  await mkdir(modelDir);
  if (MODEL && process.platform === 'win32') {
    await copyFile(MODEL, path.join(modelDir, ASR_MODEL_FILE));
    speech = path.join(dir, 'voz com espaço.wav');
    const ps =
      'Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;' +
      `$s.SelectVoice('Microsoft Maria Desktop');$s.SetOutputToWaveFile('${speech}');` +
      `$s.Speak('${REFERENCE}');$s.Dispose()`;
    spawnSync('powershell', ['-NoProfile', '-Command', ps], { shell: false });
  }
}, 120_000);

afterAll(async () => {
  if (REPORT) await writeFile(REPORT, JSON.stringify(report, null, 2));
  if (dir) await rm(dir, { recursive: true, force: true });
});

const tempLeft = async () => (await readdir(dir)).filter((n) => n.startsWith('claro-asr-'));

describe.runIf(available)('validações do serviço', () => {
  const tone = () => path.join(dir, 'tom.wav');
  beforeAll(() => {
    spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', tone()], {
      shell: false,
    });
  });

  it('modelo ausente ou com hash errado é recusado', async () => {
    const wrong = path.join(dir, 'modelo-falso');
    await mkdir(wrong);
    await writeFile(path.join(wrong, ASR_MODEL_FILE), 'falso');
    const s = service({ modelDirs: [wrong] });
    expect((await s.environment()).modelInstalled).toBe(false);
    expect(
      await s.start({ project: await project(tone()), clipId: CLIP, language: 'pt' }),
    ).toMatchObject({
      error: { code: 'TRANSCRIBE_MODEL_MISSING' },
    });
    expect(s.getStatus().state).toBe('failed');
  });

  it('recusa mídia não autorizada, idioma inválido, FFmpeg sem filtro e trecho longo', async () => {
    const p = await project(tone());
    expect(
      await service({ isAuthorized: () => false }).start({
        project: p,
        clipId: CLIP,
        language: 'pt',
      }),
    ).toMatchObject({
      error: { code: 'TRANSCRIBE_NOT_AUTHORIZED' },
    });
    expect(await service().start({ project: p, clipId: CLIP, language: "pt';x" })).toMatchObject({
      error: { code: 'TRANSCRIBE_LANGUAGE' },
    });
    expect(
      await service({ filters: async () => new Set() }).start({
        project: p,
        clipId: CLIP,
        language: 'pt',
      }),
    ).toMatchObject({
      error: { code: 'TRANSCRIBE_ENGINE_MISSING' },
    });
    const long = {
      ...p,
      assets: p.assets.map((a) => ({ ...a, durationUs: 7200 * S })),
      clips: p.clips.map((c) => ({ ...c, sourceOutUs: 1801 * S })),
    };
    expect(await service().start({ project: long, clipId: CLIP, language: 'pt' })).toMatchObject({
      error: { code: 'TRANSCRIBE_TOO_LONG' },
    });
  });

  it('clipe sem áudio é recusado antes de iniciar o motor', async () => {
    const p = await project(tone());
    const silent = { ...p, assets: p.assets.map((a) => ({ ...a, audio: false })) };
    expect(await service().start({ project: silent, clipId: CLIP, language: 'pt' })).toMatchObject({
      error: { code: 'TRANSCRIBE_NO_AUDIO' },
    });
  });
});

describe.runIf(available && MODEL)('transcrição real', () => {
  it('voz conhecida em pt-BR: tempos válidos e erro medido', async () => {
    const t = performance.now();
    const result = unwrap(
      await service().start({ project: await project(speech), clipId: CLIP, language: 'pt' }),
    );
    report.synthSeconds = (performance.now() - t) / 1000;
    const ref = words(REFERENCE);
    const hyp = words(transcriptText(result));
    report.synthWer = distance(ref, hyp) / ref.length;
    report.synthText = transcriptText(result);
    expect(report.synthWer as number).toBeLessThan(0.15);
    expect(transcriptText(result)).toMatch(/[áéíãçê]/);
    let previous = 0;
    for (const s of result.segments) {
      expect(s.endUs).toBeGreaterThan(s.startUs);
      expect(s.startUs).toBeGreaterThanOrEqual(previous);
      expect(Number.isSafeInteger(s.startUs)).toBe(true);
      previous = s.endUs;
    }
    expect(await tempLeft()).toEqual([]);
  }, 120_000);

  it('respeita o trecho: tempos ficam na base da mídia', async () => {
    const result = unwrap(
      await service().start({ project: await project(speech, 3, 9), clipId: CLIP, language: 'pt' }),
    );
    expect(result).toMatchObject({ rangeStartUs: 3 * S, rangeEndUs: 9 * S });
    for (const s of result.segments) {
      expect(s.startUs).toBeGreaterThanOrEqual(3 * S);
      expect(s.endUs).toBeLessThanOrEqual(9 * S);
    }
  }, 120_000);

  it('cancelar interrompe, limpa o temporário e permite tentar de novo', async () => {
    const s = service();
    const p = await project(speech);
    const running = s.start({ project: p, clipId: CLIP, language: 'pt' });
    await expect.poll(() => s.getStatus().state, { timeout: 15_000 }).toBe('transcribing');
    expect(await s.start({ project: p, clipId: CLIP, language: 'pt' })).toMatchObject({
      error: { code: 'TRANSCRIBE_BUSY' },
    });
    expect(s.cancel()).toBe(true);
    expect(await running).toMatchObject({ error: { code: 'TRANSCRIBE_CANCELED' } });
    expect(s.getStatus().state).toBe('canceled');
    expect(await tempLeft()).toEqual([]);
    expect((await s.start({ project: p, clipId: CLIP, language: 'pt' })).ok).toBe(true);
  }, 120_000);

  it.runIf(VIDEO)(
    'fala humana real: produz texto sem tocar no arquivo',
    async () => {
      const before = await sha256File(VIDEO!);
      const t = performance.now();
      const result = unwrap(
        await service().start({ project: await project(VIDEO!), clipId: CLIP, language: 'pt' }),
      );
      report.humanSeconds = (performance.now() - t) / 1000;
      report.humanSegments = result.segments.length;
      expect(result.segments.length).toBeGreaterThan(10);
      expect(await sha256File(VIDEO!)).toBe(before);
    },
    180_000,
  );
});
