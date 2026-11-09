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
}

interface ClipViewProps {
  clip: Clip;
  asset: MediaAsset | undefined;
  scale: TimelineScale;
  selected: boolean;
  /** Bordas exibidas (provisórias durante um aparo); primitivas para o memo funcionar. */
  startUs: number;
  endUs: number;
  /** Clipe sendo movido: fica esmaecido no lugar; o destino aparece como fantasma. */
  dimmed: boolean;
  trimming: boolean;
  /** Enquadramento sendo ajustado no monitor: o tempo do clipe não muda. */
  transforming: boolean;
  visible: VisibleWindow;
  thumbs: ThumbnailStore;
  handlers: ClipHandlers;
  /** Faixa bloqueada: sem alças de aparo; o domínio recusa qualquer edição. */
  locked: boolean;
  /** Falso em faixa recolhida: conteúdo simplificado, sem pedir miniaturas. */
  showThumbs: boolean;
  thumbStride: number;
  /** Altura da faixa sendo arrastada: não dispara extrações. */
  resizing: boolean;
}

export const ClipView = memo(function ClipView({
  clip,
  asset,
  scale,
  selected,
  startUs,
  endUs,
  dimmed,
  trimming,
  transforming,
  visible,
  thumbs,
  handlers,
  locked,
  showThumbs,
  thumbStride,
  resizing,
}: ClipViewProps) {
  const name = asset ? fileNameOf(asset.path) : 'mídia desconhecida';
  const durationUs = endUs - startUs;
  const ready = asset?.status === 'ready';
  const classes = [
    'clip',
    asset?.kind === 'audio' ? 'audio' : 'video',
    selected ? 'selected' : '',
    ready ? '' : 'unavailable',
    dimmed ? 'dimmed' : '',
    trimming ? 'dragging' : '',
    transforming ? 'transforming' : '',
    locked ? 'locked' : '',
  ].join(' ');
  // Durante o aparo de início, a origem visível acompanha a nova borda.
  const shownClip =
    startUs === clip.timelineStartUs
      ? clip
      : {
          ...clip,
          timelineStartUs: startUs,
          sourceInUs: clip.sourceInUs + Math.round((startUs - clip.timelineStartUs) * clip.speed),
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
        left: `${timeToPx(startUs, scale)}px`,
        width: `${Math.max(2, timeToPx(durationUs, scale))}px`,
      }}
      title={`${name} — ${formatUs(durationUs)}${ready ? '' : ' (mídia ausente)'}`}
      onPointerDown={(e) => handlers.onPointerDown(e, clip, 'move')}
    >
      {showThumbs && asset && ready && asset.kind === 'video' && (
        <ThumbnailStrip
          clip={shownClip}
          asset={asset}
          scale={scale}
          visible={visible}
          store={thumbs}
          requestEnabled={!trimming && !resizing}
          stride={thumbStride}
        />
      )}
      {!locked && (
        <div
          className="trim-handle left"
          data-testid="trim-start"
          onPointerDown={(e) => handlers.onPointerDown(e, clip, 'trimStart')}
        />
      )}
      <span className="clip-label">
        <span className="clip-name">
          {asset?.kind === 'audio' ? '♪ ' : ''}
          {name}
        </span>
        <span className="clip-duration">{formatUs(durationUs)}</span>
        {clip.speed !== 1 && (
          <span className="clip-speed" data-testid="clip-speed">
            {String(clip.speed).replace('.', ',')}x
          </span>
        )}
      </span>
      {!locked && (
        <div
          className="trim-handle right"
          data-testid="trim-end"
          onPointerDown={(e) => handlers.onPointerDown(e, clip, 'trimEnd')}
        />
      )}
    </div>
  );
});
