/**
 * Elegibilidade e estado do efeito "Remover fundo (IA)" (CARTA 006, T4, T6). Puro: a mesma
 * validação roda na interface e, de novo, no processo principal antes de processar.
 */
import { fail, ok, type Result } from '../shared/result';
import {
  MATTE_MAX_DURATION_US,
  MATTE_MAX_FRAMES,
  matteFps,
  matteFrameCount,
  isValidClipMatte,
  type ClipMatte,
} from './matte';
import {
  clipTimelineDurationUs,
  lockedTrackError,
  validateProject,
  type Clip,
  type MediaAsset,
  type Project,
} from './project';

export const MATTE_TOO_LONG_MESSAGE =
  'Para remover o fundo, selecione um trecho de até 60 segundos. Divida ou apare o clipe antes de continuar.';

export interface MatteJobRange {
  clip: Clip;
  asset: MediaAsset;
  rangeStartUs: number;
  rangeEndUs: number;
  fps: number;
  frames: number;
}

/** Pode processar? O limite é inclusivo e vale para a origem E para a timeline. */
export function matteEligibility(project: Project, clipId: string): Result<MatteJobRange> {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return fail('CLIP_NOT_FOUND', 'Clipe não encontrado.');
  const track = project.tracks.find((t) => t.id === clip.trackId);
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (track?.kind !== 'video' || asset?.kind !== 'video') {
    return fail('MATTE_NOT_VIDEO', 'Remover fundo só funciona em clipes de vídeo.');
  }
  if (asset.status !== 'ready') {
    return fail('MATTE_MEDIA_MISSING', 'A mídia deste clipe está ausente. Religue-a antes.');
  }
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  const sourceUs = clip.sourceOutUs - clip.sourceInUs;
  if (sourceUs > MATTE_MAX_DURATION_US || clipTimelineDurationUs(clip) > MATTE_MAX_DURATION_US) {
    return fail('MATTE_TOO_LONG', MATTE_TOO_LONG_MESSAGE);
  }
  const fps = matteFps(asset.fps, project.fps.num / project.fps.den);
  const frames = matteFrameCount(sourceUs, fps);
  if (frames > MATTE_MAX_FRAMES) {
    return fail('MATTE_TOO_MANY_FRAMES', `O trecho passa de ${MATTE_MAX_FRAMES} quadros.`);
  }
  return ok({
    clip,
    asset,
    rangeStartUs: clip.sourceInUs,
    rangeEndUs: clip.sourceOutUs,
    fps,
    frames,
  });
}

function commitMatte(project: Project, clipId: string, matte: ClipMatte | null): Result<Project> {
  const next: Project = {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, matte } : c)),
  };
  const issues = validateProject(next);
  if (issues.length > 0) return fail('EDIT_INVALID', `Operação inválida: ${issues[0]}`);
  return ok(next);
}

/** Registra o resultado concluído no clipe (uma entrada no histórico). */
export function setClipMatte(project: Project, clipId: string, matte: ClipMatte): Result<Project> {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return fail('CLIP_NOT_FOUND', 'Clipe não encontrado.');
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  if (!isValidClipMatte(matte)) return fail('MATTE_INVALID', 'Resultado de remoção inválido.');
  return commitMatte(project, clipId, matte);
}

/** Liga ou desliga sem apagar o resultado nem tocar na mídia original. */
export function setMatteEnabled(project: Project, clipId: string, enabled: boolean) {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return fail<Project>('CLIP_NOT_FOUND', 'Clipe não encontrado.');
  const locked = lockedTrackError(project, clip.trackId);
  if (locked) return locked;
  if (!clip.matte) return fail<Project>('MATTE_NONE', 'Este clipe ainda não foi processado.');
  if (clip.matte.enabled === enabled) return fail<Project>('EDIT_NOOP', 'Nada mudou.');
  return commitMatte(project, clipId, { ...clip.matte, enabled });
}
