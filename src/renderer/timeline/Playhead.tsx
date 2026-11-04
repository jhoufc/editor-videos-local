import { useEffect, type RefObject } from 'react';
import { timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import type { PlaybackController } from '../playback/playback-controller';
import { usePlayback } from '../playback/usePlayback';
import { HEADER_PX } from './types';

/** Linha do tempo atual atravessando todas as faixas; acompanha a reprodução. */
export function Playhead({
  controller,
  scale,
  scrollRef,
}: {
  controller: PlaybackController;
  scale: TimelineScale;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { timeUs, playing } = usePlayback(controller);
  const x = timeToPx(timeUs, scale);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const visibleWidth = el.clientWidth - HEADER_PX;
    if (x < el.scrollLeft || x > el.scrollLeft + visibleWidth - 20) {
      el.scrollLeft = Math.max(0, x - 40);
    }
  }, [x, playing, scrollRef]);
  return (
    <div
      className="playhead"
      style={{ left: `${HEADER_PX + x}px` }}
      data-testid="playhead"
      data-x={x}
      aria-hidden="true"
    >
      <div className="playhead-head" />
    </div>
  );
}
