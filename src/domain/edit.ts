/**
 * Operações de edição não destrutivas da timeline (CARTA 002).
 *
 * Política de tempo (D-012):
 * - Pontos editados na timeline (posição, divisão, aparo) são alinhados à grade
 *   de quadros do projeto antes de chegar aqui; o domínio aceita qualquer µs
 *   inteiro, mas a UI só envia instantes de quadro.
 * - Pontos de origem derivam do tempo de timeline: sourceIn + round(Δt × speed).
 * - Duração mínima de clipe: 1 quadro do projeto.
 *
 * Política de sobreposição (RN-005, D-013): proibida na mesma faixa; lacunas
 * permitidas; sem ripple. Toda operação devolve um novo Project validado ou
 * erro, nunca um estado parcial.
 */
import { fail, ok, type Result } from '../shared/result';
import { canvasSizeProblem, FPS_PRESETS } from './canvas';
import {
  clipTimelineEndUs,
  lockedTrackError,
  rangesOverlap,
  validateProject,
  randomId,
  isValidSpeed,
  isValidVolume,
  type Clip,
  type IdFactory,
  type Project,
  type Rational,
  type Track,
} from './project';
import { frameDurationUs, isMicroseconds, type Microseconds } from './time';
import {
  DEFAULT_TRANSFORM,
  isValidPositionX,
  isValidPositionY,
  isValidScale,
  MAX_POSITION_X,
  MAX_POSITION_Y,
  type ClipTransform,
} from './transform';

export function minClipDurationUs(project: Project): Microseconds {
  return frameDurationUs(project.fps);
}

/** Fim da sequência: maior fim de clipe entre todas as faixas (0 se vazia). */
export function sequenceDurationUs(project: Project): Microseconds {
  return project.clips.reduce((max, c) => Math.max(max, clipTimelineEndUs(c)), 0);
}

/** Clipe que contém o instante `t` (início inclusivo, fim exclusivo). */
export function clipAt(project: Project, trackId: string, t: Microseconds): Clip | undefined {
  return project.clips.find(
    (c) => c.trackId === trackId && c.timelineStartUs <= t && t < clipTimelineEndUs(c),
  );
}

/** Próximo clipe da faixa que começa em ou depois de `t`. */
export function nextClipFrom(project: Project, trackId: string, t: Microseconds): Clip | undefined {
  return project.clips
    .filter((c) => c.trackId === trackId && c.timelineStartUs >= t)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0];
}

/** Converte instante da timeline em instante da mídia para um clipe. */
export function timelineToSourceUs(clip: Clip, t: Microseconds): Microseconds {
  return clip.sourceInUs + Math.round((t - clip.timelineStartUs) * clip.speed);
}

function findClip(project: Project, clipId: string): Result<Clip> {
  const clip = project.clips.find((c) => c.id === clipId);
  return clip ? ok(clip) : fail('CLIP_NOT_FOUND', 'Clipe não encontrado.');
}

function collides(project: Project, candidate: Clip): boolean {
  const end = clipTimelineEndUs(candidate);
  return project.clips.some(
    (c) =>
      c.id !== candidate.id &&
      c.trackId === candidate.trackId &&
      rangesOverlap(c.timelineStartUs, clipTimelineEndUs(c), candidate.timelineStartUs, end),
  );
}

/** Substitui clipes e só aceita o resultado se todas as invariantes valerem. */
export function commitClips(project: Project, clips: Clip[]): Result<Project> {
  const next: Project = { ...project, clips };
  const issues = validateProject(next);
  if (issues.length > 0) return fail('EDIT_INVALID', `Operação inválida: ${issues[0]}`);
  return ok(next);
}

function replaceClip(project: Project, updated: Clip): Result<Project> {
  if (collides(project, updated)) {
    return fail('CLIP_OVERLAP', 'O clipe ficaria sobreposto a outro na mesma faixa.');
  }
  return commitClips(
    project,
    project.clips.map((c) => (c.id === updated.id ? updated : c)),
  );
}

/**
 * Move o clipe para `newStartUs` e, opcionalmente, para outra faixa compatível,
 * preservando ID, duração e pontos de origem (uma única transação).
 */
export function moveClip(
  project: Project,
  clipId: string,
  newStartUs: Microseconds,
  targetTrackId?: string,
): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  if (!isMicroseconds(newStartUs)) {
    return fail('CLIP_INVALID_START', 'A posição deve ser um tempo não negativo.');
  }
  const trackId = targetTrackId ?? clip.trackId;
  const locked = lockedTrackError(project, clip.trackId) ?? lockedTrackError(project, trackId);
  if (locked) return locked;
  if (trackId !== clip.trackId) {
    const track = project.tracks.find((t) => t.id === trackId);
    if (!track) return fail('TRACK_NOT_FOUND', 'Faixa de destino não encontrada.');
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.kind !== track.kind) {
      return fail(
        'TRACK_KIND_MISMATCH',
        track.kind === 'video'
          ? 'Clipes de áudio só podem ir para faixas de áudio.'
          : 'Clipes de vídeo só podem ir para faixas de vídeo.',
      );
    }
  }
  if (newStartUs === clip.timelineStartUs && trackId === clip.trackId) {
    return fail('EDIT_NOOP', 'Nada mudou.');
  }
  return replaceClip(project, { ...clip, timelineStartUs: newStartUs, trackId });
}

