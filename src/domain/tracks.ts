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
  };
  const result = commit(project, [...project.tracks, track]);
  return result.ok ? ok({ project: result.value, trackId: track.id }) : result;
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
 * responsabilidade da interface (ela informa `clipsInTrack`).
 */
export function removeTrack(project: Project, trackId: string): Result<Project> {
  if (!project.tracks.some((t) => t.id === trackId)) {
    return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  }
  return commit(
    project,
    project.tracks.filter((t) => t.id !== trackId),
    project.clips.filter((c) => c.trackId !== trackId),
  );
}
