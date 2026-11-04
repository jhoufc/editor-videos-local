/**
 * Religação de mídia ausente (D-038). Puro: valida o arquivo substituto contra o
 * que os clipes realmente usam e só então troca a referência (mesmo ID de mídia,
 * clipes intactos). Nome de arquivo igual nunca é prova de compatibilidade.
 */
import type { ProbedMedia } from '../shared/ipc';
import { fail, ok, type Result } from '../shared/result';
import { validateProject, type MediaAsset, type Project } from './project';
import { formatUs } from './time';

export interface RelinkCheck {
  /** Avisos que não impedem a religação (ex.: dimensões diferentes). */
  warnings: string[];
}

export function checkRelink(
  project: Project,
  assetId: string,
  newPath: string,
  probed: ProbedMedia,
): Result<RelinkCheck> {
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) return fail('ASSET_NOT_FOUND', 'Mídia não encontrada no projeto.');
  if (project.assets.some((a) => a.id !== assetId && a.path === newPath)) {
    return fail('RELINK_DUPLICATE', 'Este arquivo já está no projeto como outra mídia.');
  }
  if (probed.kind !== asset.kind) {
    return fail(
      'RELINK_KIND',
      asset.kind === 'video'
        ? 'O substituto precisa conter vídeo, como a mídia original.'
        : 'O substituto precisa ser um arquivo de áudio, como a mídia original.',
    );
  }
  const used = project.clips.filter((c) => c.assetId === assetId);
  const neededUs = used.reduce((max, c) => Math.max(max, c.sourceOutUs), 0);
  if (probed.durationUs < neededUs) {
    return fail(
      'RELINK_TOO_SHORT',
      `O substituto dura ${formatUs(probed.durationUs)}, mas os clipes usam a mídia até ${formatUs(neededUs)}.`,
    );
  }
  if (asset.audio && !probed.audio && used.length > 0) {
    return fail('RELINK_NO_AUDIO', 'A mídia original tinha áudio e o substituto não tem.');
  }
  const warnings: string[] = [];
  if (asset.kind === 'video' && (asset.width !== probed.width || asset.height !== probed.height)) {
    warnings.push(
      `Dimensões diferentes (${asset.width}×${asset.height} → ${probed.width}×${probed.height}).`,
    );
  }
  if (probed.durationUs !== asset.durationUs) {
    warnings.push(
      `Duração diferente (${formatUs(asset.durationUs)} → ${formatUs(probed.durationUs)}).`,
    );
  }
  return ok({ warnings });
}

/** Troca caminho e metadados da mídia após `checkRelink` aprovar; clipes não mudam. */
export function relinkAsset(
  project: Project,
  assetId: string,
  newPath: string,
  probed: ProbedMedia,
): Result<Project> {
  const check = checkRelink(project, assetId, newPath, probed);
  if (!check.ok) return check;
  const assets = project.assets.map((a): MediaAsset => {
    if (a.id !== assetId) return a;
    const next: MediaAsset = {
      ...a,
      path: newPath,
      durationUs: probed.durationUs,
      audio: probed.audio,
      status: 'ready',
    };
    delete next.width;
    delete next.height;
    delete next.fps;
    if (probed.width !== undefined) next.width = probed.width;
    if (probed.height !== undefined) next.height = probed.height;
    if (probed.fps !== undefined) next.fps = probed.fps;
    return next;
  });
  const candidate: Project = { ...project, assets };
  const issues = validateProject(candidate);
  if (issues.length > 0) return fail('RELINK_INVALID', `Religação inválida: ${issues[0]}`);
  return ok(candidate);
}
