/**
 * Transições entre clipes (CARTA 008, docs/22). Domínio puro: modelo, elegibilidade,
 * janela em quadros, material extra ("alças") e congelamento, reconciliação após edições
 * e a ÚNICA descrição visual/sonora usada pela prévia e pela exportação.
 *
 * Modelo (D-100): a transição é centrada no corte e NÃO muda o tempo da sequência.
 * Durante a janela, o clipe que sai continua além da saída e o que entra começa antes da
 * entrada, lendo material existente da mídia. Sem material, o quadro da borda congela.
 *
 * Tempo: a janela é um número inteiro de quadros do projeto (D-044). O progresso de um
 * instante t é (t − início) / duração; no quadro i da janela ele vale exatamente i / n.
 */
import { fail, ok, type Result } from '../shared/result';
import { activeMatte } from './matte';
import {
  clipTimelineEndUs,
  isUuid,
  lockedTrackError,
  randomId,
  type Clip,
  type IdFactory,
  type MediaAsset,
  type Project,
  type Rational,
} from './project';
import { frameToUs, nearestFrame, type Microseconds } from './time';

export const BETWEEN_KINDS = [
  'dissolve',
  'dip-black',
  'dip-white',
  'wipe-left',
  'wipe-right',
  'slide-left',
  'slide-right',
] as const;
export const EDGE_KINDS = ['fade-in', 'fade-out'] as const;
export type BetweenKind = (typeof BETWEEN_KINDS)[number];
export type EdgeKind = (typeof EDGE_KINDS)[number];
export type TransitionKind = BetweenKind | EdgeKind;

/**
 * Entre clipes: `fromClipId` sai e `toClipId` entra (mesma faixa, adjacentes).
 * Surgir (`fade-in`): só `toClipId`. Sumir (`fade-out`): só `fromClipId`.
 * A faixa não é guardada: é sempre a dos clipes (nada para dessincronizar).
 */
export interface Transition {
  id: string;
  kind: TransitionKind;
  /** Duração total da janela, já alinhada a quadros inteiros do projeto. */
  durationUs: Microseconds;
  fromClipId: string | null;
  toClipId: string | null;
}

export const TRANSITION_MIN_FRAMES = 2;
export const TRANSITION_MAX_US = 3_000_000;
export const TRANSITION_DEFAULT_US = 500_000;

export interface TransitionInfo {
  kind: TransitionKind;
  label: string;
  hint: string;
}

/** Catálogo fechado (R1). A ordem é a da interface. */
export const TRANSITION_CATALOG: readonly TransitionInfo[] = [
  { kind: 'dissolve', label: 'Dissolver', hint: 'Uma imagem se mistura suavemente à outra.' },
  { kind: 'dip-black', label: 'Escurecer', hint: 'Passa pelo preto entre os clipes.' },
  { kind: 'dip-white', label: 'Clarear', hint: 'Passa pelo branco entre os clipes.' },
  {
    kind: 'wipe-left',
    label: 'Cortina ←',
    hint: 'O próximo clipe é revelado da direita para a esquerda.',
  },
  {
    kind: 'wipe-right',
    label: 'Cortina →',
    hint: 'O próximo clipe é revelado da esquerda para a direita.',
  },
  {
    kind: 'slide-left',
    label: 'Deslizar ←',
    hint: 'O próximo clipe empurra o atual para a esquerda.',
  },
  {
    kind: 'slide-right',
    label: 'Deslizar →',
    hint: 'O próximo clipe empurra o atual para a direita.',
  },
  {
    kind: 'fade-in',
    label: 'Surgir',
    hint: 'O clipe aparece aos poucos (do preto, se não houver nada abaixo).',
  },
  {
    kind: 'fade-out',
    label: 'Sumir',
    hint: 'O clipe desaparece aos poucos (para o preto, se não houver nada abaixo).',
  },
];

export const isBetweenKind = (k: unknown): k is BetweenKind =>
  (BETWEEN_KINDS as readonly unknown[]).includes(k);
