import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Rational } from '../../domain/project';
import type { Caption, TextKind } from '../../domain/speech';
import { formatUs, frameDurationUs, snapToFrame } from '../../domain/time';
import { pxDeltaToTime, timeToPx, type TimelineScale } from '../../domain/timeline-scale';

type DragMode = 'move' | 'trimStart' | 'trimEnd';

interface CaptionLaneProps {
  kind: TextKind;
  captions: Caption[];
  scale: TimelineScale;
  contentPx: number;
  fps: Rational;
  selectedId: string | null;
  onSelect(id: string): void;
  /** Confirma o novo intervalo: uma entrada no histórico por arraste. */
  onCommit(id: string, startUs: number, endUs: number): void;
}

const DRAG_THRESHOLD_PX = 3;

/** Faixa de legendas: a duração segue o tempo da sequência; nada é pré-renderizado (T15). */
export const CaptionLane = memo(function CaptionLane({
  kind,
  captions,
  scale,
  contentPx,
  fps,
  selectedId,
  onSelect,
  onCommit,
}: CaptionLaneProps) {
  const [draft, setDraft] = useState<{ id: string; startUs: number; endUs: number } | null>(null);
  const stopRef = useRef<() => void>(() => undefined);
  useEffect(() => () => stopRef.current(), []);

  const begin = (e: PointerEvent<HTMLElement>, caption: Caption, mode: DragMode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(caption.id);
    const originX = e.clientX;
    const minUs = frameDurationUs(fps);
    let current: { id: string; startUs: number; endUs: number } | null = null;
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKey, true);
      stopRef.current = () => undefined;
    };
    const cancel = () => {
      stop();
      setDraft(null);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      if (!current && Math.abs(ev.clientX - originX) < DRAG_THRESHOLD_PX) return;
      const dt = pxDeltaToTime(ev.clientX - originX, scale);
      let { startUs, endUs } = caption;
      if (mode === 'move') {
        startUs = Math.max(0, snapToFrame(caption.startUs + dt, fps));
        endUs = startUs + (caption.endUs - caption.startUs);
      } else if (mode === 'trimStart') {
        startUs = Math.min(
          Math.max(0, snapToFrame(caption.startUs + dt, fps)),
          caption.endUs - minUs,
        );
      } else {
        endUs = Math.max(snapToFrame(caption.endUs + dt, fps), caption.startUs + minUs);
      }
      current = { id: caption.id, startUs, endUs };
      setDraft(current);
    };
    const onUp = () => {
      stop();
      setDraft(null);
      if (current) onCommit(current.id, current.startUs, current.endUs);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKey, true);
    stopRef.current = cancel;
  };

  return (
    <div
      className={`track-row caption-row ${kind}`}
      data-testid={kind === 'title' ? 'title-lane' : 'caption-lane'}
    >
      <div className="track-header caption-header">
        <span
          className={`track-kind ${kind}`}
          title={kind === 'title' ? 'Faixa de textos' : 'Faixa de legendas'}
        >
          T
        </span>
        <span className="track-name">{kind === 'title' ? 'Textos' : 'Legendas'}</span>
      </div>
      <div
        className={`track-lane caption-lane ${kind}`}
        style={{ width: `${contentPx}px` }}
        role="list"
      >
        {captions.map((caption) => {
          const startUs = draft?.id === caption.id ? draft.startUs : caption.startUs;
          const endUs = draft?.id === caption.id ? draft.endUs : caption.endUs;
          const classes = [
            'caption-block',
            kind,
            caption.id === selectedId ? 'selected' : '',
            caption.link?.lost ? 'lost' : '',
            caption.visible ? '' : 'off',
          ].join(' ');
          return (
            <div
              key={caption.id}
              role="listitem"
              className={classes}
              data-testid="caption-block"
              data-caption-id={caption.id}
              data-start-us={startUs}
              data-end-us={endUs}
              title={`${caption.text.replace(/\n/g, ' ')} — ${formatUs(endUs - startUs)}`}
              style={{
                left: `${timeToPx(startUs, scale)}px`,
                width: `${Math.max(3, timeToPx(endUs - startUs, scale))}px`,
              }}
              onPointerDown={(e) => begin(e, caption, 'move')}
            >
              <div
                className="trim-handle left"
                data-testid="caption-trim-start"
                onPointerDown={(e) => begin(e, caption, 'trimStart')}
              />
              <span className="caption-block-text">{caption.text.replace(/\n/g, ' ')}</span>
              <div
                className="trim-handle right"
                data-testid="caption-trim-end"
                onPointerDown={(e) => begin(e, caption, 'trimEnd')}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
});
