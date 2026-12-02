import path from 'node:path';
import type { Project } from '../domain/project';
import {
  parseProjectDetailed,
  projectFromUnknown,
  serializeProject,
} from '../domain/serialization';
import {
  IPC_CHANNELS,
  MEDIA_EXTENSIONS,
  PROJECT_EXTENSION,
  type IpcChannel,
  type OpenMediaResult,
  type OpenProjectResult,
  type ProbedMedia,
  type ResolveMediaUrlResult,
  type ThumbnailResult,
  type DroppedFileResult,
  type RecentProject,
  MAX_DROPPED_FILES,
  type SaveProjectResult,
} from '../shared/ipc';
import type { ExportDestination, ExportStatus } from '../shared/export';
import { isMatteResultId, type ClipMatte } from '../domain/matte';
import type { MatteEnvironment, MatteStatus } from '../shared/matte';
import type { Transcript } from '../domain/speech';
import { buildTranscriptJson } from '../domain/speech-ops';
import type { TranscriptionEnvironment } from '../shared/transcription';
import { fail, ok, type Result } from '../shared/result';
import { hasExtension, isSafeAbsolutePath, pathKey, type FileAccess } from './files';
import { log } from './logger';
import { MediaAccess } from './media-access';
import { mediaUrlForToken, thumbUrlForKey } from './media-protocol';
import { THUMB_MAX_TIMES_PER_REQUEST, type ThumbItem } from './thumbnail-service';

export type MediaDialogPurpose = 'import' | 'relink';

export const MAX_PROJECT_BYTES = 20 * 1024 * 1024;

/** Efeitos colaterais injetados, para que os handlers sejam testáveis sem Electron. */
export interface HandlerDeps {
  showOpenMediaDialog(purpose?: MediaDialogPurpose): Promise<string | null>;
  showOpenProjectDialog(): Promise<string | null>;
  showSaveProjectDialog(suggestedName: string): Promise<string | null>;
  isRegularFile(filePath: string): Promise<boolean>;
  /** Diagnóstico detalhado (ausente × sem permissão); se omitido, usa isRegularFile. */
  checkFileAccess?(filePath: string): Promise<FileAccess>;
  fileSize(filePath: string): Promise<number>;
  readTextFile(filePath: string): Promise<string>;
  atomicWriteFile(filePath: string, content: string): Promise<void>;
  probe(filePath: string): Promise<Result<ProbedMedia>>;
  platform?: NodeJS.Platform;
  /** Registro compartilhado com o protocolo claro-media (criado se omitido). */
  mediaAccess?: MediaAccess;
  /** Gerador de miniaturas (ThumbnailService); ausente = recurso indisponível. */
  /** Projetos recentes (CARTA 005.1). */
  recents?: {
    list(): Promise<RecentProject[]>;
    touch(filePath: string, name: string): Promise<void>;
    pathFor(id: string): Promise<string | undefined>;
    remove(id: string): Promise<boolean>;
  };
  /** Exportação (CARTA 005). */
  exporter?: {
    start(request: {
      project: unknown;
      destination: string;
      replaceExisting: boolean;
      protectedPaths?: string[];
    }): Promise<Result<{ outputPath: string }>>;
    cancel(): boolean;
    getStatus(): ExportStatus;
  };
  showExportDialog?(suggestedName: string): Promise<string | null>;
  fileExists?(filePath: string): Promise<boolean>;
  revealFile?(filePath: string): void;
  thumbnails?: {
    request(input: string, timesUs: number[], ticket: number): Promise<Result<ThumbItem[]>>;
  };
  /** Remoção de fundo (CARTA 006). */
  matting?: {
    environment(): Promise<MatteEnvironment>;
    installModel(source: string): Promise<Result<boolean>>;
    start(request: { project: unknown; clipId: string }): Promise<Result<ClipMatte>>;
    cancel(): boolean;
    resolve(resultId: string, assetPath: string): Promise<Result<string>>;
    getStatus(): MatteStatus;
  };
  showOpenModelDialog?(): Promise<string | null>;
  /** Transcrição (CARTA 007). */
  transcriber?: {
    environment(): Promise<TranscriptionEnvironment>;
    start(request: {
      project: unknown;
      clipId: string;
      language: string;
    }): Promise<Result<Transcript>>;
    cancel(): boolean;
  };
  showExportJsonDialog?(suggestedName: string): Promise<string | null>;
}

