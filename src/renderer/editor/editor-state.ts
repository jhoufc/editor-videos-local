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
import { emptyRegionAt, isGap, type TimelineGap } from '../../domain/gaps';
import type { Project } from '../../domain/project';
import { reconcileCaptions } from '../../domain/speech-ops';
import { reconcileTransitions } from '../../domain/transitions';
import type { Result } from '../../shared/result';

/** Lacuna selecionada: um ponto dela, pois a lacuna é derivada dos clipes (D-062). */
export interface GapSelection {
  trackId: string;
  atUs: number;
}

export interface EditorDocument {
  history: History<Project>;
  /** Instantâneo correspondente ao arquivo em disco (ou ao projeto recém-criado). */
  saved: Project;
  fileName: string | null;
  selectedClipId: string | null;
  /** Mutuamente exclusiva com `selectedClipId`. */
  selectedGap: GapSelection | null;
  /** Exclusiva com clipe e lacuna: o monitor edita um alvo por vez (T16). */
  selectedCaptionId: string | null;
  /** Transição selecionada na timeline (exclusiva com as demais seleções). */
  selectedTransitionId: string | null;
}

export type EditorState = EditorDocument | null;

export type EditorAction =
  | { type: 'load'; project: Project; fileName: string | null }
  | { type: 'close' }
  | { type: 'apply'; project: Project; select?: string | null }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'saved'; project: Project; fileName: string }
  | { type: 'select'; clipId: string | null }
  | { type: 'selectGap'; gap: GapSelection }
  | { type: 'selectCaption'; captionId: string }
  | { type: 'selectTransition'; transitionId: string | null };

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === 'load') {
    return {
      history: createHistory(action.project),
      saved: action.project,
      fileName: action.fileName,
      selectedClipId: null,
      selectedGap: null,
      selectedCaptionId: null,
      selectedTransitionId: null,
    };
  }
  if (!state) return state;
  switch (action.type) {
    case 'close':
      return null;
    case 'apply': {
      // Ponto único: toda edição mantém legendas ligadas e transições coerentes com os
      // clipes, no MESMO passo do histórico (desfazer restaura tudo junto).
      const before = state.history.present;
      const next = reconcileTransitions(before, reconcileCaptions(before, action.project));
      return {
        ...state,
        history: commit(state.history, next),
        selectedClipId: action.select === undefined ? state.selectedClipId : action.select,
        selectedGap: null,
        selectedTransitionId: next.transitions.some((t) => t.id === state.selectedTransitionId)
          ? state.selectedTransitionId
          : null,
      };
    }
    case 'undo':
      return { ...state, history: undo(state.history), selectedGap: null };
    case 'redo':
      return { ...state, history: redo(state.history), selectedGap: null };
    case 'saved':
      // Salvar só atualiza metadados (updatedAt); não é uma edição desfazível.
      return {
        ...state,
        history: replacePresent(state.history, action.project),
        saved: action.project,
        fileName: action.fileName,
      };
    case 'select':
      return {
        ...state,
        selectedClipId: action.clipId,
        selectedGap: null,
        selectedCaptionId: null,
        selectedTransitionId: null,
      };
    case 'selectGap':
      return {
        ...state,
        selectedClipId: null,
        selectedGap: action.gap,
        selectedCaptionId: null,
        selectedTransitionId: null,
      };
    case 'selectCaption':
      return {
        ...state,
        selectedClipId: null,
        selectedGap: null,
        selectedCaptionId: action.captionId,
        selectedTransitionId: null,
      };
    case 'selectTransition':
      return {
        ...state,
        selectedClipId: null,
        selectedGap: null,
        selectedCaptionId: null,
        selectedTransitionId: action.transitionId,
      };
  }
}

/** Transição selecionada, se ainda existir (desfazer pode removê-la). */
export function selectedTransition(state: EditorDocument) {
  const id = state.selectedTransitionId;
  return id ? state.history.present.transitions.find((t) => t.id === id) : undefined;
}

export const currentProject = (state: EditorDocument) => state.history.present;

/** Alterado = estado atual difere do último salvo (desfazer até ele limpa a marca). */
export const isDirty = (state: EditorDocument) => state.history.present !== state.saved;

/** Clipe selecionado, se ainda existir (desfazer pode removê-lo). */
export function selectedClip(state: EditorDocument) {
  const id = state.selectedClipId;
  return id ? state.history.present.clips.find((c) => c.id === id) : undefined;
}

/** Legenda selecionada, se ainda existir (desfazer pode removê-la). */
export function selectedCaption(state: EditorDocument) {
  const id = state.selectedCaptionId;
  return id ? state.history.present.captions.find((c) => c.id === id) : undefined;
}

/** Lacuna selecionada, se ainda existir no projeto atual. */
export function selectedGap(state: EditorDocument): TimelineGap | null {
  const gap = state.selectedGap;
  if (!gap) return null;
  const region = emptyRegionAt(state.history.present, gap.trackId, gap.atUs);
  return isGap(region) ? region : null;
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
