/**
 * Serviço de exportação (processo main, D-048..D-051). Uma exportação por vez.
 *
 * validating → preparing → rendering → finalizing → completed | failed | canceled
 *
 * - Snapshot: o projeto recebido é validado e copiado; edições posteriores não o afetam.
 *   Mídias: tamanho+mtime são registrados na validação e conferidos antes de publicar;
 *   se mudarem, a exportação falha (não publica algo diferente do validado).
 * - Saída: FFmpeg grava num temporário no MESMO diretório do destino; só após
 *   FFprobe (streams, resolução, fps, quadros, duração) e decodificação de amostras o
 *   temporário é renomeado sobre o destino (rename atômico; se falhar, o anterior fica).
 * - Cancelamento: mata o processo da operação atual (TerminateProcess no Windows;
 *   força após 3 s), nunca publica, remove temporários.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, open, rename, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildRenderCommand, parseProgress } from '../../adapters/ffmpeg/render-command';
import { buildRenderPlan, type RenderPlan } from '../../domain/render-plan';
import { captionFont } from '../../domain/speech';
import { projectFromUnknown } from '../../domain/serialization';
import { US_PER_SECOND } from '../../domain/time';
import {
  canTransition,
  IDLE_STATUS,
  isActive,
  renderPercent,
  type ExportState,
  type ExportStatus,
} from '../../shared/export';
import type { ProbedMedia } from '../../shared/ipc';
import { fail, ok, type Result } from '../../shared/result';
import { pathKey, type FileAccess } from '../files';
import { log } from '../logger';
import {
  missingCapabilities,
  readCapabilities,
  runTool,
  validateOutputProbe,
  type Capabilities,
} from './ffmpeg-tools';

/** Estimativa conservadora de bytes/s para checar espaço (vídeo ~20 Mb/s + áudio). */
const ESTIMATED_BYTES_PER_SECOND = (20_000_000 + 192_000) / 8;
const KILL_GRACE_MS = 3_000;
const STDERR_LIMIT = 16_384;

export interface ExportDeps {
  ffmpeg: string;
  ffprobe: string;
  probeSource(filePath: string): Promise<Result<ProbedMedia>>;
  checkAccess(filePath: string): Promise<FileAccess>;
  /** Bytes livres no volume do diretório (null = desconhecido). */
  freeBytes?(dir: string): Promise<number | null>;
  /** Para testes: substitui a leitura das capacidades do FFmpeg. */
  capabilities?(): Promise<Result<Capabilities>>;
  onStatus?(status: ExportStatus): void;
  /** Diretório para arquivos auxiliares (filtergraph); padrão: temporário do SO. */
  scratchRoot?: string;
  /** Confere identidade e integridade de um resultado de remoção de fundo (T19). */
  resolveMatte?(resultId: string, assetPath: string): Promise<Result<string>>;
  /** Pasta das fontes do sistema; padrão: a do Windows. */
  fontDir?: string;
}

export interface ExportRequest {
  project: unknown;
  destination: string;
  replaceExisting: boolean;
  /** Caminhos que nunca podem ser destino (ex.: arquivo do projeto aberto). */
  protectedPaths?: string[];
}

export interface ExportResult {
  outputPath: string;
  durationUs: number;
  frames: number;
}

class Canceled extends Error {}

const defaultFreeBytes = async (dir: string): Promise<number | null> => {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
};

export class ExportService {
  private status: ExportStatus = IDLE_STATUS;
  private jobCounter = 0;
  private child: ChildProcess | null = null;
  private canceled = false;
  private caps: Capabilities | null = null;

  constructor(private readonly deps: ExportDeps) {}

  getStatus(): ExportStatus {
    return this.status;
  }

  private set(state: ExportState, patch: Partial<ExportStatus> = {}): void {
    if (state !== this.status.state && !canTransition(this.status.state, state)) {
      throw new Error(`Transição inválida ${this.status.state} → ${state}`);
    }
    this.status = { ...this.status, ...patch, state };
    this.deps.onStatus?.(this.status);
  }

  private progress(patch: Partial<ExportStatus>): void {
    this.status = { ...this.status, ...patch };
    this.deps.onStatus?.(this.status);
  }

