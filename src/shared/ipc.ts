import type { MediaKind, Project, Rational } from '../domain/project';
import type { Result } from './result';

/** Únicos canais IPC registrados no main. Qualquer outro não tem handler. */
export const IPC_CHANNELS = {
  openMedia: 'claro:media:open',
  probeMedia: 'claro:media:probe',
  resolveMediaUrl: 'claro:media:url',
  requestThumbnails: 'claro:media:thumbnails',
  openProject: 'claro:project:open',
  saveProject: 'claro:project:save',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** Metadados reais extraídos pelo FFprobe. */
export interface ProbedMedia {
  kind: MediaKind;
  durationUs: number;
  width?: number;
  height?: number;
  fps?: Rational;
  audio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  formatName?: string;
}

export interface OpenMediaResult {
  path: string;
}

/** URL opaca `claro-media://media/<token>` para a prévia; nunca contém o caminho. */
export interface ResolveMediaUrlResult {
  url: string;
}

/** Pedido de miniaturas: instantes da MÍDIA (µs). `ticket` maior descarta pedidos antigos na fila. */
export interface ThumbnailRequest {
  path: string;
  timesUs: number[];
  ticket: number;
}

export interface ThumbnailResult {
  items: { timeUs: number; status: 'ok' | 'error' | 'cancelled'; url: string | null }[];
}

export interface OpenProjectResult {
  project: Project;
  fileName: string;
  /** IDs de mídias cujos arquivos não foram encontrados no disco. */
  missingAssetIds: string[];
}

export interface SaveProjectRequest {
  project: Project;
  /** true força o diálogo "Salvar como". */
  saveAs: boolean;
}

export interface SaveProjectResult {
  fileName: string;
}

/** API exposta pelo preload em `window.claro`. `null` = diálogo cancelado. */
export interface ClaroApi {
  openMedia(): Promise<Result<OpenMediaResult | null>>;
  probeMedia(path: string): Promise<Result<ProbedMedia>>;
  resolveMediaUrl(path: string): Promise<Result<ResolveMediaUrlResult>>;
  requestThumbnails(request: ThumbnailRequest): Promise<Result<ThumbnailResult>>;
  openProject(): Promise<Result<OpenProjectResult | null>>;
  saveProject(request: SaveProjectRequest): Promise<Result<SaveProjectResult | null>>;
}

/** Extensões aceitas na importação (decisão D-005). */
export const MEDIA_EXTENSIONS = [
  'mp4',
  'mov',
  'm4v',
  'mkv',
  'webm',
  'avi',
  'mp3',
  'wav',
  'm4a',
  'aac',
  'ogg',
  'flac',
] as const;

/** Máximo de instantes por pedido de miniaturas (validado no main). */
export const THUMB_MAX_TIMES_PER_REQUEST = 48;

export const PROJECT_EXTENSION = 'clarocut';
