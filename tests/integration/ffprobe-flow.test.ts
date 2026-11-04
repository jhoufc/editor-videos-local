/**
 * Integração com FFprobe/FFmpeg reais. Gera mídia sintética com FFmpeg e
 * percorre o fluxo: importar → inspecionar → inserir → salvar → reabrir.
 * É pulado (e reportado) se ffmpeg/ffprobe não estiverem disponíveis.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFfprobe } from '../../src/adapters/ffmpeg/ffprobe';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { atomicWriteFile, isRegularFile } from '../../src/main/files';
import { createHandlers, type HandlerDeps } from '../../src/main/ipc-handlers';
import { IPC_CHANNELS, type OpenProjectResult, type ProbedMedia } from '../../src/shared/ipc';
import { mediaAssetFromProbe } from '../../src/shared/media';
import type { Result } from '../../src/shared/result';

const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const available =
  spawnSync(FFPROBE, ['-version'], { shell: false }).status === 0 &&
  spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;

if (!available) console.warn('[ffprobe-flow] FFmpeg/FFprobe indisponíveis: integração pulada.');

const sha256 = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

describe.skipIf(!available)('fluxo real com FFprobe', () => {
  let dir: string;
  let video: string;
  let audio: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'claro-ffprobe-'));
    video = path.join(dir, 'teste video.mp4');
    audio = path.join(dir, 'tom.wav');
    const gen = (args: string[]) => {
      const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args], { shell: false });
      if (r.status !== 0) throw new Error(`ffmpeg falhou: ${r.stderr.toString()}`);
    };
    gen([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=25:duration=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      video,
    ]);
    gen(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', audio]);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const probe = (file: string) => runFfprobe(file, { executable: FFPROBE });

  it('retorna metadados reais de vídeo (CA-001)', async () => {
    const result = await probe(video);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      kind: 'video',
      width: 320,
      height: 240,
      audio: true,
      fps: { num: 25, den: 1 },
    });
    expect(Math.abs(result.value.durationUs - 2_000_000)).toBeLessThan(100_000);
  });

  it('retorna metadados reais de áudio', async () => {
    const result = await probe(audio);
    expect(result).toMatchObject({ ok: true, value: { kind: 'audio', audio: true } });
  });

  it('arquivo inválido gera erro compreensível', async () => {
    const fake = path.join(dir, 'falso.mp4');
    await writeFile(fake, 'isto não é vídeo');
    expect(await probe(fake)).toMatchObject({ ok: false, error: { code: 'MEDIA_UNREADABLE' } });
  });

  it('executável ausente gera FFPROBE_NOT_FOUND', async () => {
    const result = await runFfprobe(video, {
      executable: path.join(dir, 'nao-existe-ffprobe.exe'),
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'FFPROBE_NOT_FOUND' } });
  });

  it('cria, salva e reabre o projeto sem perda e sem alterar a fonte (CA-007, CA-011)', async () => {
    const hashBefore = await sha256(video);
    const mtimeBefore = (await stat(video)).mtimeMs;
    const projectFile = path.join(dir, 'meu projeto.clarocut');

    const deps: HandlerDeps = {
      showOpenMediaDialog: async () => video,
      showOpenProjectDialog: async () => projectFile,
      showSaveProjectDialog: async () => projectFile,
      isRegularFile,
      fileSize: async (f) => (await stat(f)).size,
      readTextFile: (f) => readFile(f, 'utf8'),
      atomicWriteFile,
      probe,
    };
    const handlers = createHandlers(deps);

    const opened = await handlers[IPC_CHANNELS.openMedia]();
    expect(opened).toEqual({ ok: true, value: { path: video } });
    const probed = (await handlers[IPC_CHANNELS.probeMedia](video)) as Result<ProbedMedia>;
    if (!probed.ok) throw new Error(probed.error.message);

    let project: Project = createProject({ initialTracks: 'default', name: 'Integração' });
    const added = addAsset(project, mediaAssetFromProbe(crypto.randomUUID(), video, probed.value));
    if (!added.ok) throw new Error(added.error.message);
    const inserted = insertClip(added.value, {
      trackId: added.value.tracks[0]!.id,
      assetId: added.value.assets[0]!.id,
      timelineStartUs: 0,
    });
    if (!inserted.ok) throw new Error(inserted.error.message);
    project = inserted.value;

    expect(await handlers[IPC_CHANNELS.saveProject]({ project, saveAs: false })).toEqual({
      ok: true,
      value: { fileName: 'meu projeto.clarocut' },
    });

    const reopened = (await createHandlers(deps)[
      IPC_CHANNELS.openProject
    ]()) as Result<OpenProjectResult>;
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.missingAssetIds).toEqual([]);
    expect(reopened.value.project).toEqual(project);

    expect(await sha256(video)).toBe(hashBefore);
    expect((await stat(video)).mtimeMs).toBe(mtimeBefore);
  });
});
