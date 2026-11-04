import { memo } from 'react';
import { clipTimelineEndUs, type Clip, type MediaAsset, type Track } from '../../domain/project';
import { formatUs } from '../../domain/time';
import { timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import type { PlaybackController } from '../playback/playback-controller';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import { ClipView, type ClipHandlers } from './ClipView';
import { TrackHeader, type TrackAudioHandlers, type TrackHandlers } from './TrackHeader';
import type { DropGhost, VisibleWindow } from './types';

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
  laneRef(trackId: string, el: HTMLDivElement | null): void;
  onLaneDown(): void;
}

export const TrackRow = memo(function TrackRow(props: TrackRowProps) {
  const { track, clips, assets, scale, ghost, trim } = props;
  return (
    <div className={`track-row ${track.kind}`} data-testid={`track-${track.name}`}>
      <TrackHeader
        track={track}
        layerHint={props.layerHint}
        audioIssue={props.audioIssue}
        controller={props.controller}
        handlers={props.audioHandlers}
        trackHandlers={props.trackHandlers}
        canMoveUp={props.canMoveUp}
        canMoveDown={props.canMoveDown}
      />
      <div
        ref={(el) => props.laneRef(track.id, el)}
        className={`track-lane ${track.kind} ${ghost ? (ghost.valid ? 'drop-ok' : 'drop-bad') : ''}`}
        style={{ width: `${props.contentPx}px` }}
        role="list"
        aria-label={`Clipes de ${track.name}`}
        data-track-id={track.id}
        onPointerDown={(e) => {
          if (e.button === 0) props.onLaneDown();
        }}
      >
        {clips.map((clip) => {
          const trimming = trim?.clipId === clip.id;
          return (
            <ClipView
              key={clip.id}
              clip={clip}
              asset={assets.get(clip.assetId)}
              scale={scale}
              selected={clip.id === props.selectedClipId}
              box={
                trimming
                  ? { startUs: trim.startUs, endUs: trim.endUs }
                  : { startUs: clip.timelineStartUs, endUs: clipTimelineEndUs(clip) }
              }
              dimmed={clip.id === props.movingClipId}
              trimming={trimming}
              visible={props.visible}
              thumbs={props.thumbs}
              handlers={props.handlers}
            />
          );
        })}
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
