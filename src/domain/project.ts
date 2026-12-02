import { fail, ok, type Result } from '../shared/result';
import { canvasSizeProblem, DEFAULT_CANVAS_HEIGHT, DEFAULT_CANVAS_WIDTH } from './canvas';
import { isValidClipMatte, type ClipMatte } from './matte';
import {
  defaultCaptionStyle,
  isValidCaption,
  isValidCaptionStyle,
  isValidTranscript,
  type Caption,
  type CaptionStyle,
  type Transcript,
} from './speech';
import { isMicroseconds, type Microseconds } from './time';
import { DEFAULT_TRANSFORM, isValidTransform, type ClipTransform } from './transform';
import { isValidTransitionShape, type Transition } from './transitions';

/**
 * 2 = Track.volume (CARTA 004, D-036); 3 = Clip.transform (CARTA 005.2, D-061);
 * 4 = Track.hidden/locked e canvas variável (CARTA 005.3, D-069);
 * 5 = Clip.matte, remoção de fundo (CARTA 006, D-083);
 * 6 = transcripts, captions e captionStyle (CARTA 007, D-091);
 * 7 = textos livres (`kind`) e efeitos de texto no estilo (D-098);
 * 8 = transições entre clipes (CARTA 008, D-104).
 * Migrações em serialization.ts.
 */
export const CURRENT_SCHEMA_VERSION = 8;
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;
/** Presets oferecidos na interface (o domínio aceita qualquer valor no intervalo). */
export const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/** Ganho linear da faixa: 0 = silêncio, 1 = original (padrão), 2 = +6 dB. */
export const MIN_VOLUME = 0;
export const MAX_VOLUME = 2;
export const DEFAULT_VOLUME = 1;

export interface Rational {
  num: number;
  den: number;
}

export type MediaKind = 'video' | 'audio';
export type TrackKind = 'video' | 'audio';
/** ready = pronta, missing = ausente, invalid = inválida (doc 07). */
export type MediaStatus = 'ready' | 'missing' | 'invalid';

export interface MediaAsset {
  id: string;
  path: string;
  kind: MediaKind;
  durationUs: Microseconds;
  width?: number;
  height?: number;
  fps?: Rational;
  audio: boolean;
  status: MediaStatus;
}

export interface Track {
  id: string;
  projectId: string;
  kind: TrackKind;
  order: number;
  name: string;
  muted: boolean;
  /** Ganho linear do áudio da faixa (vídeo ou áudio), 0–2. */
  volume: number;
  /** Faixa de vídeo fora da composição. O áudio dela segue as regras de mute. Sempre false em áudio. */
  hidden: boolean;
  /** Protege os clipes da faixa e a própria remoção (doc 18). */
  locked: boolean;
}

export interface Clip {
  id: string;
  trackId: string;
  assetId: string;
  timelineStartUs: Microseconds;
  sourceInUs: Microseconds;
  sourceOutUs: Microseconds;
  speed: number;
  /** Enquadramento no canvas (doc 17). Só tem efeito em clipes de vídeo. */
  transform: ClipTransform;
  /** Remoção de fundo; null = sem efeito. O resultado fica no cache, nunca aqui. */
  matte: ClipMatte | null;
}

export interface Project {
  schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  id: string;
  name: string;
  /** Dimensões lógicas da composição, validadas por `canvasSizeProblem`. */
  width: number;
  height: number;
  fps: Rational;
  createdAt: string;
  updatedAt: string;
  assets: MediaAsset[];
  tracks: Track[];
  clips: Clip[];
  /** Transcrições corrigíveis, em tempo da mídia. */
  transcripts: Transcript[];
  /** Legendas, em tempo da sequência, sempre acima das camadas de vídeo. */
  captions: Caption[];
  /** Estilo herdado pelas legendas sem ajuste próprio. */
  captionStyle: CaptionStyle;
  /** Transições entre clipes adjacentes e nas bordas (docs/22). Reconciliadas a cada edição. */
  transitions: Transition[];
}

export type IdFactory = () => string;
export const randomId: IdFactory = () => globalThis.crypto.randomUUID();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value);

export function isValidVolume(volume: unknown): volume is number {
  return (
    typeof volume === 'number' &&
    Number.isFinite(volume) &&
    volume >= MIN_VOLUME &&
    volume <= MAX_VOLUME
  );
}

export function isValidSpeed(speed: unknown): speed is number {
  return (
    typeof speed === 'number' && Number.isFinite(speed) && speed >= MIN_SPEED && speed <= MAX_SPEED
  );
}

