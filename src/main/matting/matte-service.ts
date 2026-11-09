/**
 * Serviço de remoção de fundo (CARTA 006, T12): uma tarefa por vez. Revalida tudo no principal,
 * inicia o worker com argumentos próprios (sem shell), publica só resultado conferido e nunca
 * escreve fora do cache.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFile, mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { matteEligibility } from '../../domain/background-removal';
import {
  matteDownsampleRatio,
  matteFrameSize,
  MATTE_MODEL_ID,
  MATTE_PIPELINE_VERSION,
  type ClipMatte,
} from '../../domain/matte';
import { projectFromUnknown } from '../../domain/serialization';
import {
  IDLE_MATTE_STATUS,
  isMatteActive,
  MATTE_MODEL_FILE,
  MATTE_MODEL_SHA256,
  type MatteEnvironment,
  type MatteState,
  type MatteStatus,
} from '../../shared/matte';
import { fail, ok, type Result } from '../../shared/result';
import { runTool } from '../export/ffmpeg-tools';
import { log } from '../logger';
import {
  MatteCache,
  matteResultId,
  mediaFingerprint,
  sha256File,
  type MatteIdentity,
} from './matte-cache';
import type { WorkerJob } from './matte-worker';

const KILL_GRACE_MS = 3_000;
const PROBE_TIMEOUT_MS = 60_000;
/** Margem de disco: VP9 com alfa ficou em ~0,25 MB/s em 576×1024; usa folga ampla. */
const ESTIMATED_BYTES_PER_FRAME = 200_000;
const REQUIRED_CODEC = 'libvpx-vp9';

const WORKER_ERRORS: Record<string, string> = {
  MATTE_MEMORY: 'Faltou memória para processar. Feche outros programas ou use um trecho menor.',
  MATTE_NO_SPACE: 'Faltou espaço em disco para gravar o resultado.',
  MATTE_DECODE_FAILED: 'Não foi possível decodificar este trecho da mídia.',
  MATTE_ENCODE_FAILED: 'Não foi possível gravar o resultado do processamento.',
};

export interface MatteServiceDeps {
  ffmpeg: string;
  ffprobe: string;
  /** Executável que roda o worker (Electron em modo Node, ou node nos testes). */
  workerRuntime: string;
  workerScript: string;
  modelsDir: string;
  /** `models/` do repositório, preenchido pelo `npm install` (D-090). Consultado depois. */
  repoModelsDir?: string;
  cache: MatteCache;
  /** Mídia autorizada nesta sessão? */
  isAuthorized(filePath: string): boolean;
  /** Decodificadores/codificadores do FFmpeg local. */
  capabilities(): Promise<{ encoders: Set<string>; decoders: Set<string> } | null>;
  onStatus?(status: MatteStatus): void;
  freeBytes?(dir: string): Promise<number | null>;
}

const defaultFreeBytes = async (dir: string) => {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
};

export class MatteService {
  private status: MatteStatus = IDLE_MATTE_STATUS;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private canceled = false;
  private verifiedModel: { path: string; size: number; mtimeMs: number } | null = null;

  constructor(private readonly deps: MatteServiceDeps) {}

  getStatus = () => this.status;

  private get modelPath() {
    return path.join(this.deps.modelsDir, MATTE_MODEL_FILE);
  }

  private set(state: MatteState, patch: Partial<MatteStatus> = {}) {
    this.status = { ...this.status, ...patch, state };
    this.deps.onStatus?.(this.status);
  }

  /** Primeiro arquivo com o hash oficial; arquivo diferente nunca é usado. */
  private async modelReady(): Promise<boolean> {
    const { repoModelsDir } = this.deps;
    const candidates = [this.modelPath];
    if (repoModelsDir) candidates.push(path.join(repoModelsDir, MATTE_MODEL_FILE));
    for (const candidate of candidates) {
      const info = await stat(candidate).catch(() => null);
      if (!info) continue;
      const known = this.verifiedModel;
      if (known?.path === candidate && known.size === info.size && known.mtimeMs === info.mtimeMs) {
        return true;
      }
      if ((await sha256File(candidate)) === MATTE_MODEL_SHA256) {
        this.verifiedModel = { path: candidate, size: info.size, mtimeMs: info.mtimeMs };
        return true;
      }
    }
    this.verifiedModel = null;
    return false;
  }

  async environment(): Promise<MatteEnvironment> {
    const caps = await this.deps.capabilities();
    return {
      modelInstalled: await this.modelReady(),
      codecsAvailable: Boolean(
        caps?.encoders.has(REQUIRED_CODEC) && caps.decoders.has(REQUIRED_CODEC),
      ),
      runtimeAvailable: await stat(this.deps.workerScript).then(
        () => true,
        () => false,
      ),
    };
  }