const MAX_MEDIA_TIME_US = 24 * 3600 * 1_000_000;
const isMediaTime = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= MAX_MEDIA_TIME_US;

type Handler = (...args: unknown[]) => Promise<Result<unknown>>;
export type HandlerMap = Record<IpcChannel, Handler>;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function createHandlers(deps: HandlerDeps): HandlerMap {
  const platform = deps.platform ?? process.platform;
  const grants = deps.mediaAccess ?? new MediaAccess(platform);
  /** Arquivo associado a cada projeto já salvo/aberto nesta sessão. */
  const projectFiles = new Map<string, string>();
  /** Destino escolhido no diálogo nativo (nunca vem do renderer) e último arquivo exportado. */
  let exportDestination: string | null = null;
  let lastExport: string | null = null;

  const openMedia = async (...args: unknown[]): Promise<Result<OpenMediaResult | null>> => {
    const [purpose] = args;
    if (args.length > 1 || (args.length === 1 && purpose !== 'import' && purpose !== 'relink')) {
      return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    }
    const chosen = await deps.showOpenMediaDialog((purpose as MediaDialogPurpose) ?? 'import');
    if (!chosen) return ok(null);
    if (!hasExtension(chosen, MEDIA_EXTENSIONS)) {
      return fail('MEDIA_EXTENSION_UNSUPPORTED', 'Formato de arquivo não suportado.');
    }
    grants.grant(chosen);
    return ok({ path: chosen });
  };

  const probeMedia = async (...args: unknown[]): Promise<Result<ProbedMedia>> => {
    const [filePath] = args;
    if (args.length !== 1 || !isSafeAbsolutePath(filePath)) {
      return fail('IPC_BAD_ARGS', 'Caminho de mídia inválido.');
    }
    if (!grants.has(filePath)) {
      return fail('MEDIA_NOT_GRANTED', 'Selecione o arquivo pelo diálogo de importação.');
    }
    if (!hasExtension(filePath, MEDIA_EXTENSIONS)) {
      return fail('MEDIA_EXTENSION_UNSUPPORTED', 'Formato de arquivo não suportado.');
    }
    if (!(await deps.isRegularFile(filePath))) {
      return fail('MEDIA_MISSING', 'Arquivo de mídia não encontrado.');
    }
    const result = await deps.probe(filePath);
    if (!result.ok) log('warn', 'probe_failed', { code: result.error.code });
    return result;
  };

  const resolveMediaUrl = async (...args: unknown[]): Promise<Result<ResolveMediaUrlResult>> => {
    const [filePath] = args;
    if (args.length !== 1 || !isSafeAbsolutePath(filePath)) {
      return fail('IPC_BAD_ARGS', 'Caminho de mídia inválido.');
    }
    const token = grants.tokenFor(filePath);
    if (!token || !hasExtension(filePath, MEDIA_EXTENSIONS)) {
      return fail('MEDIA_NOT_GRANTED', 'Mídia não autorizada para prévia.');
    }
    const status = deps.checkFileAccess
      ? await deps.checkFileAccess(filePath)
      : (await deps.isRegularFile(filePath))
        ? 'ok'
        : 'missing';
    if (status === 'permission') {
      return fail('MEDIA_PERMISSION', 'Sem permissão para ler o arquivo de mídia.');
    }
    if (status !== 'ok') return fail('MEDIA_MISSING', 'Arquivo de mídia não encontrado.');
    return ok({ url: mediaUrlForToken(token) });
  };

  const requestThumbnails = async (...args: unknown[]): Promise<Result<ThumbnailResult>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'path,ticket,timesUs' ||
      !isSafeAbsolutePath(request.path) ||
      !Array.isArray(request.timesUs) ||
      request.timesUs.length === 0 ||
      request.timesUs.length > THUMB_MAX_TIMES_PER_REQUEST ||
      !request.timesUs.every(isMediaTime) ||
      typeof request.ticket !== 'number' ||
      !Number.isSafeInteger(request.ticket) ||
      request.ticket < 0
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de miniaturas inválido.');
    }
    const filePath = request.path;
    if (!grants.has(filePath) || !hasExtension(filePath, MEDIA_EXTENSIONS)) {
      return fail('MEDIA_NOT_GRANTED', 'Mídia não autorizada.');
    }
    if (!deps.thumbnails) return fail('THUMBS_UNAVAILABLE', 'Miniaturas indisponíveis.');
    const result = await deps.thumbnails.request(
      filePath,
      request.timesUs as number[],
      request.ticket,
    );
    if (!result.ok) return result;
    return ok({
      items: result.value.map((item) => ({
        timeUs: item.timeUs,
        status: item.status,
        url: item.key ? thumbUrlForKey(item.key) : null,
      })),
    });
  };

  /** Abre um `.clarocut` já escolhido (diálogo ou lista de recentes). */
  const openProjectAt = async (chosen: string): Promise<Result<OpenProjectResult>> => {
    if (!hasExtension(chosen, [PROJECT_EXTENSION])) {
      return fail('PROJECT_EXTENSION', `Escolha um arquivo .${PROJECT_EXTENSION}.`);
    }
    if ((await deps.fileSize(chosen)) > MAX_PROJECT_BYTES) {
      return fail('PROJECT_TOO_LARGE', 'Arquivo de projeto grande demais.');
    }
    const detailed = parseProjectDetailed(await deps.readTextFile(chosen));
    if (!detailed.ok) {
      log('warn', 'project_open_failed', { code: detailed.error.code });
      return detailed;
    }
    const { droppedTransitions } = detailed.value;
    const parsed = { value: detailed.value.project };
    const missingAssetIds: string[] = [];
    const assets = await Promise.all(
      parsed.value.assets.map(async (asset) => {
        const present =
          isSafeAbsolutePath(asset.path) &&
          hasExtension(asset.path, MEDIA_EXTENSIONS) &&
          (await deps.isRegularFile(asset.path));
        if (present) {
          grants.grant(asset.path);
          return { ...asset, status: 'ready' as const };
        }
        missingAssetIds.push(asset.id);
        return { ...asset, status: 'missing' as const };
      }),
    );
    const project: Project = { ...parsed.value, assets };
    projectFiles.set(project.id, chosen);
    await deps.recents?.touch(chosen, project.name);
    log('info', 'project_opened', {
      assets: assets.length,
      missing: missingAssetIds.length,
      droppedTransitions,
    });
    return ok({ project, fileName: path.basename(chosen), missingAssetIds, droppedTransitions });
  };

  const openProject = async (...args: unknown[]): Promise<Result<OpenProjectResult | null>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    const chosen = await deps.showOpenProjectDialog();
    if (!chosen) return ok(null);
    return openProjectAt(chosen);
  };

  const isRecentId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/.test(v);

  const recentList = async (...args: unknown[]): Promise<Result<RecentProject[]>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return ok(deps.recents ? await deps.recents.list() : []);
  };

  const recentOpen = async (...args: unknown[]): Promise<Result<OpenProjectResult>> => {
    const [id] = args;
    if (args.length !== 1 || !isRecentId(id))
      return fail('IPC_BAD_ARGS', 'Projeto recente inválido.');
    const filePath = await deps.recents?.pathFor(id);
    if (!filePath)
      return fail('RECENT_NOT_FOUND', 'Este projeto não está mais na lista de recentes.');
    if (!(await deps.isRegularFile(filePath))) {
      return fail(
        'RECENT_MISSING',
        'O arquivo deste projeto não foi encontrado (movido ou apagado). Remova-o da lista ou use "Abrir…".',
      );
    }
    return openProjectAt(filePath);
  };

  const recentRemove = async (...args: unknown[]): Promise<Result<boolean>> => {
    const [id] = args;
    if (args.length !== 1 || !isRecentId(id))
      return fail('IPC_BAD_ARGS', 'Projeto recente inválido.');
    return ok(deps.recents ? await deps.recents.remove(id) : false);
  };

  /**
   * Arquivos soltos do Explorador. Os caminhos chegam do preload (webUtils, só para
   * File de um arraste real); aqui são revalidados como os do diálogo: absolutos,
   * extensão suportada, arquivo regular (pastas não), e então concedidos e sondados.
   */
  const importDropped = async (...args: unknown[]): Promise<Result<DroppedFileResult[]>> => {
    const [paths] = args;
    if (
      args.length !== 1 ||
      !Array.isArray(paths) ||
      paths.length === 0 ||
      paths.length > MAX_DROPPED_FILES ||
      !paths.every(isSafeAbsolutePath)
    ) {
      return fail('IPC_BAD_ARGS', 'Nenhum arquivo válido foi solto.');
    }
    const results: DroppedFileResult[] = [];
    for (const filePath of paths as string[]) {
      const fileName = path.basename(filePath);
      if (!hasExtension(filePath, MEDIA_EXTENSIONS)) {
        results.push({ fileName, error: 'formato não suportado' });
        continue;
      }
      if (!(await deps.isRegularFile(filePath))) {
        results.push({ fileName, error: 'não é um arquivo (pastas não são importadas)' });
        continue;
      }
      grants.grant(filePath);
      const probed = await deps.probe(filePath);
      results.push(
        probed.ok
          ? { fileName, path: filePath, probed: probed.value }
          : { fileName, error: probed.error.message },
      );
    }
    return ok(results);
  };

  const saveProject = async (...args: unknown[]): Promise<Result<SaveProjectResult | null>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'project,saveAs' ||
      typeof request.saveAs !== 'boolean'
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de salvamento inválido.');
    }
    const validated = projectFromUnknown(request.project);
    if (!validated.ok) return validated;
    const project = validated.value;

    let target = request.saveAs ? undefined : projectFiles.get(project.id);
    if (!target) {
      const chosen = await deps.showSaveProjectDialog(`${project.name}.${PROJECT_EXTENSION}`);
      if (!chosen) return ok(null);
      target = hasExtension(chosen, [PROJECT_EXTENSION])
        ? chosen
        : `${chosen}.${PROJECT_EXTENSION}`;
    }
    if (!isSafeAbsolutePath(target)) return fail('PROJECT_PATH_INVALID', 'Destino inválido.');
    // Nunca sobrescrever uma mídia de origem com o projeto.
    const targetKey = pathKey(target, platform);
    if (project.assets.some((a) => pathKey(a.path, platform) === targetKey)) {
      return fail('PROJECT_TARGET_IS_MEDIA', 'O destino é um arquivo de mídia do projeto.');
    }
    try {
      await deps.atomicWriteFile(target, serializeProject(project));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
      log('error', 'project_save_failed', { code });
      return fail('PROJECT_SAVE_FAILED', `Não foi possível salvar o projeto (${code}).`);
    }
    projectFiles.set(project.id, target);
    await deps.recents?.touch(target, project.name);
    log('info', 'project_saved', { clips: project.clips.length });
    return ok({ fileName: path.basename(target) });
  };

  const exportChooseDestination = async (
    ...args: unknown[]
  ): Promise<Result<ExportDestination | null>> => {
    const [suggested] = args;
    if (args.length !== 1 || typeof suggested !== 'string' || suggested.length > 200) {
      return fail('IPC_BAD_ARGS', 'Nome sugerido inválido.');
    }
    if (!deps.showExportDialog) return fail('EXPORT_UNAVAILABLE', 'Exportação indisponível.');
    // eslint-disable-next-line no-control-regex
    const cleaned = suggested.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
    const chosen = await deps.showExportDialog(`${cleaned || 'video'}.mp4`);
    if (!chosen) return ok(null);
    const target = path.extname(chosen).toLowerCase() === '.mp4' ? chosen : `${chosen}.mp4`;
    if (!isSafeAbsolutePath(target)) return fail('EXPORT_DEST_INVALID', 'Destino inválido.');
    exportDestination = target;
    const exists = deps.fileExists ? await deps.fileExists(target) : false;
    return ok({ fileName: path.basename(target), exists });
  };

  const exportStart = async (...args: unknown[]): Promise<Result<{ outputName: string }>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'project,replaceExisting' ||
      typeof request.replaceExisting !== 'boolean'
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de exportação inválido.');
    }
    if (!deps.exporter) return fail('EXPORT_UNAVAILABLE', 'Exportação indisponível.');
    if (!exportDestination) {
      return fail('EXPORT_NO_DESTINATION', 'Escolha o destino antes de exportar.');
    }
    const projectId = isPlainObject(request.project) ? request.project.id : undefined;
    const projectFile = typeof projectId === 'string' ? projectFiles.get(projectId) : undefined;
    const result = await deps.exporter.start({
      project: request.project,
      destination: exportDestination,
      replaceExisting: request.replaceExisting,
      protectedPaths: projectFile ? [projectFile] : [],
    });
    if (!result.ok) return result;
    lastExport = result.value.outputPath;
    return ok({ outputName: path.basename(result.value.outputPath) });
  };

  const exportCancel = async (...args: unknown[]): Promise<Result<boolean>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return ok(deps.exporter?.cancel() ?? false);
  };
  const exportStatus = async (...args: unknown[]): Promise<Result<ExportStatus>> => {
    if (args.length !== 0 || !deps.exporter) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return ok(deps.exporter.getStatus());
  };
  const exportReveal = async (...args: unknown[]): Promise<Result<boolean>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    if (!lastExport || !deps.revealFile) return ok(false);
    deps.revealFile(lastExport);
    return ok(true);
  };

  const matteUnavailable = () => fail('MATTE_UNAVAILABLE', 'Remoção de fundo indisponível.');

  const matteEnvironment = async (...args: unknown[]): Promise<Result<MatteEnvironment>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return deps.matting ? ok(await deps.matting.environment()) : matteUnavailable();
  };

  const matteLocateModel = async (...args: unknown[]): Promise<Result<boolean | null>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    if (!deps.matting || !deps.showOpenModelDialog) return matteUnavailable();
    const chosen = await deps.showOpenModelDialog();
    return chosen ? deps.matting.installModel(chosen) : ok(null);
  };

  const matteStart = async (...args: unknown[]): Promise<Result<ClipMatte>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'clipId,project' ||
      typeof request.clipId !== 'string'
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de remoção de fundo inválido.');
    }
    if (!deps.matting) return matteUnavailable();
    return deps.matting.start({ project: request.project, clipId: request.clipId });
  };

  const matteCancel = async (...args: unknown[]): Promise<Result<boolean>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return ok(deps.matting?.cancel() ?? false);
  };

  const matteUrl = async (...args: unknown[]): Promise<Result<ResolveMediaUrlResult>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'assetPath,resultId' ||
      !isMatteResultId(request.resultId) ||
      !isSafeAbsolutePath(request.assetPath)
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de resultado inválido.');
    }
    if (!deps.matting) return matteUnavailable();
    if (!grants.has(request.assetPath)) {
      return fail('MEDIA_NOT_AUTHORIZED', 'Mídia não autorizada.');
    }
    const resolved = await deps.matting.resolve(request.resultId, request.assetPath);
    if (!resolved.ok) return resolved;
    return ok({ url: mediaUrlForToken(grants.grant(resolved.value)) });
  };

  const transcriberUnavailable = () => fail('TRANSCRIBE_UNAVAILABLE', 'Transcrição indisponível.');

  const transcribeEnvironment = async (
    ...args: unknown[]
  ): Promise<Result<TranscriptionEnvironment>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return deps.transcriber ? ok(await deps.transcriber.environment()) : transcriberUnavailable();
  };

  const transcribeStart = async (...args: unknown[]): Promise<Result<Transcript>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'clipId,language,project' ||
      typeof request.clipId !== 'string' ||
      typeof request.language !== 'string'
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de transcrição inválido.');
    }
    if (!deps.transcriber) return transcriberUnavailable();
    return deps.transcriber.start({
      project: request.project,
      clipId: request.clipId,
      language: request.language,
    });
  };

  const transcribeCancel = async (...args: unknown[]): Promise<Result<boolean>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    return ok(deps.transcriber?.cancel() ?? false);
  };

  /** O conteúdo é refeito aqui a partir do projeto validado; o destino vem do diálogo. */
  const transcriptExport = async (
    ...args: unknown[]
  ): Promise<Result<{ fileName: string } | null>> => {
    const [request] = args;
    if (
      args.length !== 1 ||
      !isPlainObject(request) ||
      Object.keys(request).sort().join() !== 'project,transcriptId' ||
      typeof request.transcriptId !== 'string'
    ) {
      return fail('IPC_BAD_ARGS', 'Pedido de exportação inválido.');
    }
    if (!deps.showExportJsonDialog) return transcriberUnavailable();
    const project = projectFromUnknown(request.project);
    if (!project.ok) return project;
    const document = buildTranscriptJson(project.value, request.transcriptId);
    if (!document.ok) return document;
    const chosen = await deps.showExportJsonDialog('transcricao.json');
    if (!chosen) return ok(null);
    const target = path.extname(chosen).toLowerCase() === '.json' ? chosen : `${chosen}.json`;
    if (!isSafeAbsolutePath(target)) return fail('TRANSCRIPT_DEST_INVALID', 'Destino inválido.');
    const key = pathKey(target, platform);
    const protectedFile =
      project.value.assets.some((a) => pathKey(a.path, platform) === key) ||
      [...projectFiles.values()].some((f) => pathKey(f, platform) === key);
    if (protectedFile) {
      return fail('TRANSCRIPT_DEST_PROTECTED', 'Escolha outro arquivo: este pertence ao projeto.');
    }
    try {
      await deps.atomicWriteFile(target, `${JSON.stringify(document.value, null, 2)}\n`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
      log('warn', 'transcript_export_failed', { code });
      return fail('TRANSCRIPT_WRITE_FAILED', 'Não foi possível gravar o arquivo JSON.');
    }
    return ok({ fileName: path.basename(target) });
  };

  return {
    [IPC_CHANNELS.transcribeEnvironment]: transcribeEnvironment,
    [IPC_CHANNELS.transcribeStart]: transcribeStart,
    [IPC_CHANNELS.transcribeCancel]: transcribeCancel,
    [IPC_CHANNELS.transcriptExport]: transcriptExport,
    [IPC_CHANNELS.matteEnvironment]: matteEnvironment,
    [IPC_CHANNELS.matteLocateModel]: matteLocateModel,
    [IPC_CHANNELS.matteStart]: matteStart,
    [IPC_CHANNELS.matteCancel]: matteCancel,
    [IPC_CHANNELS.matteUrl]: matteUrl,
    [IPC_CHANNELS.exportChooseDestination]: exportChooseDestination,
    [IPC_CHANNELS.exportStart]: exportStart,
    [IPC_CHANNELS.exportCancel]: exportCancel,
    [IPC_CHANNELS.exportStatus]: exportStatus,
    [IPC_CHANNELS.exportReveal]: exportReveal,
    [IPC_CHANNELS.importDropped]: importDropped,
    [IPC_CHANNELS.recentList]: recentList,
    [IPC_CHANNELS.recentOpen]: recentOpen,
    [IPC_CHANNELS.recentRemove]: recentRemove,
    [IPC_CHANNELS.openMedia]: openMedia,
    [IPC_CHANNELS.probeMedia]: probeMedia,
    [IPC_CHANNELS.resolveMediaUrl]: resolveMediaUrl,
    [IPC_CHANNELS.requestThumbnails]: requestThumbnails,
    [IPC_CHANNELS.openProject]: openProject,
    [IPC_CHANNELS.saveProject]: saveProject,
  };
}

/** Subconjunto de `ipcMain` usado no registro (facilita testes). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}

/**
 * Registra somente os canais conhecidos. Cada chamada verifica o remetente
 * antes de executar; exceções viram erro genérico sem detalhes sensíveis.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: HandlerMap,
  isTrustedSender: (event: unknown) => boolean,
): void {
  for (const channel of Object.values(IPC_CHANNELS)) {
    const handler = handlers[channel];
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSender(event)) {
        log('warn', 'ipc_untrusted_sender', { channel });
        return fail('IPC_UNTRUSTED_SENDER', 'Origem da chamada não autorizada.');
      }
      try {
        return await handler(...args);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
        log('error', 'ipc_handler_failed', { channel, code });
        return fail('INTERNAL_ERROR', `Erro inesperado (${code}).`);
      }
    });
  }
}