/** Testa se um intervalo cabe numa faixa sem sobrepor clipes (exceto `ignoreClipId`). */
export function rangeIsFree(
  project: Project,
  trackId: string,
  startUs: Microseconds,
  durationUs: Microseconds,
  ignoreClipId?: string,
): boolean {
  return !project.clips.some(
    (c) =>
      c.id !== ignoreClipId &&
      c.trackId === trackId &&
      rangesOverlap(c.timelineStartUs, clipTimelineEndUs(c), startUs, startUs + durationUs),
  );
}

/**
 * Ímã (D-013): aproxima o início proposto de bordas de clipes da faixa de destino,
 * do playhead e do zero, se estiver a até `toleranceUs`; senão, mantém o valor
 * alinhado à grade (feito pelo chamador). Usado por mover e por soltar da biblioteca.
 */
export function magnetStart(
  project: Project,
  trackId: string,
  rawStartUs: Microseconds,
  durationUs: Microseconds,
  toleranceUs: Microseconds,
  playheadUs: Microseconds,
  ignoreClipId?: string,
): Microseconds | null {
  const edges = [0, playheadUs];
  for (const c of project.clips) {
    if (c.id !== ignoreClipId && c.trackId === trackId) {
      edges.push(c.timelineStartUs, clipTimelineEndUs(c));
    }
  }
  let best: Microseconds | null = null;
  let bestDistance = toleranceUs + 1;
  for (const edge of edges) {
    for (const candidate of [edge, edge - durationUs]) {
      const distance = Math.abs(candidate - rawStartUs);
      if (candidate >= 0 && distance <= toleranceUs && distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/**
 * Divide o clipe no instante de timeline `atUs`. A parte esquerda mantém o ID;
 * a direita recebe ID novo e começa exatamente onde a esquerda termina.
 */
export function splitClip(
  project: Project,
  clipId: string,
  atUs: Microseconds,
  newId: IdFactory = randomId,
): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  if (!isMicroseconds(atUs)) return fail('SPLIT_INVALID', 'Instante de divisão inválido.');
  const minUs = minClipDurationUs(project);
  const start = clip.timelineStartUs;
  const end = clipTimelineEndUs(clip);
  if (atUs <= start || atUs >= end) {
    return fail('SPLIT_OUTSIDE', 'Posicione o playhead dentro do clipe selecionado para dividir.');
  }
  if (atUs - start < minUs || end - atUs < minUs) {
    return fail('SPLIT_TOO_SHORT', 'A divisão criaria uma parte com menos de 1 quadro.');
  }
  const sourceSplit = timelineToSourceUs(clip, atUs);
  const left: Clip = { ...clip, sourceOutUs: sourceSplit };
  const right: Clip = {
    ...clip,
    id: newId(),
    sourceInUs: sourceSplit,
    timelineStartUs: clipTimelineEndUs(left),
  };
  if (project.clips.some((c) => c.id === right.id)) {
    return fail('EDIT_INVALID', 'Identificador duplicado gerado para o novo clipe.');
  }
  const clips = project.clips.flatMap((c) => (c.id === clip.id ? [left, right] : [c]));
  return commitClips(project, clips);
}

export interface TrimLimits {
  /** Intervalo permitido para o novo início na timeline. */
  startMinUs: Microseconds;
  startMaxUs: Microseconds;
  /** Intervalo permitido para o novo fim na timeline. */
  endMinUs: Microseconds;
  endMaxUs: Microseconds;
}

/**
 * Limites de aparo: mídia disponível, vizinhos na faixa e duração mínima.
 * Usado pela UI para limitar o arraste; o domínio revalida ao confirmar.
 */
export function trimLimits(project: Project, clipId: string): Result<TrimLimits> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (!asset) return fail('ASSET_NOT_FOUND', 'Mídia do clipe não encontrada.');
  const minUs = minClipDurationUs(project);
  const start = clip.timelineStartUs;
  const end = clipTimelineEndUs(clip);
  const others = project.clips.filter((c) => c.trackId === clip.trackId && c.id !== clip.id);
  const prevEnd = Math.max(0, ...others.map(clipTimelineEndUs).filter((e) => e <= start));
  const nextStart = Math.min(
    Number.MAX_SAFE_INTEGER,
    ...others.map((c) => c.timelineStartUs).filter((s) => s >= end),
  );
  return ok({
    // Não recuar antes do início da mídia nem invadir o clipe anterior.
    startMinUs: Math.max(prevEnd, start - Math.floor(clip.sourceInUs / clip.speed)),
    startMaxUs: end - minUs,
    endMinUs: start + minUs,
    // Não avançar além do fim da mídia nem invadir o próximo clipe.
    endMaxUs: Math.min(
      nextStart,
      end + Math.floor((asset.durationUs - clip.sourceOutUs) / clip.speed),
    ),
  });
}

/** Apara o início: move a borda esquerda mantendo o fim da timeline fixo. */
export function trimClipStart(
  project: Project,
  clipId: string,
  newStartUs: Microseconds,
): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  if (!isMicroseconds(newStartUs)) return fail('TRIM_INVALID', 'Início inválido.');
  if (newStartUs === clip.timelineStartUs) return fail('EDIT_NOOP', 'Nada mudou.');
  const limits = trimLimits(project, clipId);
  if (!limits.ok) return limits;
  if (newStartUs < limits.value.startMinUs || newStartUs > limits.value.startMaxUs) {
    return fail(
      'TRIM_OUT_OF_RANGE',
      'O início ficaria antes da mídia, sobre outro clipe ou com menos de 1 quadro.',
    );
  }
  const updated: Clip = {
    ...clip,
    timelineStartUs: newStartUs,
    sourceInUs: timelineToSourceUs(clip, newStartUs),
  };
  return replaceClip(project, updated);
}

/** Apara o fim: move a borda direita mantendo início e entrada fixos. */
export function trimClipEnd(
  project: Project,
  clipId: string,
  newEndUs: Microseconds,
): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  if (!isMicroseconds(newEndUs)) return fail('TRIM_INVALID', 'Fim inválido.');
  if (newEndUs === clipTimelineEndUs(clip)) return fail('EDIT_NOOP', 'Nada mudou.');
  const limits = trimLimits(project, clipId);
  if (!limits.ok) return limits;
  if (newEndUs < limits.value.endMinUs || newEndUs > limits.value.endMaxUs) {
    return fail(
      'TRIM_OUT_OF_RANGE',
      'O fim ficaria além da mídia, sobre outro clipe ou com menos de 1 quadro.',
    );
  }
  return replaceClip(project, { ...clip, sourceOutUs: timelineToSourceUs(clip, newEndUs) });
}