  /** Cancela a exportação ATUAL (só o processo desta operação). */
  cancel(): boolean {
    if (!isActive(this.status.state)) return false;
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

  private checkCanceled(): void {
    if (this.canceled) throw new Canceled();
  }

  async start(request: ExportRequest): Promise<Result<ExportResult>> {
    if (isActive(this.status.state)) {
      return fail('EXPORT_BUSY', 'Já há uma exportação em andamento.');
    }
    this.canceled = false;
    const jobId = ++this.jobCounter;
    this.status = { ...IDLE_STATUS, state: this.status.state, jobId };
    this.set('validating', { percent: null, message: 'Validando projeto e mídias…' });

    let tempOutput: string | null = null;
    let scratch: string | null = null;
    try {
      // ---- validação ----
      const dest = request.destination;
      if (!path.isAbsolute(dest) || path.extname(dest).toLowerCase() !== '.mp4') {
        return this.failWith('EXPORT_DEST_INVALID', 'Destino inválido: escolha um arquivo .mp4.');
      }
      const snapshot = projectFromUnknown(request.project);
      if (!snapshot.ok) return this.failWith(snapshot.error.code, snapshot.error.message);
      const planResult = buildRenderPlan(structuredClone(snapshot.value));
      if (!planResult.ok) return this.failWith(planResult.error.code, planResult.error.message);
      const plan = planResult.value;
      this.progress({ totalUs: plan.durationUs });

      const destKey = pathKey(dest);
      const forbidden = [...plan.media.map((m) => m.path), ...(request.protectedPaths ?? [])];
      if (forbidden.some((p) => pathKey(p) === destKey)) {
        return this.failWith(
          'EXPORT_DEST_IS_SOURCE',
          'O destino não pode ser uma mídia de origem nem o arquivo do projeto.',
        );
      }
      const destExists = await stat(dest).then(
        () => true,
        () => false,
      );
      if (destExists && !request.replaceExisting) {
        return this.failWith(
          'EXPORT_DEST_EXISTS',
          'O arquivo de destino já existe. Confirme a substituição para continuar.',
        );
      }

      const caps = await this.capabilities();
      if (!caps.ok) return this.failWith(caps.error.code, caps.error.message);
      const missingCaps = missingCapabilities(caps.value);
      if (missingCaps.length > 0) {
        return this.failWith(
          'EXPORT_ENCODER_MISSING',
          `O FFmpeg instalado não tem o necessário para MP4 H.264/AAC: ${missingCaps.join(', ')}. Nenhum formato alternativo foi usado.`,
        );
      }
      const fingerprints = await this.validateMedia(plan, caps.value);
      if (!fingerprints.ok)
        return this.failWith(fingerprints.error.code, fingerprints.error.message);
      this.checkCanceled();

      // Destino: permissão de escrita (cria o temporário) e espaço livre estimado.
      const dir = path.dirname(dest);
      tempOutput = path.join(
        dir,
        `.${path.basename(dest, '.mp4')}.claro-export-${randomBytes(6).toString('hex')}.mp4`,
      );
      try {
        await (await open(tempOutput, 'wx')).close();
      } catch (e) {
        tempOutput = null;
        const code = (e as NodeJS.ErrnoException).code;
        return this.failWith(
          'EXPORT_DEST_NOT_WRITABLE',
          code === 'EACCES' || code === 'EPERM'
            ? 'Sem permissão para gravar na pasta de destino.'
            : 'Não foi possível criar o arquivo temporário na pasta de destino.',
        );
      }
      const needed = Math.ceil((plan.durationUs / US_PER_SECOND) * ESTIMATED_BYTES_PER_SECOND);
      const free = await (this.deps.freeBytes ?? defaultFreeBytes)(dir);
      if (free !== null && free < needed) {
        return this.failWith(
          'EXPORT_NO_SPACE',
          `Espaço insuficiente no destino (livre ${(free / 1e6).toFixed(0)} MB; estimado ${(needed / 1e6).toFixed(0)} MB).`,
        );
      }

      // ---- preparação ----
      this.set('preparing', { message: 'Preparando o plano de renderização…' });
      scratch = await mkdtemp(path.join(this.deps.scratchRoot ?? tmpdir(), 'claro-export-'));
      const assetPath = new Map(plan.media.map((m) => [m.assetId, m.path]));
      const mattePath = new Map<string, string>();
      for (const m of plan.mattes) {
        if (!this.deps.resolveMatte || !caps.value.decoders.has('libvpx-vp9')) {
          return this.failWith(
            'EXPORT_MATTE_UNAVAILABLE',
            'Este FFmpeg não lê o resultado de "Remover fundo" (falta libvpx-vp9).',
          );
        }
        const resolved = await this.deps.resolveMatte(m.resultId, m.path);
        if (!resolved.ok) {
          return this.failWith(
            'EXPORT_MATTE_INVALID',
            `${resolved.error.message} Ou desligue o efeito antes de exportar.`,
          );
        }
        mattePath.set(m.resultId, resolved.value);
      }
      const fontDir = this.deps.fontDir ?? path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts');
      if (plan.captions.length > 0) {
        if (!caps.value.filters.has('drawtext')) {
          return this.failWith(
            'EXPORT_CAPTIONS_UNAVAILABLE',
            'Este FFmpeg não desenha texto (falta o filtro drawtext).',
          );
        }
        for (const file of new Set(plan.captions.map((c) => captionFont(c.style.fontId).file))) {
          if ((await this.deps.checkAccess(path.join(fontDir, file))) !== 'ok') {
            return this.failWith(
              'EXPORT_FONT_MISSING',
              `A fonte "${file}" não está instalada neste computador. Escolha outra na legenda.`,
            );
          }
        }
      }
      const scratchDir = scratch;
      const command = buildRenderCommand(
        plan,
        (id) => assetPath.get(id)!,
        (id) => mattePath.get(id)!,
        {
          fontPathOf: (file) => path.join(fontDir, file),
          textPathOf: (name) => path.join(scratchDir, name),
        },
      );
      for (const file of command.textFiles) {
        await writeFile(path.join(scratchDir, file.name), file.content, 'utf8');
      }
      const graphFile = path.join(scratch, 'filtergraph.txt');
      await writeFile(graphFile, command.filterGraph, 'utf8');
      this.checkCanceled();

      // ---- renderização ----
      this.set('rendering', { percent: 0, renderedUs: 0, message: null });
      const args = [
        ...command.inputArgs,
        '-/filter_complex',
        graphFile,
        ...command.outputArgs(tempOutput),
      ];
      const render = await this.runRender(args, plan);
      this.checkCanceled();
      if (!render.ok) return this.failWith(render.error.code, render.error.message);

      // ---- finalização: verificação antes de publicar ----
      this.set('finalizing', { percent: null, message: 'Verificando o arquivo gerado…' });
      for (const m of plan.media) {
        const now = await stat(m.path).catch(() => null);
        const before = fingerprints.value.get(m.assetId)!;
        if (!now || now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
          return this.failWith(
            'EXPORT_SOURCE_CHANGED',
            `A mídia "${m.name}" foi alterada ou removida durante a exportação; o resultado não foi publicado.`,
          );
        }
      }
      const verified = await this.verifyOutput(tempOutput, plan);
      if (!verified.ok) return this.failWith(verified.error.code, verified.error.message);
      this.checkCanceled();

      try {
        await rename(tempOutput, dest);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? 'ERR';
        log('error', 'export_publish_failed', { code });
        return this.failWith(
          'EXPORT_PUBLISH_FAILED',
          code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
            ? 'Não foi possível gravar o arquivo final (destino em uso ou sem permissão). O arquivo anterior foi preservado.'
            : `Falha ao publicar o arquivo final (${code}). O arquivo anterior foi preservado.`,
        );
      }
      tempOutput = null;
      log('info', 'export_completed', { frames: verified.value.frames });
      this.set('completed', {
        percent: 100,
        renderedUs: plan.durationUs,
        message: null,
        outputName: path.basename(dest),
      });
      return ok({
        outputPath: dest,
        durationUs: verified.value.durationUs,
        frames: verified.value.frames,
      });
    } catch (error) {
      if (error instanceof Canceled || this.canceled) {
        this.set('canceled', {
          percent: null,
          message: 'Exportação cancelada. Nenhum arquivo foi publicado.',
        });
        return fail('EXPORT_CANCELED', 'Exportação cancelada.');
      }
      const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
      log('error', 'export_failed', { code });
      return this.failWith('EXPORT_INTERNAL', `Erro inesperado na exportação (${code}).`);
    } finally {
      this.child = null;
      if (tempOutput) await unlink(tempOutput).catch(() => undefined);
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private failWith<T>(code: string, message: string): Result<T> {
    if (this.canceled) {
      this.set('canceled', {
        percent: null,
        message: 'Exportação cancelada. Nenhum arquivo foi publicado.',
      });
      return fail('EXPORT_CANCELED', 'Exportação cancelada.');
    }
    log('warn', 'export_failed', { code });
    this.set('failed', { percent: null, message });
    return fail(code, message);
  }

  private async capabilities(): Promise<Result<Capabilities>> {
    if (this.deps.capabilities) return this.deps.capabilities();
    if (this.caps) return ok(this.caps);
    const result = await readCapabilities(this.deps.ffmpeg);
    if (result.ok) this.caps = result.value;
    return result;
  }

  /** Arquivo existe, legível, com os streams necessários e decodificáveis pelo FFmpeg. */
  private async validateMedia(
    plan: RenderPlan,
    caps: Capabilities,
  ): Promise<Result<Map<string, { size: number; mtimeMs: number }>>> {
    const fingerprints = new Map<string, { size: number; mtimeMs: number }>();
    for (const m of plan.media) {
      const access = await this.deps.checkAccess(m.path);
      if (access === 'permission') {
        return fail('EXPORT_MEDIA_PERMISSION', `Sem permissão para ler "${m.name}".`);
      }
      if (access !== 'ok') {
        return fail(
          'EXPORT_MEDIA_MISSING',
          `Mídia necessária ausente: "${m.name}". Religue em Mídias → "Localizar…" antes de exportar.`,
        );
      }
      const probed = await this.deps.probeSource(m.path);
      if (!probed.ok)
        return fail(
          'EXPORT_MEDIA_UNREADABLE',
          `Não foi possível ler "${m.name}": ${probed.error.message}`,
        );
      if (m.needsVideo && probed.value.kind !== 'video') {
        return fail(
          'EXPORT_MEDIA_STREAM',
          `"${m.name}" não tem vídeo, mas é usada numa faixa de vídeo.`,
        );
      }
      if (m.needsAudio && !probed.value.audio) {
        return fail(
          'EXPORT_MEDIA_STREAM',
          `"${m.name}" não tem áudio, mas o projeto usa o áudio dela.`,
        );
      }
      for (const codec of [
        m.needsVideo ? probed.value.videoCodec : undefined,
        m.needsAudio ? probed.value.audioCodec : undefined,
      ]) {
        if (codec && !caps.decoders.has(codec)) {
          return fail(
            'EXPORT_MEDIA_CODEC',
            `O FFmpeg instalado não decodifica o codec "${codec}" de "${m.name}".`,
          );
        }
      }
      const info = await stat(m.path);
      fingerprints.set(m.assetId, { size: info.size, mtimeMs: info.mtimeMs });
    }
    return ok(fingerprints);
  }

  private runRender(args: string[], plan: RenderPlan): Promise<Result<void>> {
    return new Promise((resolve) => {
      const child = spawn(this.deps.ffmpeg, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;
      let stderr = '';
      let buffer = '';
      child.stdout.on('data', (d: Buffer) => {
        buffer += d.toString('utf8');
        const blocks = buffer.split(/progress=(?:continue|end)\r?\n/);
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const { outTimeUs } = parseProgress(block);
          if (outTimeUs === undefined) continue;
          const renderedUs = Math.min(outTimeUs, plan.durationUs);
          this.progress({
            renderedUs: Math.max(this.status.renderedUs, renderedUs),
            percent: renderPercent(renderedUs, plan.durationUs, this.status.percent),
          });
        }
      });
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < STDERR_LIMIT) stderr += d.toString('utf8');
      });
      child.on('error', (e: NodeJS.ErrnoException) => {
        resolve(
          e.code === 'ENOENT'
            ? fail('FFMPEG_NOT_FOUND', 'FFmpeg não encontrado para exportar.')
            : fail(
                'EXPORT_SPAWN_FAILED',
                `Não foi possível iniciar o FFmpeg (${e.code ?? 'erro'}).`,
              ),
        );
      });
      child.on('close', (code, signal) => {
        if (this.canceled) return resolve(fail('EXPORT_CANCELED', 'Exportação cancelada.'));
        if (code === 0) return resolve(ok(undefined));
        // stderr pode conter caminhos: não vai para o log; só código/sinal.
        log('error', 'export_ffmpeg_exit', { code: code ?? -1, signal: signal ?? 'none' });
        resolve(
          fail(
            'EXPORT_FFMPEG_FAILED',
            signal || code === null
              ? 'O FFmpeg foi encerrado inesperadamente durante a renderização.'
              : `O FFmpeg falhou ao renderizar (código ${code}).`,
          ),
        );
      });
    });
  }

