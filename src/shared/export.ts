/**
 * Estados da exportação (D-048) e transições permitidas. Compartilhado entre o
 * serviço (main) e a interface (renderer). `percent` = null quando a etapa não tem
 * progresso mensurável (nunca se inventa porcentagem).
 */
export type ExportState =
  | 'idle'
  | 'validating'
  | 'preparing'
  | 'rendering'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'canceled';

const ACTIVE: ExportState[] = ['validating', 'preparing', 'rendering', 'finalizing'];
const TERMINAL: ExportState[] = ['completed', 'failed', 'canceled'];

const TRANSITIONS: Record<ExportState, ExportState[]> = {
  idle: ['validating'],
  validating: ['preparing', 'failed', 'canceled'],
  preparing: ['rendering', 'failed', 'canceled'],
  rendering: ['finalizing', 'failed', 'canceled'],
  finalizing: ['completed', 'failed', 'canceled'],
  completed: ['validating'],
  failed: ['validating'],
  canceled: ['validating'],
};

export const canTransition = (from: ExportState, to: ExportState) => TRANSITIONS[from].includes(to);
export const isActive = (s: ExportState) => ACTIVE.includes(s);
export const isTerminal = (s: ExportState) => TERMINAL.includes(s);

export interface ExportStatus {
  jobId: number;
  state: ExportState;
  /** 0–100 durante a renderização; null quando indeterminado. */
  percent: number | null;
  renderedUs: number;
  totalUs: number;
  /** Mensagem legível (erro ou detalhe da etapa). */
  message: string | null;
  /** Nome do arquivo (sem pasta) quando concluído. */
  outputName: string | null;
}

export const IDLE_STATUS: ExportStatus = {
  jobId: 0,
  state: 'idle',
  percent: null,
  renderedUs: 0,
  totalUs: 0,
  message: null,
  outputName: null,
};

/** Percentual monotônico, limitado a [0, 99,9] durante a renderização (100 só após verificar). */
export function renderPercent(
  renderedUs: number,
  totalUs: number,
  previous: number | null,
): number {
  if (totalUs <= 0) return previous ?? 0;
  const raw = Math.min(99.9, Math.max(0, (renderedUs / totalUs) * 100));
  return Math.max(previous ?? 0, Math.round(raw * 10) / 10);
}

export interface ExportDestination {
  fileName: string;
  /** Já existe um arquivo com esse nome: exige confirmação explícita de substituição. */
  exists: boolean;
}

export interface ExportStartRequest {
  project: unknown;
  replaceExisting: boolean;
}
