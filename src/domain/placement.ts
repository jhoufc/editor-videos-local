/**
 * Inserção inteligente (CARTA 005.1, D-054). Decide ONDE um clipe (novo ou movido)
 * vai parar sem apagar, sobrescrever nem deslocar nada.
 *
 * Regra determinística, avaliada a cada movimento do ponteiro (sem alterar o projeto):
 * 1. Destino compatível e livre no intervalo → ele.
 * 2. Destino compatível mas OCUPADO → a faixa compatível livre mais próxima do destino
 *    na ordem de exibição (empate: a de cima).
 * 3. Nenhuma livre → NOVA faixa do mesmo tipo (vídeo: camada superior; áudio: no fim),
 *    criada só ao soltar, na mesma operação do histórico.
 * 4. Destino de tipo incompatível → inválido (como antes: não se redireciona entre tipos).
 * 5. Sem faixa sob o ponteiro (timeline vazia ou área abaixo das faixas) → nova faixa.
 * 6. Faixa bloqueada: origem ou destino bloqueado → inválido; nunca é escolhida (T5).
 * O instante pretendido é sempre mantido; nenhum outro clipe muda.
 */
import { fail, ok, type Result } from '../shared/result';
import { moveClip, rangeIsFree } from './edit';
import {
  insertClip,
  randomId,
  tracksForDisplay,
  type IdFactory,
  type Project,
  type TrackKind,
} from './project';
import { addTrack, MAX_TRACKS_PER_KIND } from './tracks';
import type { Microseconds } from './time';

export type Placement =
  | { kind: 'existing'; trackId: string; redirected: boolean }
  | { kind: 'new'; trackKind: TrackKind }
  | { kind: 'invalid'; reason: string };

export interface PlacementRequest {
  mediaKind: TrackKind;
  startUs: Microseconds;
  durationUs: Microseconds;
  /** Faixa sob o ponteiro; null = área sem faixa (timeline vazia ou abaixo das faixas). */
  desiredTrackId: string | null;
  /** Clipe sendo movido (não colide consigo mesmo). */
  ignoreClipId?: string;
}

export function planPlacement(project: Project, req: PlacementRequest): Placement {
  const limitReached = () =>
    project.tracks.filter((t) => t.kind === req.mediaKind).length >= MAX_TRACKS_PER_KIND;
  const newTrack = (): Placement =>
    limitReached()
      ? {
          kind: 'invalid',
          reason: `Sem espaço livre e limite de ${MAX_TRACKS_PER_KIND} faixas atingido.`,
        }
      : { kind: 'new', trackKind: req.mediaKind };

  const moving = project.clips.find((c) => c.id === req.ignoreClipId);
  const origin = project.tracks.find((t) => t.id === moving?.trackId);
  if (origin?.locked) {
    return { kind: 'invalid', reason: `A faixa "${origin.name}" está bloqueada.` };
  }
  if (req.desiredTrackId === null) return newTrack();
  const display = tracksForDisplay(project);
  const desiredIndex = display.findIndex((t) => t.id === req.desiredTrackId);
  const desired = display[desiredIndex];
  if (!desired) return newTrack();
  if (desired.kind !== req.mediaKind) {
    return {
      kind: 'invalid',
      reason:
        req.mediaKind === 'video'
          ? `Vídeos só podem ir para faixas de vídeo (não "${desired.name}").`
          : `Áudios só podem ir para faixas de áudio (não "${desired.name}").`,
    };
  }
  if (desired.locked) {
    return { kind: 'invalid', reason: `A faixa "${desired.name}" está bloqueada.` };
  }
  const free = (trackId: string) =>
    rangeIsFree(project, trackId, req.startUs, req.durationUs, req.ignoreClipId);
  if (free(desired.id)) return { kind: 'existing', trackId: desired.id, redirected: false };
  const candidates = display
    .map((t, i) => ({ t, distance: Math.abs(i - desiredIndex), above: i < desiredIndex }))
    .filter(({ t }) => t.kind === req.mediaKind && !t.locked && t.id !== desired.id && free(t.id))
    .sort((a, b) => a.distance - b.distance || Number(b.above) - Number(a.above));
  const best = candidates[0];
  if (best) return { kind: 'existing', trackId: best.t.id, redirected: true };
  return newTrack();
}

/** Resolve a faixa do plano (criando-a se preciso) — parte comum de inserir e mover. */
function resolveTrack(
  project: Project,
  placement: Placement,
  newId: IdFactory,
): Result<{ project: Project; trackId: string; created: boolean }> {
  if (placement.kind === 'invalid') return fail('PLACEMENT_INVALID', placement.reason);
  if (placement.kind === 'existing') {
    return ok({ project, trackId: placement.trackId, created: false });
  }
  const added = addTrack(project, placement.trackKind, newId);
  return added.ok ? ok({ ...added.value, created: true }) : added;
}

/** Insere a mídia segundo o plano: criar faixa + inserir = UMA operação. */
export function insertWithPlacement(
  project: Project,
  input: { assetId: string; startUs: Microseconds; clipId?: string },
  placement: Placement,
  newId: IdFactory = randomId,
): Result<{ project: Project; trackId: string; created: boolean }> {
  const target = resolveTrack(project, placement, newId);
  if (!target.ok) return target;
  const inserted = insertClip(
    target.value.project,
    {
      trackId: target.value.trackId,
      assetId: input.assetId,
      timelineStartUs: input.startUs,
      clipId: input.clipId,
    },
    newId,
  );
  return inserted.ok ? ok({ ...target.value, project: inserted.value }) : inserted;
}

/** Move o clipe segundo o plano (pode criar faixa), numa única operação. */
export function moveWithPlacement(
  project: Project,
  clipId: string,
  startUs: Microseconds,
  placement: Placement,
  newId: IdFactory = randomId,
): Result<{ project: Project; trackId: string; created: boolean }> {
  const target = resolveTrack(project, placement, newId);
  if (!target.ok) return target;
  const moved = moveClip(target.value.project, clipId, startUs, target.value.trackId);
  return moved.ok ? ok({ ...target.value, project: moved.value }) : moved;
}