export const isEdgeKind = (k: unknown): k is EdgeKind =>
  (EDGE_KINDS as readonly unknown[]).includes(k);
export const transitionLabel = (kind: TransitionKind) =>
  TRANSITION_CATALOG.find((t) => t.kind === kind)?.label ?? kind;

/** Forma válida (sem consultar clipes): o que o arquivo e o IPC podem carregar. */
export function isValidTransitionShape(value: unknown): value is Transition {
  if (typeof value !== 'object' || value === null) return false;
  const t = value as Record<string, unknown>;
  const ref = (v: unknown) => v === null || isUuid(v);
  if (!isUuid(t.id) || !ref(t.fromClipId) || !ref(t.toClipId)) return false;
  if (typeof t.durationUs !== 'number' || !Number.isSafeInteger(t.durationUs)) return false;
  if (t.durationUs <= 0 || t.durationUs > TRANSITION_MAX_US + 100_000) return false;
  if (isBetweenKind(t.kind)) {
    return t.fromClipId !== null && t.toClipId !== null && t.fromClipId !== t.toClipId;
  }
  if (t.kind === 'fade-in') return t.fromClipId === null && t.toClipId !== null;
  if (t.kind === 'fade-out') return t.fromClipId !== null && t.toClipId === null;
  return false;
}

// ---- quadros ----

const maxFrames = (fps: Rational) =>
  Math.max(TRANSITION_MIN_FRAMES, nearestFrame(TRANSITION_MAX_US, fps));
/** Quadros da janela para uma duração (sempre ≥ mínimo). */
export const framesOf = (durationUs: Microseconds, fps: Rational) =>
  Math.max(TRANSITION_MIN_FRAMES, nearestFrame(durationUs, fps));

const startFrameOf = (clip: Clip, fps: Rational) => nearestFrame(clip.timelineStartUs, fps);
const endFrameOf = (clip: Clip, fps: Rational) => nearestFrame(clipTimelineEndUs(clip), fps);

export interface TransitionWindow {
  startFrame: number;
  frames: number;
  startUs: Microseconds;
  endUs: Microseconds;
}

const windowFrom = (startFrame: number, frames: number, fps: Rational): TransitionWindow => ({
  startFrame,
  frames,
  startUs: frameToUs(startFrame, fps),
  endUs: frameToUs(startFrame + frames, fps),
});

/** Janela de uma transição com `frames` quadros (antes de checar se cabe). */
function rawWindow(
  kind: TransitionKind,
  from: Clip | undefined,
  to: Clip | undefined,
  frames: number,
  fps: Rational,
): TransitionWindow | null {
  if (isBetweenKind(kind)) {
    if (!from || !to) return null;
    const cut = endFrameOf(from, fps);
    return windowFrom(cut - Math.floor(frames / 2), frames, fps);
  }
  if (kind === 'fade-in') return to ? windowFrom(startFrameOf(to, fps), frames, fps) : null;
  return from ? windowFrom(endFrameOf(from, fps) - frames, frames, fps) : null;
}

// ---- elegibilidade ----

interface Edges {
  from: Clip | undefined;
  to: Clip | undefined;
}

function clipsOf(project: Project, t: Pick<Transition, 'fromClipId' | 'toClipId'>): Edges {
  const find = (id: string | null) => (id ? project.clips.find((c) => c.id === id) : undefined);
  return { from: find(t.fromClipId), to: find(t.toClipId) };
}

/** Problema estrutural (sem olhar a duração): clipes, faixa e adjacência. */
function structuralProblem(
  project: Project,
  kind: TransitionKind,
  { from, to }: Edges,
  wantFrom: boolean,
  wantTo: boolean,
): string | null {
  if ((wantFrom && !from) || (wantTo && !to)) return 'Clipe da transição não existe mais.';
  const clips = [from, to].filter((c): c is Clip => c !== undefined);
  const trackId = clips[0]!.trackId;
  if (clips.some((c) => c.trackId !== trackId)) {
    return 'Transições só ligam clipes da mesma faixa.';
  }
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'video') return 'Transições só existem em faixas de vídeo.';
  if (isBetweenKind(kind)) {
    const fps = project.fps;
    if (endFrameOf(from!, fps) !== startFrameOf(to!, fps)) {
      return 'Os clipes precisam estar encostados (sem espaço entre eles).';
    }
  }
  return null;
}

