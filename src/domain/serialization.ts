import { fail, ok, type Result } from '../shared/result';
import {
  CURRENT_SCHEMA_VERSION,
  validateProject,
  type Clip,
  type MediaAsset,
  type Project,
  type Rational,
  type Track,
} from './project';
import {
  defaultCaptionStyle,
  STYLE_EFFECT_DEFAULTS,
  type Caption,
  type CaptionStyle,
  type Transcript,
} from './speech';
import { DEFAULT_TRANSFORM, type ClipTransform } from './transform';
import { isValidTransitionShape, reconcileTransitionsReport, type Transition } from './transitions';

/** Formato persistido. O status da mídia é gravado, mas sempre recalculado ao abrir. */
export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2) + '\n';
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Migrações de schema: cada entrada converte da versão N para N+1.
 * Vazio enquanto só existe a versão 1; toda nova versão DEVE adicionar migração aqui.
 */
const MIGRATIONS: Record<number, (raw: Raw) => Raw> = {
  // 1 → 2: faixas ganham `volume` (padrão 1 = ganho original). Demais campos preservados.
  1: (raw) => ({
    ...raw,
    schemaVersion: 2,
    tracks: Array.isArray(raw.tracks)
      ? raw.tracks.map((t) => (isObject(t) && t.volume === undefined ? { ...t, volume: 1 } : t))
      : raw.tracks,
  }),
  // 2 → 3: clipes ganham `transform`; o padrão reproduz o enquadramento anterior (D-061).
  2: (raw) => ({
    ...raw,
    schemaVersion: 3,
    clips: Array.isArray(raw.clips)
      ? raw.clips.map((c) =>
          isObject(c) && c.transform === undefined
            ? { ...c, transform: { ...DEFAULT_TRANSFORM } }
            : c,
        )
      : raw.clips,
  }),
  // 3 → 4: faixas ganham `hidden` e `locked` (desligados). O canvas já era persistido:
  // projetos antigos continuam 1920×1080, com o mesmo enquadramento (D-069).
  3: (raw) => ({
    ...raw,
    schemaVersion: 4,
    tracks: Array.isArray(raw.tracks)
      ? raw.tracks.map((t) =>
          isObject(t) ? { ...t, hidden: t.hidden ?? false, locked: t.locked ?? false } : t,
        )
      : raw.tracks,
  }),
  // 4 → 5: clipes ganham `matte` (sem efeito). Nada mais muda (D-083).
  4: (raw) => ({
    ...raw,
    schemaVersion: 5,
    clips: Array.isArray(raw.clips)
      ? raw.clips.map((c) => (isObject(c) && c.matte === undefined ? { ...c, matte: null } : c))
      : raw.clips,
  }),
  // 5 → 6: sem transcrições nem legendas; o estilo padrão deriva do formato do projeto.
  5: (raw) => ({
    ...raw,
    schemaVersion: 6,
    transcripts: raw.transcripts ?? [],
    captions: raw.captions ?? [],
    captionStyle: raw.captionStyle ?? defaultCaptionStyle(Number(raw.width), Number(raw.height)),
  }),
  // 6 → 7: todo texto existente é legenda; o estilo padrão ganha os efeitos desligados.
  6: (raw) => ({
    ...raw,
    schemaVersion: 7,
    captions: Array.isArray(raw.captions)
      ? raw.captions.map((c) =>
          isObject(c) && c.kind === undefined ? { ...c, kind: 'caption' } : c,
        )
      : raw.captions,
    captionStyle: isObject(raw.captionStyle)
      ? { ...STYLE_EFFECT_DEFAULTS, ...raw.captionStyle }
      : raw.captionStyle,
  }),
  // 7 → 8: projetos antigos não têm transições (D-104).
  7: (raw) => ({ ...raw, schemaVersion: 8, transitions: raw.transitions ?? [] }),
};

export function migrateRaw(raw: Raw): Result<Raw> {
  let current = raw;
  let version = current.schemaVersion;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return fail(
      'PROJECT_SCHEMA_MISSING',
      'Arquivo sem versão de schema válida; não é um projeto CLARO Cut.',
    );
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    return fail(
      'PROJECT_SCHEMA_NEWER',
      `Projeto criado por uma versão mais nova (schema ${version}). Atualize o aplicativo.`,
    );
  }
  while (version < CURRENT_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) return fail('PROJECT_SCHEMA_UNSUPPORTED', `Sem migração para schema ${version}.`);
    current = migrate(current);
    version += 1;
  }
  return ok(current);
}

