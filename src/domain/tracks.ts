/**
 * Faixas dinâmicas (CARTA 005.1, D-053). Operações puras, atômicas e desfazíveis
 * (cada uma devolve um novo Project validado ou erro, nunca estado parcial).
 *
 * Ordem canônica (D-026, mantida): `order` única no projeto; entre faixas de vídeo,
 * maior `order` = camada superior. Exibição: vídeos de cima para baixo, depois áudios
 * em `order` crescente. Faixas só se movem dentro do seu tipo (vídeos sempre acima).
 */
import { fail, ok, type Result } from '../shared/result';
import {
  DEFAULT_VOLUME,
  lockedTrackError,
  randomId,
  tracksForDisplay,
  validateProject,
  type IdFactory,
  type Project,
  type Track,
  type TrackKind,
} from './project';

/** Limite prático por tipo (evita crescimento acidental e mantém a timeline usável). */
export const MAX_TRACKS_PER_KIND = 16;
export const MAX_TRACK_NAME = 40;
const LABEL: Record<TrackKind, string> = { video: 'Vídeo', audio: 'Áudio' };

/** "Vídeo N"/"Áudio N" com N = maior número já usado no tipo + 1 (nunca repete). */
export function nextTrackName(project: Project, kind: TrackKind): string {
  const re = new RegExp(`^${LABEL[kind]} (\\d+)$`);
  const used = project.tracks
    .filter((t) => t.kind === kind)
    .map((t) => Number(re.exec(t.name)?.[1] ?? 0));
  return `${LABEL[kind]} ${Math.max(0, ...used) + 1}`;
}

function commit(project: Project, tracks: Track[], clips = project.clips): Result<Project> {
  const next: Project = { ...project, tracks, clips };
  const issues = validateProject(next);
  if (issues.length > 0) return fail('TRACK_INVALID', `Operação inválida: ${issues[0]}`);
  return ok(next);
}

/**
 * Cria uma faixa vazia. Vídeo nova = camada superior; áudio nova = última da lista.
 * Devolve também o ID criado (para operações compostas, ex.: inserir na nova faixa).
 */
export function addTrack(
  project: Project,
  kind: TrackKind,
  newId: IdFactory = randomId,
): Result<{ project: Project; trackId: string }> {
  if (project.tracks.filter((t) => t.kind === kind).length >= MAX_TRACKS_PER_KIND) {
    return fail(
      'TRACK_LIMIT',
      `Limite de ${MAX_TRACKS_PER_KIND} faixas de ${LABEL[kind].toLowerCase()} atingido.`,
    );
  }
  const track: Track = {
    id: newId(),
    projectId: project.id,
    kind,
    order: project.tracks.reduce((max, t) => Math.max(max, t.order), -1) + 1,
    name: nextTrackName(project, kind),
    muted: false,
    volume: DEFAULT_VOLUME,
    hidden: false,
    locked: false,
  };
  const result = commit(project, [...project.tracks, track]);
  return result.ok ? ok({ project: result.value, trackId: track.id }) : result;
}

/**
 * Cria uma faixa do mesmo tipo logo acima ou abaixo de `referenceId` NA EXIBIÇÃO. Reparte
 * os valores de `order` do tipo; faixas do outro tipo e clipes não mudam. Numa faixa de
 * vídeo, a posição decide a camada de composição.
 */
export function addTrackBeside(
  project: Project,
  referenceId: string,
  side: 'above' | 'below',
  newId: IdFactory = randomId,
): Result<{ project: Project; trackId: string }> {
  const reference = project.tracks.find((t) => t.id === referenceId);
  if (!reference) return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  const added = addTrack(project, reference.kind, newId);
  if (!added.ok) return added;
  const created = added.value.project.tracks.find((t) => t.id === added.value.trackId)!;
  const others = tracksForDisplay(added.value.project).filter(
    (t) => t.kind === reference.kind && t.id !== created.id,
  );
  const at = others.findIndex((t) => t.id === referenceId) + (side === 'above' ? 0 : 1);
  const display = [...others.slice(0, at), created, ...others.slice(at)];
  const orders = display.map((t) => t.order).sort((a, b) => a - b);
  // Exibição de vídeo é da maior `order` para a menor; a de áudio, o contrário.
  if (reference.kind === 'video') orders.reverse();
  const nextOrder = new Map(display.map((t, i) => [t.id, orders[i]!]));
  const result = commit(
    added.value.project,
    added.value.project.tracks.map((t) => ({ ...t, order: nextOrder.get(t.id) ?? t.order })),
  );
  return result.ok ? ok({ project: result.value, trackId: created.id }) : result;
}

