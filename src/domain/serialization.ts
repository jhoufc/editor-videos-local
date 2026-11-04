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
    width: raw.width as Project['width'],
    height: raw.height as Project['height'],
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
    })),
  };
}

/** Converte valor desconhecido (payload IPC ou JSON lido) em Project validado. */
export function projectFromUnknown(value: unknown): Result<Project> {
  if (!isObject(value)) return fail('PROJECT_INVALID', 'Conteúdo não é um objeto de projeto.');
  const migrated = migrateRaw(value);
  if (!migrated.ok) return migrated;
  const project = normalize(migrated.value);
  if (!project) return fail('PROJECT_INVALID', 'Estrutura de projeto incompleta.');
  const issues = validateProject(project);
  if (issues.length > 0) {
    return fail('PROJECT_INVALID', `Projeto inválido: ${issues.slice(0, 5).join(' ')}`);
  }
  return ok(project);
}

export function parseProject(text: string): Result<Project> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('PROJECT_JSON_INVALID', 'O arquivo não contém JSON válido.');
  }
  return projectFromUnknown(raw);
}