/** Remove o clipe da timeline; a mídia continua no projeto e no disco. */
export function removeClip(project: Project, clipId: string): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const locked = lockedTrackError(project, found.value.trackId);
  if (locked) return locked;
  return commitClips(
    project,
    project.clips.filter((c) => c.id !== clipId),
  );
}

/**
 * Altera a velocidade preservando o trecho de origem (sourceIn/sourceOut) e o início
 * na timeline; a duração passa a ser round((out − in) / speed) µs (D-034). Colisão
 * com o próximo clipe rejeita a operação inteira (sem ripple).
 */
export function setClipSpeed(project: Project, clipId: string, speed: number): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const locked = lockedTrackError(project, found.value.trackId);
  if (locked) return locked;
  if (!isValidSpeed(speed)) {
    return fail('SPEED_INVALID', 'A velocidade deve estar entre 0,5x e 2x.');
  }
  if (speed === found.value.speed) return fail('EDIT_NOOP', 'Nada mudou.');
  const updated: Clip = { ...found.value, speed };
  if (collides(project, updated)) {
    return fail(
      'SPEED_OVERLAP',
      `Em ${String(speed).replace('.', ',')}x o clipe ficaria sobreposto ao próximo na mesma faixa.`,
    );
  }
  return replaceClip(project, updated);
}

/**
 * Altera o enquadramento do clipe (uma entrada no histórico). Só escreve no projeto:
 * não muda tempo, origem nem velocidade, e nunca toca no arquivo de mídia.
 */
export function setClipTransform(
  project: Project,
  clipId: string,
  change: Partial<ClipTransform>,
): Result<Project> {
  const found = findClip(project, clipId);
  if (!found.ok) return found;
  const clip = found.value;
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (asset?.kind !== 'video') {
    return fail('TRANSFORM_NOT_VIDEO', 'Somente clipes de vídeo têm escala e posição.');
  }
  const transform: ClipTransform = { ...clip.transform, ...change };
  if (!isValidScale(transform.scale)) {
    return fail('TRANSFORM_SCALE_INVALID', 'A escala deve estar entre 10% e 400%.');
  }
  if (!isValidPositionX(transform.x)) {
    return fail(
      'TRANSFORM_POSITION_INVALID',
      `A posição X deve ser um inteiro entre -${MAX_POSITION_X} e ${MAX_POSITION_X}.`,
    );
  }
  if (!isValidPositionY(transform.y)) {
    return fail(
      'TRANSFORM_POSITION_INVALID',
      `A posição Y deve ser um inteiro entre -${MAX_POSITION_Y} e ${MAX_POSITION_Y}.`,
    );
  }
  const { scale, x, y } = clip.transform;
  if (transform.scale === scale && transform.x === x && transform.y === y) {
    return fail('EDIT_NOOP', 'Nada mudou.');
  }
  return replaceClip(project, { ...clip, transform });
}

