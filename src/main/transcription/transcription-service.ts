/**
 * Serviço de transcrição (CARTA 007, T3, T6): uma tarefa por vez, em processo FFmpeg separado,
 * sem shell. Revalida projeto e mídia no principal. A fala nunca entra em logs nem sai do
 * computador; o temporário é removido sempre.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseSilences,
  parseWhisperOutput,
  trimToSpeech,
  whisperArgs,
  type AsrSegment,
} from '../../adapters/asr/whisper-ffmpeg';
import { randomId, type Clip, type MediaAsset, type Project } from '../../domain/project';
import { projectFromUnknown } from '../../domain/serialization';
import type { Transcript } from '../../domain/speech';
import { fail, ok, type Result } from '../../shared/result';
import {
  ASR_MODEL_FILE,
  ASR_MODEL_ID,
  ASR_MODEL_SHA256,
  IDLE_TRANSCRIPTION,
  isTranscriptionActive,
  MAX_TRANSCRIPTION_US,
  TRANSCRIPTION_LANGUAGES,
  type TranscriptionEnvironment,
  type TranscriptionState,
  type TranscriptionStatus,
} from '../../shared/transcription';
import { log } from '../logger';
import { sha256File } from '../matting/matte-cache';

const STDERR_LIMIT = 4 * 1024 * 1024;
const KILL_GRACE_MS = 3_000;

export interface TranscriptionDeps {
  ffmpeg: string;
  /** Pastas em que o modelo pode estar, em ordem. */
  modelDirs: string[];
  isAuthorized(filePath: string): boolean;
  filters(): Promise<Set<string> | null>;
  onStatus?(status: TranscriptionStatus): void;
  tempRoot?: string;
  newId?: () => string;
  now?: () => Date;
}

export class TranscriptionService {
  private status: TranscriptionStatus = IDLE_TRANSCRIPTION;
  private child: ChildProcess | null = null;
  private canceled = false;
  private verified: { path: string; size: number; mtimeMs: number } | null = null;

  constructor(private readonly deps: TranscriptionDeps) {}

  getStatus = () => this.status;

  private set(state: TranscriptionState, patch: Partial<TranscriptionStatus> = {}) {
    this.status = { ...this.status, ...patch, state };
    this.deps.onStatus?.(this.status);
  }

  private failWith<T>(code: string, message: string): Result<T> {
    log('warn', 'transcription_failed', { code });
    this.set('failed', { message });
    return fail(code, message);
  }

  /** Só o arquivo com o hash oficial conta como modelo instalado. */
  private async findModel(): Promise<string | null> {
    for (const dir of this.deps.modelDirs) {
      const candidate = path.join(dir, ASR_MODEL_FILE);
      const info = await stat(candidate).catch(() => null);
      if (!info) continue;
      const known = this.verified;
      if (known?.path === candidate && known.size === info.size && known.mtimeMs === info.mtimeMs) {
        return candidate;
      }
      if ((await sha256File(candidate)) === ASR_MODEL_SHA256) {
        this.verified = { path: candidate, size: info.size, mtimeMs: info.mtimeMs };
        return candidate;
      }
    }
    return null;
  }

  async environment(): Promise<TranscriptionEnvironment> {
    const filters = await this.deps.filters();
    return {
      modelInstalled: (await this.findModel()) !== null,
      engineAvailable: Boolean(filters?.has('whisper') && filters.has('silencedetect')),
    };
  }

