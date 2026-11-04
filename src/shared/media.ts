import type { MediaAsset } from '../domain/project';
import type { ProbedMedia } from './ipc';

/** Monta um MediaAsset pronto a partir dos metadados reais do FFprobe. */
export function mediaAssetFromProbe(id: string, path: string, probed: ProbedMedia): MediaAsset {
  const asset: MediaAsset = {
    id,
    path,
    kind: probed.kind,
    durationUs: probed.durationUs,
    audio: probed.audio,
    status: 'ready',
  };
  if (probed.width !== undefined) asset.width = probed.width;
  if (probed.height !== undefined) asset.height = probed.height;
  if (probed.fps !== undefined) asset.fps = probed.fps;
  return asset;
}
