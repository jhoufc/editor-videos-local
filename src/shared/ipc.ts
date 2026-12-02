import type { MediaKind, Project, Rational } from '../domain/project';
import type { ExportDestination, ExportStartRequest, ExportStatus } from './export';
import type {
  TranscribeRequest,
  TranscribeResult,
  TranscriptExportRequest,
  TranscriptionEnvironment,
  TranscriptionStatus,
} from './transcription';
import type {
  MatteEnvironment,
  MatteStartRequest,
  MatteStartResult,
  MatteStatus,
  MatteUrlRequest,
} from './matte';
import type { Result } from './result';

/** Únicos canais IPC registrados no main. Qualquer outro não tem handler. */
export const IPC_CHANNELS = {
  openMedia: 'claro:media:open',
  probeMedia: 'claro:media:probe',
  resolveMediaUrl: 'claro:media:url',
  requestThumbnails: 'claro:media:thumbnails',
  openProject: 'claro:project:open',
  saveProject: 'claro:project:save',
  exportChooseDestination: 'claro:export:destination',
  exportStart: 'claro:export:start',
  exportCancel: 'claro:export:cancel',
  exportStatus: 'claro:export:status',
  exportReveal: 'claro:export:reveal',
  importDropped: 'claro:media:dropped',
  recentList: 'claro:recent:list',
  recentOpen: 'claro:recent:open',
  recentRemove: 'claro:recent:remove',
  matteEnvironment: 'claro:matte:environment',
  matteLocateModel: 'claro:matte:locate-model',
  matteStart: 'claro:matte:start',
  matteCancel: 'claro:matte:cancel',
  matteUrl: 'claro:matte:url',
  transcribeEnvironment: 'claro:transcribe:environment',
  transcribeStart: 'claro:transcribe:start',
  transcribeCancel: 'claro:transcribe:cancel',
  transcriptExport: 'claro:transcribe:export-json',
} as const;

/** Máximo de arquivos por arraste externo (evita importar pastas inteiras por engano). */
export const MAX_DROPPED_FILES = 20;

export type DroppedFileResult =
  { fileName: string; path: string; probed: ProbedMedia } | { fileName: string; error: string };

export interface RecentProject {
  /** ID opaco (hash do caminho); o renderer nunca envia caminhos para abrir recentes. */
  id: string;
  name: string;
  fileName: string;
  folder: string;
  lastOpenedAt: string;
  available: boolean;
}

/** Único canal main → renderer: estado da exportação (somente leitura). */
export const EXPORT_STATUS_EVENT = 'claro:export:status-changed';
/** Estado da remoção de fundo (somente leitura). */
export const MATTE_STATUS_EVENT = 'claro:matte:status-changed';
/** Estado da transcrição (somente leitura, nunca contém o texto). */
export const TRANSCRIPTION_STATUS_EVENT = 'claro:transcribe:status-changed';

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
  /** Transições malformadas ou que não cabiam mais, descartadas ao abrir (CARTA 008). */
  droppedTransitions: number;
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
  /** `relink` muda só o título do diálogo; a validação é a mesma. */
  openMedia(purpose?: 'import' | 'relink'): Promise<Result<OpenMediaResult | null>>;
  probeMedia(path: string): Promise<Result<ProbedMedia>>;
  resolveMediaUrl(path: string): Promise<Result<ResolveMediaUrlResult>>;
  requestThumbnails(request: ThumbnailRequest): Promise<Result<ThumbnailResult>>;
  openProject(): Promise<Result<OpenProjectResult | null>>;
  saveProject(request: SaveProjectRequest): Promise<Result<SaveProjectResult | null>>;
  /** Diálogo nativo de destino (o caminho fica no main; o renderer só vê o nome). */
  exportChooseDestination(suggestedName: string): Promise<Result<ExportDestination | null>>;
  /** Inicia a exportação do snapshot enviado; resolve ao terminar (sucesso, falha ou cancelamento). */
  exportStart(request: ExportStartRequest): Promise<Result<{ outputName: string }>>;
  exportCancel(): Promise<Result<boolean>>;
  exportStatus(): Promise<Result<ExportStatus>>;
  /** Mostra o último arquivo exportado no gerenciador de arquivos. */
  exportReveal(): Promise<Result<boolean>>;
  /**
   * Importa arquivos soltos do sistema (arraste do Explorador). Recebe objetos File do
   * evento de drop; o preload obtém os caminhos reais (webUtils) e o main valida tudo.
   */
  importDroppedFiles(files: File[]): Promise<Result<DroppedFileResult[]>>;
  recentList(): Promise<Result<RecentProject[]>>;
  recentOpen(id: string): Promise<Result<OpenProjectResult>>;
  recentRemove(id: string): Promise<Result<boolean>>;
  /** Assina mudanças de estado da exportação; devolve a função para cancelar a assinatura. */
  onExportStatus(listener: (status: ExportStatus) => void): () => void;
  /** Modelo instalado, codecs e processador de IA disponíveis. */
  matteEnvironment(): Promise<Result<MatteEnvironment>>;
  /** Diálogo nativo para instalar os pesos; só aceita o arquivo com o hash esperado. */
  matteLocateModel(): Promise<Result<boolean | null>>;
  matteStart(request: MatteStartRequest): Promise<Result<MatteStartResult>>;
  matteCancel(): Promise<Result<boolean>>;
  /** URL opaca do resultado, somente depois de conferido. */
  matteUrl(request: MatteUrlRequest): Promise<Result<ResolveMediaUrlResult>>;
  onMatteStatus(listener: (status: MatteStatus) => void): () => void;
  transcribeEnvironment(): Promise<Result<TranscriptionEnvironment>>;
  transcribeStart(request: TranscribeRequest): Promise<Result<TranscribeResult>>;
  transcribeCancel(): Promise<Result<boolean>>;
  /** Diálogo nativo de destino; o renderer só recebe o nome do arquivo. */
  transcriptExport(request: TranscriptExportRequest): Promise<Result<{ fileName: string } | null>>;
  onTranscriptionStatus(listener: (status: TranscriptionStatus) => void): () => void;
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