/** Quadros de um clipe ocupados pela transição da outra borda (excluindo `ignoreId`). */
function coverage(
  project: Project,
  clip: Clip,
  edge: 'start' | 'end',
  transitions: readonly Transition[],
  ignoreIds: ReadonlySet<string>,
): number {
  const fps = project.fps;
  const owner = transitions.find(
    (t) =>
      !ignoreIds.has(t.id) &&
      (edge === 'start' ? t.toClipId === clip.id : t.fromClipId === clip.id),
  );
  if (!owner) return 0;
  const { from, to } = clipsOf(project, owner);
  const w = rawWindow(owner.kind, from, to, framesOf(owner.durationUs, fps), fps);
  if (!w) return 0;
  return edge === 'start'
    ? Math.max(0, w.startFrame + w.frames - startFrameOf(clip, fps))
    : Math.max(0, endFrameOf(clip, fps) - w.startFrame);
}

/**
 * Maior número de quadros que cabe: cada lado precisa de quadros próprios do clipe que não
 * estejam ocupados pela transição da outra borda dele. Respeita o máximo de 3 s.
 */
function maxFramesFor(
  project: Project,
  kind: TransitionKind,
  { from, to }: Edges,
  transitions: readonly Transition[],
  ignoreIds: ReadonlySet<string>,
): number {
  const fps = project.fps;
  const span = (c: Clip) => endFrameOf(c, fps) - startFrameOf(c, fps);
  const cap = maxFrames(fps);
  if (isBetweenKind(kind)) {
    const before = span(from!) - coverage(project, from!, 'start', transitions, ignoreIds);
    const after = span(to!) - coverage(project, to!, 'end', transitions, ignoreIds);
    let best = 0;
    for (let n = TRANSITION_MIN_FRAMES; n <= cap; n++) {
      if (Math.floor(n / 2) <= before && Math.ceil(n / 2) <= after) best = n;
    }
    return best;
  }
  const clip = (kind === 'fade-in' ? to : from)!;
  const other = coverage(
    project,
    clip,
    kind === 'fade-in' ? 'end' : 'start',
    transitions,
    ignoreIds,
  );
  return Math.min(cap, span(clip) - other);
}

export interface TransitionLimits {
  minUs: Microseconds;
  maxUs: Microseconds;
  minFrames: number;
  maxFrames: number;
}

function limitsFrom(maxN: number, fps: Rational): TransitionLimits | null {
  if (maxN < TRANSITION_MIN_FRAMES) return null;
  return {
    minFrames: TRANSITION_MIN_FRAMES,
    maxFrames: maxN,
    minUs: frameToUs(TRANSITION_MIN_FRAMES, fps),
    maxUs: frameToUs(maxN, fps),
  };
}

/** Limites de duração de uma transição existente (para campo e arraste). */
export function transitionLimits(project: Project, id: string): TransitionLimits | null {
  const t = project.transitions.find((x) => x.id === id);
  if (!t) return null;
  const edges = clipsOf(project, t);
  if (structuralProblem(project, t.kind, edges, t.fromClipId !== null, t.toClipId !== null)) {
    return null;
  }
  return limitsFrom(
    maxFramesFor(project, t.kind, edges, project.transitions, new Set([t.id])),
    project.fps,
  );
}

/** Transições que ocupam as mesmas bordas de clipe que `candidate` (serão substituídas). */
function occupants(
  transitions: readonly Transition[],
  candidate: Pick<Transition, 'fromClipId' | 'toClipId'>,
) {
  return transitions.filter(
    (t) =>
      (candidate.fromClipId !== null && t.fromClipId === candidate.fromClipId) ||
      (candidate.toClipId !== null && t.toClipId === candidate.toClipId),
  );
}