  cancel(): boolean {
    if (!isTranscriptionActive(this.status.state)) return false;
    this.canceled = true;
    const child = this.child;
    if (child && child.exitCode === null) {
      child.kill();
      const force = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS);
      child.once('close', () => clearTimeout(force));
    }
    return true;
  }

  private validate(project: Project, clipId: string): Result<{ clip: Clip; asset: MediaAsset }> {
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return fail('CLIP_NOT_FOUND', 'Clipe não encontrado.');
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.status !== 'ready') {
      return fail('TRANSCRIBE_MEDIA_MISSING', 'A mídia deste clipe está ausente. Religue-a antes.');
    }
    if (!asset.audio) return fail('TRANSCRIBE_NO_AUDIO', 'Este clipe não tem áudio.');
    if (clip.sourceOutUs - clip.sourceInUs > MAX_TRANSCRIPTION_US) {
      return fail('TRANSCRIBE_TOO_LONG', 'Transcreva trechos de até 30 minutos por vez.');
    }
    return ok({ clip, asset });
  }

  async start(request: {
    project: unknown;
    clipId: string;
    language: string;
  }): Promise<Result<Transcript>> {
    if (isTranscriptionActive(this.status.state)) {
      return fail('TRANSCRIBE_BUSY', 'Já há uma transcrição em andamento.');
    }
    this.canceled = false;
    this.status = { ...IDLE_TRANSCRIPTION, clipId: request.clipId };
    this.set('preparing', { message: 'Preparando o áudio…' });
    let tempDir: string | null = null;
    try {
      if (!TRANSCRIPTION_LANGUAGES.some((l) => l.id === request.language)) {
        return this.failWith('TRANSCRIBE_LANGUAGE', 'Idioma não suportado.');
      }
      const project = projectFromUnknown(request.project);
      if (!project.ok) return this.failWith(project.error.code, project.error.message);
      const valid = this.validate(project.value, request.clipId);
      if (!valid.ok) return this.failWith(valid.error.code, valid.error.message);
      const { clip, asset } = valid.value;
      if (!this.deps.isAuthorized(asset.path)) {
        return this.failWith('TRANSCRIBE_NOT_AUTHORIZED', 'Mídia não autorizada nesta sessão.');
      }
      const env = await this.environment();
      if (!env.engineAvailable) {
        return this.failWith(
          'TRANSCRIBE_ENGINE_MISSING',
          'O FFmpeg instalado não tem o filtro whisper. Use a compilação "full" (winget install Gyan.FFmpeg).',
        );
      }
      this.set('loading-model', { message: 'Carregando o modelo…' });
      const model = await this.findModel();
      if (!model) {
        return this.failWith(
          'TRANSCRIBE_MODEL_MISSING',
          'Modelo de fala ausente ou inválido. Rode "npm run setup:model".',
        );
      }
      tempDir = await mkdtemp(path.join(this.deps.tempRoot ?? os.tmpdir(), 'claro-asr-'));
      const destination = path.join(tempDir, 'fala.json');
      const durationUs = clip.sourceOutUs - clip.sourceInUs;
      this.set('transcribing', { message: 'Transcrevendo…' });
      const stderr = await this.run(
        whisperArgs({
          input: asset.path,
          modelFile: path.basename(model),
          destination,
          startUs: clip.sourceInUs,
          durationUs,
          language: request.language,
        }),
        path.dirname(model),
      );
      if (this.canceled) {
        this.set('canceled', { message: 'Transcrição cancelada.' });
        return fail('TRANSCRIBE_CANCELED', 'Transcrição cancelada.');
      }
      if (!stderr.ok) return this.failWith(stderr.error.code, stderr.error.message);

      this.set('finalizing', { message: 'Organizando o texto…' });
      const content = await readFile(destination, 'utf8').catch(() => '');
      const segments = trimToSpeech(
        parseWhisperOutput(content, durationUs),
        parseSilences(stderr.value),
      );
      const transcript = this.toTranscript(segments, clip, asset, request.language);
      this.set('completed', {
        message: segments.length > 0 ? 'Transcrição concluída.' : 'Nenhuma fala encontrada.',
      });
      log('info', 'transcription_completed', { segments: segments.length });
      return ok(transcript);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
      return this.failWith('TRANSCRIBE_FAILED', `Falha inesperada na transcrição (${code}).`);
    } finally {
      this.child = null;
      if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private toTranscript(
    segments: AsrSegment[],
    clip: Clip,
    asset: MediaAsset,
    language: string,
  ): Transcript {
    const newId = this.deps.newId ?? randomId;
    const stamp = (this.deps.now?.() ?? new Date()).toISOString();
    return {
      id: newId(),
      assetId: asset.id,
      clipId: clip.id,
      language,
      modelId: ASR_MODEL_ID,
      rangeStartUs: clip.sourceInUs,
      rangeEndUs: clip.sourceOutUs,
      // Do trecho extraído para o tempo da mídia: a única conversão, em µs inteiros.
      segments: segments.map((s) => ({
        id: newId(),
        startUs: clip.sourceInUs + s.startUs,
        endUs: clip.sourceInUs + s.endUs,
        text: s.text,
        edited: false,
      })),
      createdAt: stamp,
      updatedAt: stamp,
    };
  }

  private run(args: string[], cwd: string): Promise<Result<string>> {
    return new Promise((resolve) => {
      const child = spawn(this.deps.ffmpeg, args, { shell: false, windowsHide: true, cwd });
      this.child = child;
      try {
        if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Sem permissão para mudar a prioridade: segue com a padrão.
      }
      let stderr = '';
      child.stdout?.resume();
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (text: string) => {
        stderr = (stderr + text).slice(-STDERR_LIMIT);
      });
      child.once('error', () => {
        resolve(fail('TRANSCRIBE_SPAWN', 'Não foi possível iniciar o FFmpeg.'));
      });
      child.once('close', (code) => {
        if (code === 0) return resolve(ok(stderr));
        const memory = /cannot allocate|out of memory/i.test(stderr);
        resolve(
          fail(
            memory ? 'TRANSCRIBE_MEMORY' : 'TRANSCRIBE_ENGINE_FAILED',
            memory
              ? 'Faltou memória para transcrever. Feche outros programas ou use um trecho menor.'
              : 'O mecanismo de transcrição falhou neste arquivo.',
          ),
        );
      });
    });
  }
}
