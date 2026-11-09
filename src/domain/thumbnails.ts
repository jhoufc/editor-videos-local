/**
 * Distribuição temporal das miniaturas de um clipe (D-029). Puro e testável.
 *
 * - Um ladrilho a cada `tileWidthPx` da largura do clipe na timeline.
 * - Ladrilho i mostra o quadro da mídia em sourceIn + round(i × duração_do_ladrilho × speed):
 *   o primeiro é exatamente o ponto de entrada; nenhum chega ao ponto de saída.
 * - Só ladrilhos que intersectam a janela visível são gerados, até `maxTiles`.
 * - Mover o clipe não muda os tempos de origem; aparar muda (entrada/saída novas).
 * - `stride` > 1 (faixa mais alta): ladrilhos mais largos, usando só os índices múltiplos.
 *   Os tempos são um subconjunto da grade base, então aumentar a altura reaproveita o
 *   cache em vez de extrair quadros novos (T9, T26).
 */
import { clipTimelineDurationUs, type Clip } from './project';
import { pxToTime, timeToPx, type TimelineScale } from './timeline-scale';
import type { Microseconds } from './time';

export interface ThumbnailTile {
  index: number;
  /** Posição e largura relativas ao início do clipe, em px. */
  offsetPx: number;
  widthPx: number;
  sourceUs: Microseconds;
}

export const THUMB_TILE_MAX_PER_CLIP = 60;

export function thumbnailTiles(
  clip: Pick<Clip, 'timelineStartUs' | 'sourceInUs' | 'sourceOutUs' | 'speed'>,
  scale: TimelineScale,
  tileWidthPx: number,
  visible?: { startUs: Microseconds; endUs: Microseconds },
  maxTiles = THUMB_TILE_MAX_PER_CLIP,
  stride = 1,
): ThumbnailTile[] {
  const durationUs = clipTimelineDurationUs(clip);
  const clipWidthPx = timeToPx(durationUs, scale);
  if (clipWidthPx <= 0 || tileWidthPx <= 0) return [];
  const tileUs = Math.max(1, pxToTime(tileWidthPx, scale));
  const count = Math.ceil(clipWidthPx / tileWidthPx);
  const tiles: ThumbnailTile[] = [];
  for (let i = 0; i < count && tiles.length < maxTiles; i += stride) {
    const startUs = clip.timelineStartUs + i * tileUs;
    const endUs = Math.min(startUs + tileUs * stride, clip.timelineStartUs + durationUs);
    if (visible && (endUs <= visible.startUs || startUs >= visible.endUs)) continue;
    const offsetPx = i * tileWidthPx;
    const sourceUs = Math.min(
      clip.sourceInUs + Math.round(i * tileUs * clip.speed),
      clip.sourceOutUs - 1,
    );
    tiles.push({
      index: i,
      offsetPx,
      widthPx: Math.min(tileWidthPx * stride, clipWidthPx - offsetPx),
      sourceUs,
    });
  }
  return tiles;
}