// ---- operações ----

export interface ApplyTransitionInput {
  kind: TransitionKind;
  fromClipId: string | null;
  toClipId: string | null;
  durationUs?: Microseconds;
}

const trackOf = (project: Project, edges: Edges) => (edges.from ?? edges.to)?.trackId;

function lockedProblem(project: Project, edges: Edges) {
  const trackId = trackOf(project, edges);
  return trackId ? lockedTrackError(project, trackId) : null;
}

/**
 * Aplica (ou substitui) a transição nas bordas indicadas. Transições que já ocupam essas
 * bordas são trocadas pela nova; a duração pedida é reduzida ao que cabe.
 */
export function applyTransition(
  project: Project,
  input: ApplyTransitionInput,
  newId: IdFactory = randomId,
): Result<Project> {
  const { kind } = input;
  const shapeOk = isBetweenKind(kind)
    ? input.fromClipId !== null && input.toClipId !== null
    : kind === 'fade-in'
      ? input.toClipId !== null && input.fromClipId === null
      : kind === 'fade-out' && input.fromClipId !== null && input.toClipId === null;
  if (!shapeOk) return fail('TRANSITION_INVALID', 'Transição inválida para esta posição.');
  const edges = clipsOf(project, input);
  const problem = structuralProblem(
    project,
    kind,
    edges,
    input.fromClipId !== null,
    input.toClipId !== null,
  );
  if (problem) return fail('TRANSITION_INELIGIBLE', problem);
  const locked = lockedProblem(project, edges);
  if (locked) return locked;
  const replaced = occupants(project.transitions, input);
  const ignore = new Set(replaced.map((t) => t.id));
  const maxN = maxFramesFor(project, kind, edges, project.transitions, ignore);
  if (maxN < TRANSITION_MIN_FRAMES) {
    return fail(
      'TRANSITION_TOO_SHORT',
      'Os clipes são curtos demais para uma transição aqui (mínimo de 2 quadros).',
    );
  }
  const fps = project.fps;
  const keep = replaced.find((t) => isBetweenKind(t.kind) === isBetweenKind(kind));
  const wanted = input.durationUs ?? keep?.durationUs ?? TRANSITION_DEFAULT_US;
  const frames = Math.min(framesOf(wanted, fps), maxN);
  const transition: Transition = {
    id: keep?.id ?? newId(),
    kind,
    durationUs: frameToUs(frames, fps),
    fromClipId: input.fromClipId,
    toClipId: input.toClipId,
  };
  if (
    !isUuid(transition.id) ||
    project.transitions.some((t) => t.id === transition.id && !ignore.has(t.id))
  ) {
    return fail('TRANSITION_INVALID', 'Identificador de transição inválido.');
  }
  return ok({
    ...project,
    transitions: [...project.transitions.filter((t) => !ignore.has(t.id)), transition],
  });
}

function updateTransition(
  project: Project,
  id: string,
  change: (t: Transition, edges: Edges) => Result<Transition>,
): Result<Project> {
  const current = project.transitions.find((t) => t.id === id);
  if (!current) return fail('TRANSITION_NOT_FOUND', 'Transição não encontrada.');
  const edges = clipsOf(project, current);
  const locked = lockedProblem(project, edges);
  if (locked) return locked;
  const next = change(current, edges);
  if (!next.ok) return next;
  if (next.value === current) return ok(project);
  return ok({
    ...project,
    transitions: project.transitions.map((t) => (t.id === id ? next.value : t)),
  });
}

