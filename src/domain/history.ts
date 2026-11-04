/**
 * Histórico de desfazer/refazer por instantâneos imutáveis (D-014).
 * Cada `commit` é uma entrada lógica; arrastes só fazem commit ao soltar.
 * Os instantâneos são os próprios objetos Project, com compartilhamento estrutural.
 */
export const HISTORY_LIMIT = 100;

export interface History<T> {
  past: readonly T[];
  present: T;
  future: readonly T[];
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** Nova edição: empilha o presente, descarta o ramo de refazer e respeita o limite. */
export function commit<T>(history: History<T>, next: T, limit = HISTORY_LIMIT): History<T> {
  if (next === history.present) return history;
  const past = [...history.past, history.present];
  return { past: past.slice(Math.max(0, past.length - limit)), present: next, future: [] };
}

export function undo<T>(history: History<T>): History<T> {
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redo<T>(history: History<T>): History<T> {
  const [next, ...rest] = history.future;
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: rest };
}

/** Substitui o presente sem criar entrada (ex.: atualizar updatedAt ao salvar). */
export function replacePresent<T>(history: History<T>, present: T): History<T> {
  return { ...history, present };
}

export const canUndo = <T>(h: History<T>) => h.past.length > 0;
export const canRedo = <T>(h: History<T>) => h.future.length > 0;
