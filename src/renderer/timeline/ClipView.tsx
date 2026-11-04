import { memo, type PointerEvent } from 'react';
import type { Clip, MediaAsset } from '../../domain/project';
import { formatUs } from '../../domain/time';
import { timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import { fileNameOf } from '../../shared/paths';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import { ThumbnailStrip } from './ThumbnailStrip';
import type { VisibleWindow } from './types';

export type ClipDragMode = 'move' | 'trimStart' | 'trimEnd';

export interface ClipHandlers {
  onPointerDown(e: PointerEvent<HTMLDivElement>, clip: Clip, mode: ClipDragMode): void;
  onPointerMove(e: PointerEvent<HTMLDivElement>): void;
  onPointerUp(e: PointerEvent<HTMLDivElement>): void;
  onLostCapture(): void;
}

interface ClipViewProps {
  clip: Clip;
  asset: MediaAsset | undefined;
  scale: TimelineScale;
  selected: boolean;
  /** Bordas provisórias durante um aparo. */
  box: { startUs: number; endUs: number };
  /** Clipe sendo movido: fica esmaecido no lugar; o destino aparece como fantasma. */
  dimmed: boolean;
  trimming: boolean;
  visible: VisibleWindow;
  thumbs: ThumbnailStore;
  handlers: ClipHandlers;
}

export const ClipView = memo(function ClipView({
  clip,
  asset,
  scale,
  selected,
  box,
  dimmed,
  trimming,
  visible,
  thumbs,
  handlers,
}: ClipViewProps) {
  const name = asset ? fileNameOf(asset.path) : 'mídia desconhecida';
  const durationUs = box.endUs - box.startUs;
  const ready = asset?.status === 'ready';
  const classes = [
    'clip',
    asset?.kind === 'audio' ? 'audio' : 'video',
    selected ? 'selected' : '',
    ready ? '' : 'unavailable',
    dimmed ? 'dimmed' : '',
    trimming ? 'dragging' : '',
  ].join(' ');
  // Durante o aparo de início, a origem visível acompanha a nova borda.
  const shownClip =
    box.startUs === clip.timelineStartUs
      ? clip
      : {
          ...clip,
          timelineStartUs: box.startUs,
          sourceInUs:
            clip.sourceInUs + Math.round((box.startUs - clip.timelineStartUs) * clip.speed),
        };

  return (
    <div
      role="listitem"
      className={classes}
      data-testid="clip"
      data-clip-id={clip.id}
      data-track-id={clip.trackId}
      aria-selected={selected}
      style={{
        left: `${timeToPx(box.startUs, scale)}px`,
        width: `${Math.max(2, timeToPx(durationUs, scale))}px`,
      }}
      title={`${name} — ${formatUs(durationUs)}${ready ? '' : ' (mídia ausente)'}`}
      onPointerDown={(e) => handlers.onPointerDown(e, clip, 'move')}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onLostPointerCapture={handlers.onLostCapture}
    >
      {asset && ready && asset.kind === 'video' && (
        <ThumbnailStrip
          clip={shownClip}
          asset={asset}
          scale={scale}
          visible={visible}
          store={thumbs}
          requestEnabled={!trimming}
        />
      )}
      <div
        className="trim-handle left"
        data-testid="trim-start"
        onPointerDown={(e) => handlers.onPointerDown(e, clip, 'trimStart')}
      />
      <span className="clip-label">
        <span className="clip-name">
          {asset?.kind === 'audio' ? '♪ ' : ''}
          {name}
        </span>
        <span className="clip-duration">{formatUs(durationUs)}</span>
      </span>
      <div
        className="trim-handle right"
        data-testid="trim-end"
        onPointerDown={(e) => handlers.onPointerDown(e, clip, 'trimEnd')}
      />
    </div>
  );
});