/** Nova duração, alinhada ao quadro; fora dos limites é erro (a interface limita antes). */
export function setTransitionDuration(
  project: Project,
  id: string,
  durationUs: Microseconds,
): Result<Project> {
  return updateTransition(project, id, (t) => {
    const limits = transitionLimits(project, id);
    if (!limits) return fail('TRANSITION_INELIGIBLE', 'A transição não cabe mais nestes clipes.');
    if (!Number.isFinite(durationUs)) return fail('TRANSITION_DURATION', 'Duração inválida.');
    const frames = Math.max(TRANSITION_MIN_FRAMES, nearestFrame(durationUs, project.fps));
    if (frames > limits.maxFrames) {
      return fail(
        'TRANSITION_DURATION',
        `Duração máxima aqui: ${(limits.maxUs / 1_000_000).toFixed(2).replace('.', ',')} s.`,
      );
    }
    const value = frameToUs(frames, project.fps);
    return ok(value === t.durationUs ? t : { ...t, durationUs: value });
  });
}

/** Troca o efeito mantendo posição e duração (entre clipes ↔ entre clipes; borda ↔ mesma borda). */
export function setTransitionKind(
  project: Project,
  id: string,
  kind: TransitionKind,
): Result<Project> {
  return updateTransition(project, id, (t) => {
    if (t.kind === kind) return ok(t);
    const compatible = isBetweenKind(t.kind) ? isBetweenKind(kind) : t.kind === kind;
    if (!compatible) return fail('TRANSITION_KIND', 'Este efeito não se aplica a esta posição.');
    return ok({ ...t, kind });
  });
}

export function removeTransition(project: Project, id: string): Result<Project> {
  const current = project.transitions.find((t) => t.id === id);
  if (!current) return fail('TRANSITION_NOT_FOUND', 'Transição não encontrada.');
  const locked = lockedProblem(project, clipsOf(project, current));
  if (locked) return locked;
  return ok({ ...project, transitions: project.transitions.filter((t) => t.id !== id) });
}

// ---- alvos na interface ----

export interface Junction {
  fromClipId: string;
  toClipId: string;
  /** Instante do corte na timeline. */
  atUs: Microseconds;
}

/** Junções da faixa: pares de clipes encostados (mesmo quadro), em ordem. */
export function junctionsOf(project: Project, trackId: string): Junction[] {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'video') return [];
  const clips = project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  const fps = project.fps;
  const result: Junction[] = [];
  for (let i = 1; i < clips.length; i++) {
    const a = clips[i - 1]!;
    const b = clips[i]!;
    if (endFrameOf(a, fps) === startFrameOf(b, fps)) {
      result.push({ fromClipId: a.id, toClipId: b.id, atUs: b.timelineStartUs });
    }
  }
  return result;
}

/**
 * Onde aplicar um efeito escolhido no painel ou solto na faixa:
 * - entre clipes: a junção do clipe mais próxima (do instante, se houver; senão a do fim);
 * - Surgir: início do clipe; Sumir: fim do clipe.
 */
export function targetFor(
  project: Project,
  kind: TransitionKind,
  at: { clipId: string; timeUs?: Microseconds } | { trackId: string; timeUs: Microseconds },
): Result<ApplyTransitionInput> {
  const clip =
    'clipId' in at
      ? project.clips.find((c) => c.id === at.clipId)
      : project.clips.find(
          (c) =>
            c.trackId === at.trackId &&
            c.timelineStartUs <= at.timeUs &&
            at.timeUs < clipTimelineEndUs(c),
        );
  if (!clip) {
    return fail(
      'TRANSITION_NO_TARGET',
      'Selecione um clipe de vídeo (ou solte o efeito sobre ele).',
    );
  }
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (track?.kind !== 'video')
    return fail('TRANSITION_INELIGIBLE', 'Transições só existem em faixas de vídeo.');
  if (kind === 'fade-in') return ok({ kind, fromClipId: null, toClipId: clip.id });
  if (kind === 'fade-out') return ok({ kind, fromClipId: clip.id, toClipId: null });
  const own = junctionsOf(project, clip.trackId).filter(
    (j) => j.fromClipId === clip.id || j.toClipId === clip.id,
  );
  if (own.length === 0) {
    return fail(
      'TRANSITION_NO_NEIGHBOR',
      'Encoste outro clipe a este, na mesma faixa, para aplicar uma transição entre eles.',
    );
  }
  const t = at.timeUs;
  const chosen =
    t === undefined
      ? (own.find((j) => j.fromClipId === clip.id) ?? own[0]!)
      : own.reduce((best, j) => (Math.abs(j.atUs - t) < Math.abs(best.atUs - t) ? j : best));
  return ok({ kind, fromClipId: chosen.fromClipId, toClipId: chosen.toClipId });
}

