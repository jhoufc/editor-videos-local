import path from 'node:path';
import type { Project } from '../domain/project';
import { parseProject, projectFromUnknown, serializeProject } from '../domain/serialization';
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
  type SaveProjectResult,
} from '../shared/ipc';
import { fail, ok, type Result } from '../shared/result';
import { hasExtension, isSafeAbsolutePath, pathKey } from './files';
import { log } from './logger';
import { MediaAccess } from './media-access';
import { mediaUrlForToken, thumbUrlForKey } from './media-protocol';
import { THUMB_MAX_TIMES_PER_REQUEST, type ThumbItem } from './thumbnail-service';

export const MAX_PROJECT_BYTES = 20 * 1024 * 1024;

/** Efeitos colaterais injetados, para que os handlers sejam testáveis sem Electron. */
export interface HandlerDeps {
  showOpenMediaDialog(): Promise<string | null>;
  showOpenProjectDialog(): Promise<string | null>;
  showSaveProjectDialog(suggestedName: string): Promise<string | null>;
  isRegularFile(filePath: string): Promise<boolean>;
  fileSize(filePath: string): Promise<number>;
  readTextFile(filePath: string): Promise<string>;
  atomicWriteFile(filePath: string, content: string): Promise<void>;
  probe(filePath: string): Promise<Result<ProbedMedia>>;
  platform?: NodeJS.Platform;
  /** Registro compartilhado com o protocolo claro-media (criado se omitido). */
  mediaAccess?: MediaAccess;
  /** Gerador de miniaturas (ThumbnailService); ausente = recurso indisponível. */
  thumbnails?: {
    request(input: string, timesUs: number[], ticket: number): Promise<Result<ThumbItem[]>>;
  };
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

  const openMedia = async (...args: unknown[]): Promise<Result<OpenMediaResult | null>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    const chosen = await deps.showOpenMediaDialog();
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
    if (!(await deps.isRegularFile(filePath))) {
      return fail('MEDIA_MISSING', 'Arquivo de mídia não encontrado.');
    }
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

  const openProject = async (...args: unknown[]): Promise<Result<OpenProjectResult | null>> => {
    if (args.length !== 0) return fail('IPC_BAD_ARGS', 'Argumentos inesperados.');
    const chosen = await deps.showOpenProjectDialog();
    if (!chosen) return ok(null);
    if (!hasExtension(chosen, [PROJECT_EXTENSION])) {
      return fail('PROJECT_EXTENSION', `Escolha um arquivo .${PROJECT_EXTENSION}.`);
    }
    if ((await deps.fileSize(chosen)) > MAX_PROJECT_BYTES) {
      return fail('PROJECT_TOO_LARGE', 'Arquivo de projeto grande demais.');
    }
    const parsed = parseProject(await deps.readTextFile(chosen));
    if (!parsed.ok) {
      log('warn', 'project_open_failed', { code: parsed.error.code });
      return parsed;
    }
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
    log('info', 'project_opened', { assets: assets.length, missing: missingAssetIds.length });
    return ok({ project, fileName: path.basename(chosen), missingAssetIds });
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
    log('info', 'project_saved', { clips: project.clips.length });
    return ok({ fileName: path.basename(target) });
  };

  return {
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