  /** Instala os pesos escolhidos pelo usuário, só se o hash for o esperado. */
  async installModel(source: string): Promise<Result<boolean>> {
    if ((await sha256File(source)) !== MATTE_MODEL_SHA256) {
      return fail(
        'MATTE_MODEL_INVALID',
        'Este arquivo não é o modelo esperado (SHA-256 diferente). Nada foi instalado.',
      );
    }
    await mkdir(this.deps.modelsDir, { recursive: true });
    const temp = `${this.modelPath}.tmp`;
    await copyFile(source, temp);
    await rename(temp, this.modelPath);
    this.verifiedModel = null;
    return ok(true);
  }

  /** Caminho verificado de um resultado, para a prévia e a exportação. */
  async resolve(resultId: string, assetPath: string): Promise<Result<string>> {
    const fingerprint = await mediaFingerprint(assetPath).catch(() => null);
    if (!fingerprint) return fail('MATTE_MEDIA_MISSING', 'A mídia original não está acessível.');
    return this.deps.cache.verify(resultId, fingerprint);
  }

  cancel(): boolean {
    if (!isMatteActive(this.status.state)) return false;
    this.canceled = true;
    const worker = this.worker;
    if (worker && worker.exitCode === null) {
      worker.stdin.write('cancel\n', () => undefined);
      const force = setTimeout(() => {
        if (worker.exitCode === null) worker.kill();
      }, KILL_GRACE_MS);
      worker.once('close', () => clearTimeout(force));
    }
    return true;
  }

  private failWith<T>(code: string, message: string): Result<T> {
    log('warn', 'matte_failed', { code });
    this.set('failed', { message, percent: null });
    return fail(code, message);
  }