// ---- reconciliação ----

export interface ReconcileReport {
  project: Project;
  removed: number;
  shortened: number;
}

/**
 * Mantém as transições coerentes depois de QUALQUER edição (R4), num só lugar:
 * - divisão: a borda final do clipe original passa à parte direita (ID novo);
 * - clipes ausentes, em faixas diferentes, fora de vídeo ou afastados → removida;
 * - duração que não cabe → reduzida ao máximo; abaixo de 2 quadros → removida;
 * - duas transições na mesma borda → fica a primeira.
 * Nunca aumenta durações, então é idempotente. Mantém a mesma referência se nada mudou.
 */
export function reconcileTransitionsReport(before: Project, after: Project): ReconcileReport {
  if (after.transitions.length === 0) return { project: after, removed: 0, shortened: 0 };
  const known = new Set(before.clips.map((c) => c.id));
  const fps = after.fps;
  let removed = 0;
  let shortened = 0;
  let changed = false;

  // 1. Divisão: a borda final segue para o clipe novo que termina onde o original terminava.
  let list = after.transitions.map((t) => {
    if (t.fromClipId === null) return t;
    const old = before.clips.find((c) => c.id === t.fromClipId);
    const now = after.clips.find((c) => c.id === t.fromClipId);
    if (!old || !now || clipTimelineEndUs(old) === clipTimelineEndUs(now)) return t;
    const heir = after.clips.find(
      (c) =>
        !known.has(c.id) &&
        c.trackId === old.trackId &&
        c.assetId === old.assetId &&
        clipTimelineEndUs(c) === clipTimelineEndUs(old),
    );
    if (!heir) return t;
    changed = true;
    return { ...t, fromClipId: heir.id };
  });

  // 2. Estrutura e bordas únicas.
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  list = list.filter((t) => {
    const edges = clipsOf(after, t);
    const bad =
      !isValidTransitionShape(t) ||
      structuralProblem(after, t.kind, edges, t.fromClipId !== null, t.toClipId !== null) !==
        null ||
      (t.fromClipId !== null && usedFrom.has(t.fromClipId)) ||
      (t.toClipId !== null && usedTo.has(t.toClipId));
    if (bad) {
      removed += 1;
      changed = true;
      return false;
    }
    if (t.fromClipId) usedFrom.add(t.fromClipId);
    if (t.toClipId) usedTo.add(t.toClipId);
    return true;
  });

  // 3. Duração: alinhada ao quadro e limitada ao que cabe, em ordem estável.
  for (let i = 0; i < list.length; i++) {
    const t = list[i]!;
    const maxN = maxFramesFor(after, t.kind, clipsOf(after, t), list, new Set([t.id]));
    const frames = framesOf(t.durationUs, fps);
    if (maxN < TRANSITION_MIN_FRAMES) {
      list.splice(i, 1);
      i -= 1;
      removed += 1;
      changed = true;
      continue;
    }
    const target = frameToUs(Math.min(frames, maxN), fps);
    if (frames > maxN) shortened += 1;
    if (target !== t.durationUs) {
      list[i] = { ...t, durationUs: target };
      changed = true;
    }
  }

  return changed
    ? { project: { ...after, transitions: list }, removed, shortened }
    : { project: after, removed: 0, shortened: 0 };
}

export const reconcileTransitions = (before: Project, after: Project): Project =>
  reconcileTransitionsReport(before, after).project;