/** RN-003: duração na timeline = (sourceOut - sourceIn) / speed, arredondada ao µs. */
export function clipTimelineDurationUs(
  clip: Pick<Clip, 'sourceInUs' | 'sourceOutUs' | 'speed'>,
): Microseconds {
  return Math.round((clip.sourceOutUs - clip.sourceInUs) / clip.speed);
}

export function clipTimelineEndUs(clip: Clip): Microseconds {
  return clip.timelineStartUs + clipTimelineDurationUs(clip);
}

export interface CreateProjectOptions {
  name: string;
  now?: Date;
  newId?: IdFactory;
  /**
   * 'none' (padrão desde a CARTA 005.1, D-053): projeto novo sem faixas; a primeira
   * mídia solta cria a faixa. 'default': Vídeo 1/2 + Áudio 1/2 (comportamento anterior).
   */
  initialTracks?: 'none' | 'default';
  /** Formato da composição; o padrão é 1920×1080. */
  width?: number;
  height?: number;
}

/**
 * Configuração inicial de faixas (D-025): quantas de cada tipo um projeto deve ter.
 * É um mínimo de partida, não um limite do modelo.
 */
export const DEFAULT_TRACK_COUNTS: Readonly<Record<TrackKind, number>> = { video: 2, audio: 2 };
const TRACK_LABEL: Record<TrackKind, string> = { video: 'Vídeo', audio: 'Áudio' };

/**
 * Acrescenta as faixas padrão que faltarem, sem alterar as existentes
 * (IDs, ordens e clipes preservados). `order` é única no projeto e cresce.
 */
export function ensureDefaultTracks(project: Project, newId: IdFactory = randomId): Project {
  const tracks = [...project.tracks];
  let nextOrder = tracks.reduce((max, t) => Math.max(max, t.order), -1) + 1;
  for (const kind of ['video', 'audio'] as const) {
    let count = tracks.filter((t) => t.kind === kind).length;
    while (count < DEFAULT_TRACK_COUNTS[kind]) {
      count += 1;
      tracks.push({
        id: newId(),
        projectId: project.id,
        kind,
        order: nextOrder++,
        name: `${TRACK_LABEL[kind]} ${count}`,
        muted: false,
        volume: DEFAULT_VOLUME,
        hidden: false,
        locked: false,
      });
    }
  }
  return tracks.length === project.tracks.length ? project : { ...project, tracks };
}

/**
 * Ordem visual (D-026): faixas de vídeo no topo, da maior `order` (camada superior)
 * para a menor; depois as de áudio em `order` crescente.
 */
export function tracksForDisplay(project: Project): Track[] {
  const video = project.tracks.filter((t) => t.kind === 'video').sort((a, b) => b.order - a.order);
  const audio = project.tracks.filter((t) => t.kind === 'audio').sort((a, b) => a.order - b.order);
  return [...video, ...audio];
}

/** Cria projeto (1920x1080 e 30 fps por padrão); sem faixas (ver `initialTracks`). */
export function createProject({
  name,
  now = new Date(),
  newId = randomId,
  initialTracks = 'none',
  width = DEFAULT_CANVAS_WIDTH,
  height = DEFAULT_CANVAS_HEIGHT,
}: CreateProjectOptions): Project {
  const id = newId();
  const timestamp = now.toISOString();
  const base: Project = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id,
    name: name.trim() || 'Projeto sem título',
    width,
    height,
    fps: { num: 30, den: 1 },
    createdAt: timestamp,
    updatedAt: timestamp,
    assets: [],
    tracks: [],
    clips: [],
    transcripts: [],
    captions: [],
    captionStyle: defaultCaptionStyle(width, height),
    transitions: [],
  };
  return initialTracks === 'default' ? ensureDefaultTracks(base, newId) : base;
}

export function addAsset(project: Project, asset: MediaAsset): Result<Project> {
  if (project.assets.some((a) => a.id === asset.id)) {
    return fail('ASSET_DUPLICATE_ID', 'Mídia já existe no projeto.');
  }
  const issues = validateAsset(asset);
  if (issues.length > 0) return fail('ASSET_INVALID', issues.join(' '));
  return ok({ ...project, assets: [...project.assets, asset] });
}

export interface InsertClipInput {
  trackId: string;
  assetId: string;
  timelineStartUs: Microseconds;
  clipId?: string;
}

