import { memo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { TimelineGap } from '../../domain/gaps';
import { clipTimelineEndUs, type Clip, type MediaAsset, type Track } from '../../domain/project';
import { formatUs } from '../../domain/time';
import { timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import type { PlaybackController } from '../playback/playback-controller';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import {
  clampTrackHeight,
  COLLAPSED_TRACK_HEIGHT,
  DEFAULT_TRACK_HEIGHT,
} from '../workspace/workspace-prefs';
import { ClipView, type ClipHandlers } from './ClipView';
import { TrackHeader, type TrackAudioHandlers, type TrackHandlers } from './TrackHeader';
import { thumbStrideFor, type DropGhost, type VisibleWindow } from './types';
import type { Junction, PlacedTransition } from '../../domain/transitions';
import {
  TRANSITION_DRAG_TYPE,
  TransitionMarks,
  type TransitionMarkHandlers,
} from './TransitionMarks';

interface TrackRowProps {
  track: Track;
  /** Posição visual da faixa de vídeo (1 = camada superior), para o cabeçalho. */
  layerHint: string | null;
  clips: Clip[];
  assets: Map<string, MediaAsset>;
  scale: TimelineScale;
  contentPx: number;
  selectedClipId: string | null;
  movingClipId: string | null;
  transformingClipId: string | null;
  /** Faixa do item selecionado (clipe ou lacuna). */
  active: boolean;
  gapHover: TimelineGap | null;
  gapSelected: TimelineGap | null;
  trim: { clipId: string; startUs: number; endUs: number } | null;
  ghost: DropGhost | null;
  visible: VisibleWindow;
  thumbs: ThumbnailStore;
  handlers: ClipHandlers;
  audioIssue: string | null;
  controller: PlaybackController;
  audioHandlers: TrackAudioHandlers;
  trackHandlers: TrackHandlers;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Aparência local (D-074): só muda a apresentação. */
  height: number;
  collapsed: boolean;
  emptyCount: number;
  laneRef(trackId: string, el: HTMLDivElement | null): void;
  onLaneDown(trackId: string, clientX: number): void;
  onLaneHover(trackId: string, clientX: number | null): void;
  onCloseGap(): void;
  /** Transições desta faixa (só vídeo), junções livres e seleção (CARTA 008). */
  transitions: readonly PlacedTransition[];
  junctions: readonly Junction[];
  selectedTransitionId: string | null;
  transitionDragging: boolean;
  transitionHandlers: TransitionMarkHandlers;
  /** Efeito solto sobre a faixa: o App escolhe a junção ou borda pelo ponto. */
  onTransitionDrop(trackId: string, clientX: number, kind: string): void;
}

const RESIZE_KEY_STEP_PX = 8;

function gapBox(gap: TimelineGap, scale: TimelineScale) {
  return {
    left: `${timeToPx(gap.startUs, scale)}px`,
    width: `${timeToPx(gap.durationUs, scale)}px`,
  };
}

export const TrackRow = memo(function TrackRow(props: TrackRowProps) {
  const { track, clips, assets, scale, ghost, trim, gapHover, gapSelected, trackHandlers } = props;
  // O rascunho fica aqui: durante o arraste só esta linha renderiza, sem tocar no projeto.
  const [draftHeight, setDraftHeight] = useState<number | null>(null);
  const expandedHeight = draftHeight ?? props.height;
  const shownHeight = props.collapsed ? COLLAPSED_TRACK_HEIGHT : expandedHeight;
  const stride = thumbStrideFor(shownHeight);

  const beginResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const originY = e.clientY;
    const start = props.height;
    let current = start;
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKey, true);
      setDraftHeight(null);
    };
    const cancel = () => stop();
    const onMove = (ev: globalThis.PointerEvent) => {
      current = clampTrackHeight(start + ev.clientY - originY);
      setDraftHeight(current);
    };
    const onUp = () => {
      stop();
      if (current !== start) trackHandlers.onViewChange(track.id, { height: current });
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKey, true);
  };

  const resizeByKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.key === 'ArrowDown' ? RESIZE_KEY_STEP_PX : -RESIZE_KEY_STEP_PX;
    trackHandlers.onViewChange(track.id, { height: props.height + delta });
  };

  const classes = [
    'track-row',
    track.kind,
    props.active ? 'active' : '',
    props.collapsed ? 'collapsed' : '',
    track.hidden ? 'track-hidden' : '',
    track.locked ? 'track-locked' : '',
    track.muted ? 'track-muted' : '',
  ].join(' ');

  return (
    <div
      className={classes}
      style={{ height: `${shownHeight}px` }}
      data-testid={`track-${track.name}`}
      data-height={shownHeight}
      data-collapsed={props.collapsed}
    >
      <TrackHeader
        track={track}
        layerHint={props.layerHint}
        audioIssue={props.audioIssue}
        controller={props.controller}
        handlers={props.audioHandlers}
        trackHandlers={trackHandlers}
        canMoveUp={props.canMoveUp}
        canMoveDown={props.canMoveDown}
        empty={clips.length === 0}
        emptyCount={props.emptyCount}
        height={expandedHeight}
        collapsed={props.collapsed}
      >
        {!props.collapsed && (
          <div
            className="track-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label={`Altura de ${track.name}`}
            aria-valuenow={expandedHeight}
            tabIndex={0}
            title="Arraste para mudar a altura (duplo clique restaura)"
            data-testid={`track-resize-${track.name}`}
            onPointerDown={beginResize}
            onKeyDown={resizeByKey}
            onDoubleClick={() =>
              trackHandlers.onViewChange(track.id, { height: DEFAULT_TRACK_HEIGHT })
            }
          />
        )}
        {draftHeight !== null && (
          <span className="track-size-label" data-testid="track-size-label">
            {draftHeight} px
          </span>
        )}
      </TrackHeader>
      <div
        ref={(el) => props.laneRef(track.id, el)}
        className={`track-lane ${track.kind} ${ghost ? (ghost.valid ? 'drop-ok' : 'drop-bad') : ''}`}
        style={{ width: `${props.contentPx}px` }}
        role="list"
        aria-label={`Clipes de ${track.name}`}
        data-track-id={track.id}
        onPointerDown={(e) => {
          if (e.button === 0) props.onLaneDown(track.id, e.clientX);
        }}
        onPointerMove={(e) => props.onLaneHover(track.id, e.clientX)}
        onPointerLeave={() => props.onLaneHover(track.id, null)}
        onDragOver={(e) => {
          if (track.kind !== 'video' || !e.dataTransfer.types.includes(TRANSITION_DRAG_TYPE))
            return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(e) => {
          const kind = e.dataTransfer.getData(TRANSITION_DRAG_TYPE);
          if (track.kind !== 'video' || !kind) return;
          e.preventDefault();
          props.onTransitionDrop(track.id, e.clientX, kind);
        }}
      >
        {gapHover && (
          <div className="gap-hover" data-testid="gap-hover" style={gapBox(gapHover, scale)}>
            <span>{formatUs(gapHover.durationUs)}</span>
          </div>
        )}
        {gapSelected && (
          <div
            className="gap-selected"
            data-testid="gap-selected"
            data-start-us={gapSelected.startUs}
            data-end-us={gapSelected.endUs}
            style={gapBox(gapSelected, scale)}
          >
            <div className="gap-actions">
              <span>{formatUs(gapSelected.durationUs)}</span>
              <button
                className="small"
                data-testid="gap-close-inline"
                title="Fechar lacuna nesta faixa (Delete)"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={props.onCloseGap}
              >
                Fechar lacuna
              </button>
            </div>
          </div>
        )}
        {clips.map((clip) => {
          const trimming = trim?.clipId === clip.id;
          return (
            <ClipView
              key={clip.id}
              clip={clip}
              asset={assets.get(clip.assetId)}
              scale={scale}
              selected={clip.id === props.selectedClipId}
              startUs={trimming ? trim.startUs : clip.timelineStartUs}
              endUs={trimming ? trim.endUs : clipTimelineEndUs(clip)}
              dimmed={clip.id === props.movingClipId}
              trimming={trimming}
              transforming={clip.id === props.transformingClipId}
              visible={props.visible}
              thumbs={props.thumbs}
              handlers={props.handlers}
              locked={track.locked}
              showThumbs={!props.collapsed}
              thumbStride={stride}
              resizing={draftHeight !== null}
            />
          );
        })}
        {track.kind === 'video' && (
          <TransitionMarks
            placed={props.transitions}
            junctions={props.junctions}
            scale={scale}
            selectedId={props.selectedTransitionId}
            locked={track.locked}
            showJunctions={props.transitionDragging}
            handlers={props.transitionHandlers}
          />
        )}
        {ghost && (
          <div
            className={`drop-ghost ${ghost.valid ? 'valid' : 'invalid'}`}
            data-testid="drop-ghost"
            data-valid={ghost.valid}
            style={{
              left: `${timeToPx(ghost.startUs, scale)}px`,
              width: `${Math.max(2, timeToPx(ghost.durationUs, scale))}px`,
            }}
          >
            <span>{ghost.label}</span>
            <span>{formatUs(ghost.startUs)}</span>
          </div>
        )}
      </div>
    </div>
  );
});