/** Texto do aviso discreto depois de uma edição que mexeu em transições. */
export function reconcileNotice({ removed, shortened }: ReconcileReport): string | null {
  const parts: string[] = [];
  if (removed > 0) {
    parts.push(
      removed === 1 ? '1 transição foi removida' : `${removed} transições foram removidas`,
    );
  }
  if (shortened > 0) {
    parts.push(
      shortened === 1 ? '1 transição foi encurtada' : `${shortened} transições foram encurtadas`,
    );
  }
  return parts.length ? `${parts.join(' e ')} para caber nos clipes.` : null;
}

// ---- resolução por instante (prévia e exportação) ----

/** Trecho da mídia que existe para leitura: o resultado com alfa, se houver, ou o arquivo. */
export function availableSource(
  clip: Clip,
  asset: MediaAsset,
): { lo: Microseconds; hi: Microseconds } {
  const matte = activeMatte(clip);
  return matte ? { lo: matte.rangeStartUs, hi: matte.rangeEndUs } : { lo: 0, hi: asset.durationUs };
}

/** Instante da mídia SEM limitar ao intervalo editado (a transição usa as alças). */
export const rawSourceUs = (clip: Clip, t: Microseconds) =>
  clip.sourceInUs + Math.round((t - clip.timelineStartUs) * clip.speed);

export interface TransitionSide {
  clip: Clip;
  asset: MediaAsset;
  /** Instante da mídia exibido, dentro do material disponível. */
  sourceUs: Microseconds;
  /** Sem material neste instante: a borda está congelada. */
  frozen: boolean;
}

export interface ActiveTransition {
  transition: Transition;
  window: TransitionWindow;
  /** 0 no início da janela, tendendo a 1 no fim. */
  progress: number;
  from: TransitionSide | null;
  to: TransitionSide | null;
}

export interface PlacedTransition {
  transition: Transition;
  window: TransitionWindow;
  trackId: string;
}

/** O projeto é imutável: a prévia consulta a cada quadro sem recalcular. */
const placedCache = new WeakMap<Project, PlacedTransition[]>();

/** Transições válidas do projeto, com a janela de cada uma (defensivo: reconcilia antes). */
export function effectiveTransitions(project: Project): PlacedTransition[] {
  const cached = placedCache.get(project);
  if (cached) return cached;
  const clean = reconcileTransitions(project, project);
  const fps = clean.fps;
  const placed = clean.transitions.flatMap((transition) => {
    const edges = clipsOf(clean, transition);
    const window = rawWindow(
      transition.kind,
      edges.from,
      edges.to,
      framesOf(transition.durationUs, fps),
      fps,
    );
    const trackId = trackOf(clean, edges);
    return window && trackId ? [{ transition, window, trackId }] : [];
  });
  placedCache.set(project, placed);
  return placed;
}

export function sideAt(
  project: Project,
  clip: Clip | undefined,
  t: Microseconds,
): TransitionSide | null {
  if (!clip) return null;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (!asset || asset.status !== 'ready') return null;
  const { lo, hi } = availableSource(clip, asset);
  const raw = rawSourceUs(clip, t);
  return {
    clip,
    asset,
    sourceUs: Math.min(Math.max(raw, lo), hi - 1),
    frozen: raw < lo || raw >= hi,
  };
}

/** Transição ativa na faixa em `t`, se houver. Intervalo da janela: [início, fim). */
export function activeTransitionOnTrack(
  project: Project,
  trackId: string,
  t: Microseconds,
  list = effectiveTransitions(project),
): ActiveTransition | null {
  const hit = list.find(
    (e) => e.trackId === trackId && e.window.startUs <= t && t < e.window.endUs,
  );
  if (!hit) return null;
  const { transition, window } = hit;
  const edges = clipsOf(project, transition);
  return {
    transition,
    window,
    progress: (t - window.startUs) / (window.endUs - window.startUs),
    from: sideAt(project, edges.from, t),
    to: sideAt(project, edges.to, t),
  };
}