/** Insere a mídia inteira (velocidade 1x) em uma faixa compatível, sem sobreposição. */
export function insertClip(
  project: Project,
  input: InsertClipInput,
  newId: IdFactory = randomId,
): Result<Project> {
  const track = project.tracks.find((t) => t.id === input.trackId);
  if (!track) return fail('TRACK_NOT_FOUND', 'Faixa não encontrada.');
  const locked = lockedTrackError(project, track.id);
  if (locked) return locked;
  const asset = project.assets.find((a) => a.id === input.assetId);
  if (!asset) return fail('ASSET_NOT_FOUND', 'Mídia não encontrada no projeto.');
  if (asset.status !== 'ready') {
    return fail('ASSET_UNAVAILABLE', 'A mídia está ausente ou inválida e não pode ser inserida.');
  }
  if (asset.kind !== track.kind) {
    return fail(
      'TRACK_KIND_MISMATCH',
      track.kind === 'video'
        ? 'Esta mídia não tem vídeo; ela precisa de uma faixa de áudio.'
        : 'Mídia de vídeo não pode ser inserida em faixa de áudio.',
    );
  }
  if (!isMicroseconds(input.timelineStartUs)) {
    return fail('CLIP_INVALID_START', 'Posição na timeline deve ser um inteiro não negativo.');
  }
  const clip: Clip = {
    id: input.clipId ?? newId(),
    trackId: track.id,
    assetId: asset.id,
    timelineStartUs: input.timelineStartUs,
    sourceInUs: 0,
    sourceOutUs: asset.durationUs,
    speed: 1,
    transform: { ...DEFAULT_TRANSFORM },
    matte: null,
  };
  const overlapping = project.clips.some(
    (c) =>
      c.trackId === track.id &&
      rangesOverlap(
        c.timelineStartUs,
        clipTimelineEndUs(c),
        clip.timelineStartUs,
        clipTimelineEndUs(clip),
      ),
  );
  if (overlapping) {
    return fail('CLIP_OVERLAP', 'Já existe um clipe nesse intervalo da faixa.');
  }
  return ok({ ...project, clips: [...project.clips, clip] });
}

/**
 * Bloqueio (T5): ÚNICA verificação usada por toda operação que altera clipes, para que
 * nenhum caminho (menu, teclado, arraste) o contorne. Devolve o erro ou null.
 */
export function lockedTrackError(project: Project, trackId: string): Result<never> | null {
  const track = project.tracks.find((t) => t.id === trackId);
  return track?.locked
    ? fail('TRACK_LOCKED', `A faixa "${track.name}" está bloqueada. Desbloqueie-a para alterar.`)
    : null;
}