  /** Tamanho de exibição real: o projeto só guarda as dimensões codificadas. */
  private async displaySize(input: string, width: number, height: number) {
    const probe = await runTool(this.deps.ffprobe, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=sample_aspect_ratio:stream_side_data=rotation',
      '-of', 'json', input,
    ], PROBE_TIMEOUT_MS); // prettier-ignore
    let rotation = 0;
    let sar = 1;
    try {
      const stream = (
        JSON.parse(probe.stdout) as {
          streams?: {
            sample_aspect_ratio?: string;
            side_data_list?: { rotation?: number }[];
          }[];
        }
      ).streams?.[0];
      rotation = stream?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
      const [n, d] = (stream?.sample_aspect_ratio ?? '1:1').split(':').map(Number);
      if (n && d) sar = n / d;
    } catch {
      // Sem metadados: assume sem rotação e pixels quadrados.
    }
    return matteFrameSize(width, height, rotation, sar);
  }

  async start(request: { project: unknown; clipId: string }): Promise<Result<ClipMatte>> {
    if (isMatteActive(this.status.state)) {
      return fail('MATTE_BUSY', 'Já há um processamento em andamento.');
    }
    this.canceled = false;
    this.status = { ...IDLE_MATTE_STATUS, clipId: request.clipId };
    this.set('validating', { message: 'Validando o clipe…' });

    let stagingDir: string | null = null;
    try {
      const project = projectFromUnknown(request.project);
      if (!project.ok) return this.failWith(project.error.code, project.error.message);
      const range = matteEligibility(project.value, request.clipId);
      if (!range.ok) return this.failWith(range.error.code, range.error.message);
      const job = range.value;
      const input = job.asset.path;
      if (!this.deps.isAuthorized(input)) {
        return this.failWith('MATTE_NOT_AUTHORIZED', 'Mídia não autorizada nesta sessão.');
      }
      const env = await this.environment();
      if (!env.modelInstalled) {
        return this.failWith('MATTE_MODEL_MISSING', 'Modelo de IA ausente ou inválido.');
      }
      if (!env.codecsAvailable) {
        return this.failWith(
          'MATTE_CODEC_MISSING',
          'O FFmpeg instalado não tem suporte a VP9 (libvpx-vp9), necessário para a transparência.',
        );
      }
      if (!env.runtimeAvailable) {
        return this.failWith('MATTE_WORKER_MISSING', 'O processador de IA não foi encontrado.');
      }
      const fingerprint = await mediaFingerprint(input).catch(() => null);
      if (!fingerprint) {
        return this.failWith('MATTE_MEDIA_MISSING', 'A mídia original não está acessível.');
      }
      const { width, height } = await this.displaySize(
        input,
        job.asset.width ?? 0,
        job.asset.height ?? 0,
      );
      const identity: MatteIdentity = {
        fingerprint,
        rangeStartUs: job.rangeStartUs,
        rangeEndUs: job.rangeEndUs,
        fps: job.fps,
        width,
        height,
        downsampleRatio: matteDownsampleRatio(width, height),
        modelSha256: MATTE_MODEL_SHA256,
        pipelineVersion: MATTE_PIPELINE_VERSION,
      };
      const resultId = matteResultId(identity);
      const matte: ClipMatte = {
        enabled: true,
        resultId,
        modelId: MATTE_MODEL_ID,
        pipelineVersion: MATTE_PIPELINE_VERSION,
        rangeStartUs: job.rangeStartUs,
        rangeEndUs: job.rangeEndUs,
      };

      const cached = await this.deps.cache.verify(resultId, fingerprint);
      if (cached.ok) {
        this.set('completed', { message: 'Resultado reaproveitado do cache.', percent: null });
        return ok(matte);
      }

      this.set('preparing', { framesTotal: job.frames, message: 'Preparando o processamento…' });
      const staging = await this.deps.cache.createStaging();
      stagingDir = staging.dir;
      const free = await (this.deps.freeBytes ?? defaultFreeBytes)(stagingDir);
      const needed = job.frames * ESTIMATED_BYTES_PER_FRAME;
      if (free !== null && free < needed) {
        return this.failWith(
          'MATTE_NO_SPACE',
          `Espaço insuficiente (livre ${(free / 1e6).toFixed(0)} MB; estimado ${(needed / 1e6).toFixed(0)} MB).`,
        );
      }

      const worked = await this.runWorker({
        ffmpeg: this.deps.ffmpeg,
        model: this.verifiedModel?.path ?? this.modelPath,
        input,
        output: staging.video,
        startUs: job.rangeStartUs,
        durationUs: job.rangeEndUs - job.rangeStartUs,
        fps: job.fps,
        width,
        height,
        downsampleRatio: identity.downsampleRatio,
      });
      if (this.canceled) {
        this.set('canceled', { message: 'Processamento cancelado.', percent: null });
        return fail('MATTE_CANCELED', 'Processamento cancelado.');
      }
      if (!worked.ok) return this.failWith(worked.error.code, worked.error.message);

      this.set('finalizing', { percent: null, message: 'Conferindo o resultado…' });
      const frames = worked.value;
      if (Math.abs(frames - job.frames) > Math.max(2, job.fps)) {
        return this.failWith(
          'MATTE_FRAMES_MISMATCH',
          `Resultado com ${frames} quadros; esperado ${job.frames}.`,
        );
      }
      const check = await this.countFrames(staging.video);
      if (check !== frames) {
        return this.failWith('MATTE_OUTPUT_INVALID', 'O arquivo gerado não passou na verificação.');
      }
      const info = await stat(staging.video);
      await this.deps.cache.publish(resultId, staging.dir, {
        identity,
        frames,
        bytes: info.size,
        sha256: await sha256File(staging.video),
      });
      stagingDir = null;
      this.set('completed', { message: 'Fundo removido.', percent: null });
      log('info', 'matte_completed', { frames });
      return ok(matte);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
      return this.failWith('MATTE_FAILED', `Falha inesperada no processamento (${code}).`);
    } finally {
      this.worker = null;
      if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async countFrames(file: string): Promise<number> {
    const probe = await runTool(this.deps.ffprobe, [
      '-v', 'error', '-count_packets', '-select_streams', 'v:0',
      '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file,
    ], PROBE_TIMEOUT_MS); // prettier-ignore
    return Number.parseInt(probe.stdout.trim(), 10);
  }

  private runWorker(job: WorkerJob): Promise<Result<number>> {
    return new Promise((resolve) => {
      const worker = spawn(this.deps.workerRuntime, [this.deps.workerScript], {
        shell: false,
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      this.worker = worker;
      this.set('processing', { percent: 0, framesDone: 0, message: 'Carregando o modelo…' });
      let buffered = '';
      let frames: number | null = null;
      let errorCode: string | null = null;
      worker.stdout.setEncoding('utf8');
      worker.stdout.on('data', (text: string) => {
        buffered += text;
        for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
          const line = buffered.slice(0, at);
          buffered = buffered.slice(at + 1);
          let message: { type?: string; frames?: number; code?: string };
          try {
            message = JSON.parse(line) as typeof message;
          } catch {
            continue;
          }
          if (message.type === 'progress' && typeof message.frames === 'number') {
            const total = this.status.framesTotal;
            const done = Math.min(message.frames, total);
            this.set('processing', {
              framesDone: done,
              percent: total > 0 ? Math.min(99.9, Math.round((done / total) * 1000) / 10) : null,
              message: null,
            });
          } else if (message.type === 'done' && typeof message.frames === 'number') {
            frames = message.frames;
          } else if (message.type === 'error') {
            errorCode = String(message.code);
          }
        }
      });
      worker.stderr.resume();
      worker.stdin.on('error', () => undefined);
      worker.once('error', () => {
        resolve(fail('MATTE_WORKER_FAILED', 'Não foi possível iniciar o processador de IA.'));
      });
      worker.once('close', () => {
        if (frames !== null) return resolve(ok(frames));
        const code = errorCode ?? 'MATTE_WORKER_CRASHED';
        resolve(
          fail(code, WORKER_ERRORS[code] ?? 'O processador de IA foi encerrado inesperadamente.'),
        );
      });
      worker.stdin.write(`${JSON.stringify(job)}\n`);
    });
  }
}