/** Centralizar: volta a posição ao centro do canvas, mantendo a escala. */
export const centerClip = (project: Project, clipId: string) =>
  setClipTransform(project, clipId, { x: DEFAULT_TRANSFORM.x, y: DEFAULT_TRANSFORM.y });

/** Restaurar: volta ao enquadramento padrão (escala 100%, centralizado). */
export const resetClipTransform = (project: Project, clipId: string) =>
  setClipTransform(project, clipId, DEFAULT_TRANSFORM);

function updateTrack(
  project: Project,
  trackId: string,
  change: (track: Track) => Track,
): Result<Project> {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  const next = change(track);
  if (
    next.volume === track.volume &&
    next.muted === track.muted &&
    next.hidden === track.hidden &&
    next.locked === track.locked
  ) {
    return fail('EDIT_NOOP', 'Nada mudou.');
  }
  const candidate: Project = {
    ...project,
    tracks: project.tracks.map((t) => (t.id === trackId ? next : t)),
  };
  const issues = validateProject(candidate);
  if (issues.length > 0) return fail('EDIT_INVALID', `Operação inválida: ${issues[0]}`);
  return ok(candidate);
}

/** Volume linear da faixa (0–2). Persistente e desfazível. */
export function setTrackVolume(project: Project, trackId: string, volume: number): Result<Project> {
  if (!isValidVolume(volume)) return fail('VOLUME_INVALID', 'O volume deve estar entre 0% e 200%.');
  return updateTrack(project, trackId, (t) => ({ ...t, volume }));
}

/** Silencia/reativa o áudio da faixa (vídeo ou áudio). Persistente e desfazível. */
export function setTrackMuted(project: Project, trackId: string, muted: boolean): Result<Project> {
  return updateTrack(project, trackId, (t) => ({ ...t, muted }));
}

/**
 * Tira a faixa de vídeo da composição (prévia e exportação) ou a devolve. Só afeta a
 * imagem: o áudio dela continua seguindo mute e volume (R4). Persistente e desfazível.
 */
export function setTrackHidden(
  project: Project,
  trackId: string,
  hidden: boolean,
): Result<Project> {
  const track = project.tracks.find((t) => t.id === trackId);
  if (track?.kind === 'audio') {
    return fail('TRACK_HIDE_AUDIO', 'Somente faixas de vídeo podem ser ocultadas.');
  }
  return updateTrack(project, trackId, (t) => ({ ...t, hidden }));
}

/** Bloqueia ou desbloqueia a faixa. Sempre acessível, inclusive em faixa bloqueada. */
export function setTrackLocked(
  project: Project,
  trackId: string,
  locked: boolean,
): Result<Project> {
  return updateTrack(project, trackId, (t) => ({ ...t, locked }));
}

export interface ProjectFormat {
  width: number;
  height: number;
  /** Omitido = mantém o FPS atual (T11). */
  fps?: Rational;
}

/**
 * Muda o formato da composição (T13). Clipes, cortes, velocidades, áudio e transformações
 * ficam intactos: escala e posição mantêm os mesmos valores e são reinterpretados no novo
 * canvas, então o enquadramento pode mudar (D-070). Não mexe em clipes, logo vale também
 * com faixas bloqueadas.
 */
export function setProjectFormat(project: Project, format: ProjectFormat): Result<Project> {
  const { width, height } = format;
  const fps = format.fps ?? project.fps;
  const problem = canvasSizeProblem(width, height);
  if (problem) return fail('FORMAT_INVALID', problem);
  const sameFps = fps.num === project.fps.num && fps.den === project.fps.den;
  if (!sameFps && !(fps.den === 1 && FPS_PRESETS.includes(fps.num))) {
    return fail(
      'FORMAT_FPS_INVALID',
      `Taxa de quadros não suportada: use ${FPS_PRESETS.join(', ')}.`,
    );
  }
  if (width === project.width && height === project.height && sameFps) {
    return fail('EDIT_NOOP', 'Nada mudou.');
  }
  const next: Project = { ...project, width, height, fps };
  const issues = validateProject(next);
  if (issues.length > 0) return fail('FORMAT_INVALID', `Formato inválido: ${issues[0]}`);
  return ok(next);
}