export function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function clipsOfTrack(project: Project, trackId: string): Clip[] {
  return project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isRational(value: unknown): value is Rational {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return isPositiveInt(r.num) && isPositiveInt(r.den);
}

export function validateAsset(asset: MediaAsset): string[] {
  const issues: string[] = [];
  if (!isUuid(asset.id)) issues.push('ID de mídia inválido.');
  if (typeof asset.path !== 'string' || asset.path.length === 0) {
    issues.push('Caminho de mídia vazio.');
  }
  if (asset.kind !== 'video' && asset.kind !== 'audio') issues.push('Tipo de mídia inválido.');
  if (!isMicroseconds(asset.durationUs) || asset.durationUs === 0) {
    issues.push('Duração da mídia inválida.');
  }
  if (asset.kind === 'video' && (!isPositiveInt(asset.width) || !isPositiveInt(asset.height))) {
    issues.push('Dimensões de vídeo inválidas.');
  }
  if (asset.width !== undefined && !isPositiveInt(asset.width)) issues.push('Largura inválida.');
  if (asset.height !== undefined && !isPositiveInt(asset.height)) issues.push('Altura inválida.');
  if (asset.fps !== undefined && !isRational(asset.fps)) issues.push('Taxa de quadros inválida.');
  if (typeof asset.audio !== 'boolean') issues.push('Indicador de áudio inválido.');
  if (!['ready', 'missing', 'invalid'].includes(asset.status)) {
    issues.push('Estado de mídia inválido.');
  }
  return issues;
}

/** Invariantes estruturais e temporais do projeto (RN-002 a RN-005, RN-010). */
export function validateProject(project: Project): string[] {
  const issues: string[] = [];
  if (project.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    issues.push('Versão de schema não suportada.');
  }
  if (typeof project.name !== 'string') issues.push('Nome de projeto inválido.');
  const canvasProblem = canvasSizeProblem(project.width, project.height);
  if (canvasProblem) issues.push(`Resolução inválida: ${canvasProblem}`);
  if (!isRational(project.fps)) issues.push('Taxa de quadros do projeto inválida.');
  for (const field of ['createdAt', 'updatedAt'] as const) {
    if (typeof project[field] !== 'string' || Number.isNaN(Date.parse(project[field]))) {
      issues.push(`Data ${field} inválida.`);
    }
  }

  const ids = new Set<string>();
  const checkId = (id: string, what: string) => {
    if (!isUuid(id)) issues.push(`ID de ${what} inválido.`);
    else if (ids.has(id)) issues.push(`ID duplicado: ${id}.`);
    ids.add(id);
  };
  checkId(project.id, 'projeto');

  const assets = new Map<string, MediaAsset>();
  for (const asset of project.assets) {
    checkId(asset.id, 'mídia');
    issues.push(...validateAsset(asset));
    assets.set(asset.id, asset);
  }

  const tracks = new Map<string, Track>();
  const orders = new Set<number>();
  for (const track of project.tracks) {
    checkId(track.id, 'faixa');
    if (track.projectId !== project.id) issues.push('Faixa pertence a outro projeto.');
    if (track.kind !== 'video' && track.kind !== 'audio') issues.push('Tipo de faixa inválido.');
    if (!Number.isSafeInteger(track.order) || track.order < 0) {
      issues.push('Ordem de faixa inválida.');
    } else if (orders.has(track.order)) {
      issues.push('Ordem de faixa duplicada.');
    }
    orders.add(track.order);
    if (typeof track.name !== 'string') issues.push('Nome de faixa inválido.');
    if (typeof track.muted !== 'boolean') issues.push('Indicador de mudo inválido.');
    if (!isValidVolume(track.volume)) issues.push('Volume de faixa inválido (0 a 2).');
    if (typeof track.hidden !== 'boolean') issues.push('Indicador de visibilidade inválido.');
    if (track.hidden === true && track.kind === 'audio') {
      issues.push('Faixa de áudio não pode ser oculta.');
    }
    if (typeof track.locked !== 'boolean') issues.push('Indicador de bloqueio inválido.');
    tracks.set(track.id, track);
  }

  for (const clip of project.clips) {
    checkId(clip.id, 'clipe');
    const track = tracks.get(clip.trackId);
    const asset = assets.get(clip.assetId);
    if (!track) issues.push('Clipe referencia faixa inexistente.');
    if (!asset) issues.push('Clipe referencia mídia inexistente.');
    if (track && asset && track.kind !== asset.kind) {
      issues.push('Clipe em faixa de tipo incompatível.');
    }
    if (!isMicroseconds(clip.timelineStartUs)) issues.push('Início do clipe na timeline inválido.');
    if (!isMicroseconds(clip.sourceInUs)) issues.push('Entrada do clipe inválida.');
    if (!isMicroseconds(clip.sourceOutUs) || clip.sourceOutUs <= clip.sourceInUs) {
      issues.push('Saída do clipe inválida.');
    }
    if (asset && clip.sourceOutUs > asset.durationUs) {
      issues.push('Recorte excede a duração da mídia.');
    }
    if (!isValidSpeed(clip.speed)) issues.push('Velocidade deve estar entre 0,5x e 2x.');
    if (!isValidTransform(clip.transform)) issues.push('Transformação do clipe inválida.');
    if (clip.matte !== null && !isValidClipMatte(clip.matte)) {
      issues.push('Remoção de fundo do clipe inválida.');
    }
  }

  if (!Array.isArray(project.transcripts) || !project.transcripts.every(isValidTranscript)) {
    issues.push('Transcrição inválida.');
  }
  if (!Array.isArray(project.captions) || !project.captions.every(isValidCaption)) {
    issues.push('Legenda inválida.');
  }
  if (!isValidCaptionStyle(project.captionStyle)) issues.push('Estilo de legenda inválido.');
  // Só a forma: elegibilidade (clipes, adjacência, duração) é da reconciliação (docs/22).
  if (!Array.isArray(project.transitions)) {
    issues.push('Lista de transições inválida.');
  } else {
    for (const t of project.transitions) {
      if (!isValidTransitionShape(t)) issues.push('Transição inválida.');
      else checkId(t.id, 'transição');
    }
  }

  if (issues.length === 0) {
    for (const track of project.tracks) {
      const list = clipsOfTrack(project, track.id);
      for (let i = 1; i < list.length; i++) {
        if (clipTimelineEndUs(list[i - 1]!) > list[i]!.timelineStartUs) {
          issues.push(`Clipes sobrepostos na faixa "${track.name}".`);
          break;
        }
      }
    }
  }
  return issues;
}
