import { memo, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Clip, MediaAsset } from '../../domain/project';
import { THUMB_TILE_MAX_PER_CLIP, thumbnailTiles } from '../../domain/thumbnails';
import type { TimelineScale } from '../../domain/timeline-scale';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import { THUMB_DISPLAY_PX, type VisibleWindow } from './types';

interface ThumbnailStripProps {
  clip: Pick<Clip, 'timelineStartUs' | 'sourceInUs' | 'sourceOutUs' | 'speed'>;
  asset: MediaAsset;
  scale: TimelineScale;
  visible: VisibleWindow;
  store: ThumbnailStore;
  /** Falso durante arrastes: mostra o que já existe sem disparar extrações. */
  requestEnabled: boolean;
  /** Múltiplo da grade base (ver `thumbStrideFor`). */
  stride: number;
}

/** Quadros reais da mídia distribuídos pela largura do clipe (só a parte visível). */
export const ThumbnailStrip = memo(function ThumbnailStrip({
  clip,
  asset,
  scale,
  visible,
  store,
  requestEnabled,
  stride,
}: ThumbnailStripProps) {
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  const tileWidthPx = useMemo(() => {
    const aspect = asset.width && asset.height ? asset.width / asset.height : 16 / 9;
    return Math.min(120, Math.max(24, Math.round(THUMB_DISPLAY_PX * aspect)));
  }, [asset.width, asset.height]);
  const tiles = useMemo(
    () =>
      thumbnailTiles(
        {
          timelineStartUs: clip.timelineStartUs,
          sourceInUs: clip.sourceInUs,
          sourceOutUs: clip.sourceOutUs,
          speed: clip.speed,
        },
        scale,
        tileWidthPx,
        visible,
        THUMB_TILE_MAX_PER_CLIP,
        stride,
      ),
    [
      clip.timelineStartUs,
      clip.sourceInUs,
      clip.sourceOutUs,
      clip.speed,
      scale,
      tileWidthPx,
      visible,
      stride,
    ],
  );

  useEffect(() => {
    if (!requestEnabled) return;
    const missing = tiles.filter((t) => store.get(asset.id, asset.path, t.sourceUs) === undefined);
    if (missing.length > 0)
      store.want(
        asset,
        missing.map((t) => t.sourceUs),
      );
  }, [tiles, version, requestEnabled, store, asset]);

  return (
    <div className="thumb-strip" aria-hidden="true">
      {tiles.map((tile) => {
        const entry = store.get(asset.id, asset.path, tile.sourceUs);
        return (
          <div
            key={tile.index}
            className="thumb-tile"
            style={{ left: `${tile.offsetPx}px`, width: `${tile.widthPx}px` }}
          >
            {entry && typeof entry === 'object' ? (
              <img
                src={entry.url}
                alt=""
                draggable={false}
                data-testid="thumb"
                data-source-us={tile.sourceUs}
              />
            ) : (
              <span className={`thumb-placeholder ${entry === 'error' ? 'error' : ''}`} />
            )}
          </div>
        );
      })}
    </div>
  );
});