export function renameTrack(project: Project, trackId: string, rawName: string): Result<Project> {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  const name = rawName.trim().replace(/\s+/g, ' ');
  if (name.length === 0) return fail('TRACK_NAME_EMPTY', 'O nome da faixa não pode ficar vazio.');
  if (name.length > MAX_TRACK_NAME) {
    return fail('TRACK_NAME_LONG', `Use até ${MAX_TRACK_NAME} caracteres.`);
  }
  if (name === track.name) return fail('EDIT_NOOP', 'Nada mudou.');
  const taken = project.tracks.some(
    (t) =>
      t.id !== trackId && t.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'),
  );
  if (taken) return fail('TRACK_NAME_TAKEN', `Já existe uma faixa chamada "${name}".`);
  return commit(
    project,
    project.tracks.map((t) => (t.id === trackId ? { ...t, name } : t)),
  );
}

/**
 * Move a faixa uma posição para cima/baixo NA EXIBIÇÃO, trocando `order` com a vizinha
 * do mesmo tipo. Para vídeo isso muda a prioridade de composição; para áudio, só a ordem
 * visual (a mixagem soma as fontes independentemente da ordem).
 */
export function moveTrack(
  project: Project,
  trackId: string,
  direction: 'up' | 'down',
): Result<Project> {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  const sameKind = tracksForDisplay(project).filter((t) => t.kind === track.kind);
  const index = sameKind.findIndex((t) => t.id === trackId);
  const neighbor = sameKind[direction === 'up' ? index - 1 : index + 1];
  if (!neighbor) {
    return fail(
      'TRACK_EDGE',
      direction === 'up' ? 'A faixa já é a primeira.' : 'A faixa já é a última.',
    );
  }
  return commit(
    project,
    project.tracks.map((t) =>
      t.id === track.id
        ? { ...t, order: neighbor.order }
        : t.id === neighbor.id
          ? { ...t, order: track.order }
          : t,
    ),
  );
}

/** Quantos clipes uma remoção afetaria (para a confirmação). */
export const clipsInTrack = (project: Project, trackId: string) =>
  project.clips.filter((c) => c.trackId === trackId).length;

/**
 * Remove a faixa e os clipes dela da timeline numa única operação (desfazível). Mídias
 * continuam na biblioteca; arquivos não são tocados. A confirmação para faixa ocupada é
 * responsabilidade da interface (ela informa `clipsInTrack`). Faixa bloqueada é recusada.
 */
export function removeTrack(project: Project, trackId: string): Result<Project> {
  if (!project.tracks.some((t) => t.id === trackId)) {
    return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  }
  const locked = lockedTrackError(project, trackId);
  if (locked) return locked;
  return commit(
    project,
    project.tracks.filter((t) => t.id !== trackId),
    project.clips.filter((c) => c.trackId !== trackId),
  );
}

/** Vazia = sem clipes no modelo; recolher, ocultar ou mutar não muda isso (T3). */
export const isTrackEmpty = (project: Project, trackId: string) =>
  !project.clips.some((c) => c.trackId === trackId);

/** Faixas que "Remover faixas vazias" alcança: bloqueadas ficam de fora (D-072). */
export const removableEmptyTracks = (project: Project) =>
  project.tracks.filter((t) => !t.locked && isTrackEmpty(project, t.id));

/**
 * Remove todas as faixas vazias e desbloqueadas numa única entrada do histórico. Faixas
 * mantidas conservam `order` (a ordem relativa não muda), nome e configurações.
 */
export function removeEmptyTracks(
  project: Project,
): Result<{ project: Project; removed: number; keptLocked: number }> {
  const removable = new Set(removableEmptyTracks(project).map((t) => t.id));
  if (removable.size === 0) return fail('TRACK_NONE_EMPTY', 'Não há faixas vazias para remover.');
  const keptLocked = project.tracks.filter((t) => t.locked && isTrackEmpty(project, t.id)).length;
  const result = commit(
    project,
    project.tracks.filter((t) => !removable.has(t.id)),
  );
  return result.ok ? ok({ project: result.value, removed: removable.size, keptLocked }) : result;
}
