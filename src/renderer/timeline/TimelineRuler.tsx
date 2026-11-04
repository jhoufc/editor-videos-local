import { memo, type PointerEvent, type RefObject } from 'react';
import { US_PER_SECOND } from '../../domain/time';
import { rulerStepUs, timeToPx, type TimelineScale } from '../../domain/timeline-scale';

interface TimelineRulerProps {
  scale: TimelineScale;
  contentUs: number;
  rulerRef: RefObject<HTMLDivElement | null>;
  onSeekPointer(e: PointerEvent<HTMLDivElement>, phase: 'down' | 'move'): void;
  /** Posição do ponteiro sobre a régua (null ao sair) — só para a prévia de hover. */
  onHover(clientX: number | null): void;
}

function formatRulerLabel(us: number, stepUs: number): string {
  const seconds = us / US_PER_SECOND;
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  const decimals = stepUs < US_PER_SECOND ? 1 : 0;
  return `${m}:${s.toFixed(decimals).padStart(decimals ? 4 : 2, '0')}`;
}

/** Régua compartilhada: clicar ou arrastar posiciona o playhead. */
export const TimelineRuler = memo(function TimelineRuler({
  scale,
  contentUs,
  rulerRef,
  onSeekPointer,
  onHover,
}: TimelineRulerProps) {
  const step = rulerStepUs(scale);
  const ticks: number[] = [];
  for (let t = 0; t <= contentUs; t += step) ticks.push(t);
  return (
    <div
      ref={rulerRef}
      className="ruler"
      data-testid="ruler"
      aria-label="Régua temporal: clique ou arraste para posicionar o playhead"
      onPointerDown={(e) => onSeekPointer(e, 'down')}
      onPointerMove={(e) => {
        onSeekPointer(e, 'move');
        onHover(e.clientX);
      }}
      onPointerLeave={() => onHover(null)}
    >
      {ticks.map((t) => (
        <div key={t} className="tick" style={{ left: `${timeToPx(t, scale)}px` }}>
          <span>{formatRulerLabel(t, step)}</span>
        </div>
      ))}
    </div>
  );
});