  private async verifyOutput(
    file: string,
    plan: RenderPlan,
  ): Promise<Result<{ durationUs: number; frames: number }>> {
    const probe = await runTool(
      this.deps.ffprobe,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-count_packets',
        '-i',
        file,
      ],
      60_000,
    );
    if (probe.code !== 0)
      return fail('EXPORT_VERIFY_FAILED', 'O FFprobe não conseguiu ler o arquivo gerado.');
    const checked = validateOutputProbe(probe.stdout, plan);
    if (!checked.ok) return checked;
    // Decodifica amostras no início, meio e fim (não basta o código 0 do FFmpeg).
    const d = plan.durationUs / US_PER_SECOND;
    for (const at of [0, d / 2, Math.max(0, d - 0.5)]) {
      this.checkCanceled();
      const r = await runTool(
        this.deps.ffmpeg,
        [
          '-hide_banner',
          '-nostdin',
          '-v',
          'error',
          '-ss',
          at.toFixed(3),
          '-i',
          file,
          '-t',
          '0.5',
          '-f',
          'null',
          '-',
        ],
        60_000,
      );
      if (r.code !== 0 || r.stderr.trim() !== '') {
        return fail('EXPORT_VERIFY_FAILED', 'O arquivo gerado tem trechos que não decodificam.');
      }
    }
    return ok({ durationUs: checked.value.durationUs, frames: checked.value.frames });
  }
}
