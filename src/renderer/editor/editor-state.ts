/**
 * Estado do documento aberto: histórico de projetos (fonte única dos clipes),
 * referência ao último estado salvo e seleção por ID estável. Puro e testável.
 */
import {
  canRedo,
  canUndo,
  commit,
  createHistory,
  redo,
  replacePresent,
  undo,
  type History,
} from '../../domain/history';
import type { Project } from '../../domain/project';
import type { Result } from '../../shared/result';

export interface EditorDocument {
  history: History<Project>;
  /** Instantâneo correspondente ao arquivo em disco (ou ao projeto recém-criado). */
  saved: Project;
  fileName: string | null;
  selectedClipId: string | null;
}

export type EditorState = EditorDocument | null;

export type EditorAction =
  | { type: 'load'; project: Project; fileName: string | null }
  | { type: 'close' }
  | { type: 'apply'; project: Project; select?: string | null }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'saved'; project: Project; fileName: string }
  | { type: 'select'; clipId: string | null };

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === 'load') {
    return {
      history: createHistory(action.project),
      saved: action.project,
      fileName: action.fileName,
      selectedClipId: null,
    };
  }
  if (!state) return state;
  switch (action.type) {
    case 'close':
      return null;
    case 'apply':
      return {
        ...state,
        history: commit(state.history, action.project),
        selectedClipId: action.select === undefined ? state.selectedClipId : action.select,
      };
    case 'undo':
      return { ...state, history: undo(state.history) };
    case 'redo':
      return { ...state, history: redo(state.history) };
    case 'saved':
      // Salvar só atualiza metadados (updatedAt); não é uma edição desfazível.
      return {
        ...state,
        history: replacePresent(state.history, action.project),
        saved: action.project,
        fileName: action.fileName,
      };
    case 'select':
      return { ...state, selectedClipId: action.clipId };
  }
}

export const currentProject = (state: EditorDocument) => state.history.present;

/** Alterado = estado atual difere do último salvo (desfazer até ele limpa a marca). */
export const isDirty = (state: EditorDocument) => state.history.present !== state.saved;

/** Clipe selecionado, se ainda existir (desfazer pode removê-lo). */
export function selectedClip(state: EditorDocument) {
  const id = state.selectedClipId;
  return id ? state.history.present.clips.find((c) => c.id === id) : undefined;
}

export const undoAvailable = (state: EditorDocument) => canUndo(state.history);
export const redoAvailable = (state: EditorDocument) => canRedo(state.history);

/** Converte resultado de operação de domínio em ação (ou erro para exibir). */
export function applyResult(
  result: Result<Project>,
  select?: string | null,
): { action: EditorAction } | { error: string; code: string } {
  if (!result.ok) return { error: result.error.message, code: result.error.code };
  return { action: { type: 'apply', project: result.value, select } };
}
