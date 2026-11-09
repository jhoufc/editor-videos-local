import {
  parseWorkspacePrefs,
  STORAGE_KEY,
  DEFAULT_PREFS,
  type WorkspacePrefs,
} from './workspace-prefs';

/** `localStorage` pode falhar (perfil bloqueado ou cheio): nunca interrompe a edição. */
export function loadWorkspacePrefs(): WorkspacePrefs {
  try {
    return parseWorkspacePrefs(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveWorkspacePrefs(prefs: WorkspacePrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Segue com o estado em memória; só a preferência deixa de ser lembrada.
  }
}