const pickRational = (v: unknown): Rational =>
  (isObject(v) ? { num: v.num, den: v.den } : v) as Rational;

/**
 * Normaliza campos conhecidos e PRESERVA propriedades desconhecidas (D-016):
 * dados extras de arquivos (edições manuais ou ferramentas futuras) voltam ao disco
 * no próximo salvamento em vez de serem descartados silenciosamente.
 */
function normalize(raw: Raw): Project | null {
  const { assets, tracks, clips } = raw;
  if (!Array.isArray(assets) || !Array.isArray(tracks) || !Array.isArray(clips)) return null;
  if (![...assets, ...tracks, ...clips].every(isObject)) return null;
  return {
    ...raw,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: raw.id as string,
    name: raw.name as string,
    width: raw.width as number,
    height: raw.height as number,
    fps: pickRational(raw.fps),
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
    assets: (assets as Raw[]).map((a): MediaAsset => {
      const asset: MediaAsset = {
        id: a.id as string,
        path: a.path as string,
        kind: a.kind as MediaAsset['kind'],
        durationUs: a.durationUs as number,
        audio: a.audio as boolean,
        status: (a.status ?? 'ready') as MediaAsset['status'],
      };
      if (a.width !== undefined) asset.width = a.width as number;
      if (a.height !== undefined) asset.height = a.height as number;
      if (a.fps !== undefined) asset.fps = pickRational(a.fps);
      return { ...a, ...asset };
    }),
    tracks: (tracks as Raw[]).map((t): Track => ({
      ...t,
      id: t.id as string,
      projectId: t.projectId as string,
      kind: t.kind as Track['kind'],
      order: t.order as number,
      name: t.name as string,
      muted: t.muted as boolean,
      volume: t.volume as number,
      hidden: t.hidden as boolean,
      locked: t.locked as boolean,
    })),
    clips: (clips as Raw[]).map((c): Clip => ({
      ...c,
      id: c.id as string,
      trackId: c.trackId as string,
      assetId: c.assetId as string,
      timelineStartUs: c.timelineStartUs as number,
      sourceInUs: c.sourceInUs as number,
      sourceOutUs: c.sourceOutUs as number,
      speed: c.speed as number,
      transform: c.transform as ClipTransform,
      matte: c.matte as Clip['matte'],
    })),
    transcripts: raw.transcripts as Transcript[],
    captions: raw.captions as Caption[],
    captionStyle: raw.captionStyle as CaptionStyle,
    transitions: Array.isArray(raw.transitions) ? (raw.transitions as Transition[]) : [],
  };
}

export interface LoadedProject {
  project: Project;
  /** Transições descartadas por estarem malformadas ou não caberem mais (CA-008-14). */
  droppedTransitions: number;
}

/**
 * Converte valor desconhecido (payload IPC ou JSON lido) em Project validado. Uma transição
 * inválida nunca impede a abertura: é descartada e contada (docs/22).
 */
export function loadProjectFromUnknown(value: unknown): Result<LoadedProject> {
  if (!isObject(value)) return fail('PROJECT_INVALID', 'Conteúdo não é um objeto de projeto.');
  const migrated = migrateRaw(value);
  if (!migrated.ok) return migrated;
  const normalized = normalize(migrated.value);
  if (!normalized) return fail('PROJECT_INVALID', 'Estrutura de projeto incompleta.');
  const seen = new Set<string>();
  const shaped = normalized.transitions.filter((t) => {
    const valid = isValidTransitionShape(t) && !seen.has(t.id);
    if (valid) seen.add(t.id);
    return valid;
  });
  const project = { ...normalized, transitions: shaped };
  const issues = validateProject(project);
  if (issues.length > 0) {
    return fail('PROJECT_INVALID', `Projeto inválido: ${issues.slice(0, 5).join(' ')}`);
  }
  const report = reconcileTransitionsReport(project, project);
  return ok({
    project: report.project,
    droppedTransitions: normalized.transitions.length - shaped.length + report.removed,
  });
}

export function projectFromUnknown(value: unknown): Result<Project> {
  const loaded = loadProjectFromUnknown(value);
  return loaded.ok ? ok(loaded.value.project) : loaded;
}

export function parseProjectDetailed(text: string): Result<LoadedProject> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('PROJECT_JSON_INVALID', 'O arquivo não contém JSON válido.');
  }
  return loadProjectFromUnknown(raw);
}

export function parseProject(text: string): Result<Project> {
  const loaded = parseProjectDetailed(text);
  return loaded.ok ? ok(loaded.value.project) : loaded;
}
