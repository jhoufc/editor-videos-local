/**
 * Preferências visuais do espaço de trabalho (CARTA 005.3, D-074). Ficam no perfil local
 * do aplicativo (`localStorage`), nunca no arquivo de projeto: não entram no histórico,
 * não marcam o projeto como alterado e não chegam ao renderizador.
 *
 * O conteúdo lido é tratado como não confiável: só números e booleanos validados, de
 * chaves com formato de UUID, são aceitos. Qualquer outra coisa cai no padrão.
 */
import type { GuideSelection } from '../../domain/guides';
import { isUuid } from '../../domain/project';

export const STORAGE_KEY = 'claro-cut.workspace.v1';

export const MIN_TRACK_HEIGHT = 32;
export const DEFAULT_TRACK_HEIGHT = 64;
export const EXPANDED_TRACK_HEIGHT = 120;
export const MAX_TRACK_HEIGHT = 200;
export const COLLAPSED_TRACK_HEIGHT = 26;
/** Abaixo disto o cabeçalho usa uma linha só, sem volume e medidor. */
export const COMPACT_HEADER_BELOW = 56;
/** Evita crescimento sem limite: só os projetos usados mais recentemente ficam guardados. */
export const MAX_REMEMBERED_PROJECTS = 40;

export interface TrackView {
  height: number;
  collapsed: boolean;
}

export const DEFAULT_TRACK_VIEW: Readonly<TrackView> = Object.freeze({
  height: DEFAULT_TRACK_HEIGHT,
  collapsed: false,
});

export interface GuidePrefs extends GuideSelection {
  /** Liga e desliga tudo sem perder a seleção (atalho G). */
  visible: boolean;
}

export interface WorkspacePrefs {
  guides: GuidePrefs;
  showProperties: boolean;
  /** projectId → trackId → aparência (só o que difere do padrão). */
  projects: Record<string, Record<string, TrackView>>;
}

export const DEFAULT_PREFS: WorkspacePrefs = {
  guides: {
    visible: false,
    thirds: true,
    centerHorizontal: false,
    centerVertical: false,
    safeArea: false,
  },
  showProperties: true,
  projects: {},
};

export function clampTrackHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_TRACK_HEIGHT;
  return Math.round(Math.min(MAX_TRACK_HEIGHT, Math.max(MIN_TRACK_HEIGHT, height)));
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

const isDefaultView = (view: TrackView) =>
  view.height === DEFAULT_TRACK_VIEW.height && view.collapsed === DEFAULT_TRACK_VIEW.collapsed;

function parseTrackView(raw: unknown): TrackView | null {
  if (!isObject(raw)) return null;
  const view: TrackView = {
    height:
      typeof raw.height === 'number' ? clampTrackHeight(raw.height) : DEFAULT_TRACK_VIEW.height,
    collapsed: bool(raw.collapsed, false),
  };
  return isDefaultView(view) ? null : view;
}

/** Nunca lança: conteúdo corrompido ou adulterado vira preferências padrão. */
export function parseWorkspacePrefs(text: string | null): WorkspacePrefs {
  if (!text) return DEFAULT_PREFS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return DEFAULT_PREFS;
  }
  if (!isObject(raw)) return DEFAULT_PREFS;
  const guides = isObject(raw.guides) ? raw.guides : {};
  const projects: WorkspacePrefs['projects'] = {};
  if (isObject(raw.projects)) {
    const entries = Object.entries(raw.projects).filter(([id]) => isUuid(id));
    for (const [projectId, tracks] of entries.slice(-MAX_REMEMBERED_PROJECTS)) {
      if (!isObject(tracks)) continue;
      const views: Record<string, TrackView> = {};
      for (const [trackId, view] of Object.entries(tracks)) {
        const parsed = isUuid(trackId) ? parseTrackView(view) : null;
        if (parsed) views[trackId] = parsed;
      }
      if (Object.keys(views).length > 0) projects[projectId] = views;
    }
  }
  const d = DEFAULT_PREFS.guides;
  return {
    guides: {
      visible: bool(guides.visible, d.visible),
      thirds: bool(guides.thirds, d.thirds),
      centerHorizontal: bool(guides.centerHorizontal, d.centerHorizontal),
      centerVertical: bool(guides.centerVertical, d.centerVertical),
      safeArea: bool(guides.safeArea, d.safeArea),
    },
    showProperties: bool(raw.showProperties, DEFAULT_PREFS.showProperties),
    projects,
  };
}

export const trackViewOf = (prefs: WorkspacePrefs, projectId: string, trackId: string): TrackView =>
  prefs.projects[projectId]?.[trackId] ?? DEFAULT_TRACK_VIEW;

function withProjectViews(
  prefs: WorkspacePrefs,
  projectId: string,
  views: Record<string, TrackView>,
): WorkspacePrefs {
  // Reinserir move o projeto para o fim: o corte descarta os menos recentes.
  const entries = Object.entries(prefs.projects).filter(([id]) => id !== projectId);
  if (Object.keys(views).length > 0) entries.push([projectId, views]);
  return { ...prefs, projects: Object.fromEntries(entries.slice(-MAX_REMEMBERED_PROJECTS)) };
}

export function withTrackView(
  prefs: WorkspacePrefs,
  projectId: string,
  trackId: string,
  change: Partial<TrackView>,
): WorkspacePrefs {
  const view = { ...trackViewOf(prefs, projectId, trackId), ...change };
  view.height = clampTrackHeight(view.height);
  const views = { ...prefs.projects[projectId] };
  delete views[trackId];
  if (!isDefaultView(view)) views[trackId] = view;
  return withProjectViews(prefs, projectId, views);
}

export type TrackViewCommand = 'collapse-all' | 'expand-all' | 'reset-heights';

export function withAllTrackViews(
  prefs: WorkspacePrefs,
  projectId: string,
  trackIds: readonly string[],
  command: TrackViewCommand,
): WorkspacePrefs {
  const views: Record<string, TrackView> = {};
  for (const id of trackIds) {
    const current = trackViewOf(prefs, projectId, id);
    const next: TrackView =
      command === 'reset-heights'
        ? { ...current, height: DEFAULT_TRACK_HEIGHT }
        : { ...current, collapsed: command === 'collapse-all' };
    if (!isDefaultView(next)) views[id] = next;
  }
  return withProjectViews(prefs, projectId, views);
}