/** Quanto de cada lado é congelado por falta de material (aviso da interface, R2). */
export function transitionFreeze(
  project: Project,
  id: string,
): { fromUs: Microseconds; toUs: Microseconds } {
  const hit = effectiveTransitions(project).find((e) => e.transition.id === id);
  if (!hit) return { fromUs: 0, toUs: 0 };
  const edges = clipsOf(project, hit.transition);
  const missing = (clip: Clip | undefined, side: 'from' | 'to') => {
    if (!clip) return 0;
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset) return 0;
    const { lo, hi } = availableSource(clip, asset);
    if (side === 'from') {
      const reach = rawSourceUs(clip, hit.window.endUs);
      return reach > hi ? Math.round((reach - hi) / clip.speed) : 0;
    }
    const reach = rawSourceUs(clip, hit.window.startUs);
    return reach < lo ? Math.round((lo - reach) / clip.speed) : 0;
  };
  return { fromUs: missing(edges.from, 'from'), toUs: missing(edges.to, 'to') };
}

// ---- aparência e som: a fonte única (R5, R7) ----

export interface SideVisual {
  opacity: number;
  /** Faixa horizontal visível do canvas, em frações da largura: [clipLeft, clipRight). */
  clipLeft: number;
  clipRight: number;
  /** Deslocamento horizontal, em frações da largura do canvas. */
  shiftX: number;
}

export interface TransitionVisual {
  from: SideVisual | null;
  to: SideVisual | null;
  /** Cor sólida que cobre o canvas (mergulhos), com sua opacidade. */
  color: { hex: '#000000' | '#ffffff'; opacity: number } | null;
}

const side = (partial: Partial<SideVisual> = {}): SideVisual => ({
  opacity: 1,
  clipLeft: 0,
  clipRight: 1,
  shiftX: 0,
  ...partial,
});

/**
 * Aparência no progresso `p`. Lados e cor se SOMAM (luz aditiva, alfa pré-multiplicado):
 * na prévia, `mix-blend-mode: plus-lighter` num grupo isolado; na exportação, `xfade` sobre
 * camadas pré-multiplicadas. O resultado da faixa é composto sobre as de baixo como sempre.
 */
export function transitionVisual(kind: TransitionKind, p: number): TransitionVisual {
  const q = Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'dissolve':
      return { from: side({ opacity: 1 - q }), to: side({ opacity: q }), color: null };
    case 'dip-black':
    case 'dip-white': {
      const hex = kind === 'dip-black' ? '#000000' : '#ffffff';
      return q < 0.5
        ? { from: side({ opacity: 1 - 2 * q }), to: null, color: { hex, opacity: 2 * q } }
        : { from: null, to: side({ opacity: 2 * q - 1 }), color: { hex, opacity: 2 - 2 * q } };
    }
    case 'wipe-left':
      return { from: side({ clipRight: 1 - q }), to: side({ clipLeft: 1 - q }), color: null };
    case 'wipe-right':
      return { from: side({ clipLeft: q }), to: side({ clipRight: q }), color: null };
    case 'slide-left':
      return { from: side({ shiftX: 0 - q }), to: side({ shiftX: 1 - q }), color: null };
    case 'slide-right':
      return { from: side({ shiftX: q }), to: side({ shiftX: q - 1 }), color: null };
    case 'fade-in':
      return { from: null, to: side({ opacity: q }), color: null };
    case 'fade-out':
      return { from: side({ opacity: 1 - q }), to: null, color: null };
  }
}

/**
 * Ganho do som de cada lado (R7): potência constante (¼ de seno) — o mesmo `afade curve=qsin`
 * da exportação. Vale para todos os efeitos entre clipes e para surgir/sumir.
 */
export function transitionGain(p: number): { from: number; to: number } {
  const q = Math.min(1, Math.max(0, p));
  return { from: Math.cos((q * Math.PI) / 2), to: Math.sin((q * Math.PI) / 2) };
}
