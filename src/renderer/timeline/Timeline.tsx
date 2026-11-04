import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from 'react';
import { magnetStart, moveClip, sequenceDurationUs, trimLimits } from '../../domain/edit';
import {
  clipTimelineEndUs,
  clipsOfTrack,
  tracksForDisplay,
  type Clip,
  type MediaAsset,
  type Project,
} from '../../domain/project';
import { snapToFrame, US_PER_SECOND } from '../../domain/time';
import { pxDeltaToTime, pxToTime, timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import { fileNameOf } from '../../shared/paths';
import type { PlaybackController } from '../playback/playback-controller';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import type { ClipDragMode, ClipHandlers } from './ClipView';
import { Playhead } from './Playhead';
import { TimelineRuler } from './TimelineRuler';
import { TrackRow } from './TrackRow';
import {
  DRAG_THRESHOLD_PX,
  HEADER_PX,
  SNAP_PX,
  type DropGhost,
  type TimelineApi,
  type TimelineEdit,
  type TimelineHit,
  type VisibleWindow,
} from './types';

interface ClipDrag {
  clipId: string;
  mode: ClipDragMode;
  pointerId: number;
  originX: number;
  origStartUs: number;
  origEndUs: number;
  origTrackId: string;
  valueUs: number;
  trackId: string;
  valid: boolean;
  moved: boolean;
}

interface TimelineProps {
  project: Project;
  scale: TimelineScale;
  selectedClipId: string | null;
  controller: PlaybackController;
  thumbs: ThumbnailStore;
  /** Destino de um arraste vindo da biblioteca (controlado pelo App). */
  externalGhost: DropGhost | null;
  apiRef: Ref<TimelineApi>;
  onSelect(clipId: string | null): void;
  onEdit(edit: TimelineEdit): void;
  onViewportWidth(px: number): void;
}

const TRAILING_SPACE_US = 5 * US_PER_SECOND;
const VISIBLE_MARGIN_PX = 300;
const SCROLL_QUANTUM_PX = 100;

export function Timeline(props: TimelineProps) {
  const { project, scale, controller, thumbs, onViewportWidth } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const lanes = useRef(new Map<string, HTMLDivElement>());
  const [viewport, setViewport] = useState({ left: 0, width: 800 });

  // Estado de arraste: o ref é a fonte síncrona para os handlers (corrige a corrida
  // da CARTA 002 em que um soltar rápido lia um estado ainda não renderizado).
  const dragRef = useRef<ClipDrag | null>(null);
  const [drag, setDragState] = useState<ClipDrag | null>(null);
  const setDrag = useCallback((next: ClipDrag | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);

  // Últimos valores para handlers estáveis (ClipView é memoizado).
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  // ---- viewport (rolagem e largura) ----
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const left = Math.floor(el.scrollLeft / SCROLL_QUANTUM_PX) * SCROLL_QUANTUM_PX;
      const width = el.clientWidth - HEADER_PX;
      setViewport((v) => (v.left === left && v.width === width ? v : { left, width }));
      onViewportWidth(width);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    el.addEventListener('scroll', schedule, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [onViewportWidth]);

  const sequenceUs = sequenceDurationUs(project);
  const contentUs = Math.max(sequenceUs + TRAILING_SPACE_US, pxToTime(viewport.width, scale));
  const contentPx = timeToPx(contentUs, scale);
  const visible: VisibleWindow = useMemo(
    () => ({
      startUs: pxToTime(viewport.left - VISIBLE_MARGIN_PX, scale),
      endUs: pxToTime(
        viewport.left + viewport.width + VISIBLE_MARGIN_PX + SCROLL_QUANTUM_PX,
        scale,
      ),
    }),
    [viewport, scale],
  );
  const tracks = useMemo(() => tracksForDisplay(project), [project]);
  const assets = useMemo(
    () => new Map<string, MediaAsset>(project.assets.map((a) => [a.id, a])),
    [project.assets],
  );
  const topVideoId = tracks.find((t) => t.kind === 'video')?.id;

  // ---- coordenadas: um único sistema para régua, clipes e soltar da biblioteca ----
  const timeAt = (clientX: number) =>
    pxToTime(clientX - (rulerRef.current?.getBoundingClientRect().left ?? 0), latest.current.scale);

  const hitTest = useCallback((clientX: number, clientY: number): TimelineHit | null => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return null;
    const box = scrollEl.getBoundingClientRect();
    // Sobre o cabeçalho de uma faixa vale o instante 0 dessa faixa (pxToTime limita a 0).
    if (clientX < box.left || clientX > box.right) return null;
    if (clientY < box.top || clientY > box.bottom) return null;
    for (const [trackId, lane] of lanes.current) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) {
        return {
          trackId,
          timeUs: pxToTime(clientX - r.left, latest.current.scale),
        };
      }
    }
    return null;
  }, []);
  useImperativeHandle(props.apiRef, () => ({ hitTest }), [hitTest]);

  const laneRef = useCallback((trackId: string, el: HTMLDivElement | null) => {
    if (el) lanes.current.set(trackId, el);
    else lanes.current.delete(trackId);
  }, []);

  // ---- régua ----
  const onSeekPointer = useCallback(
    (e: PointerEvent<HTMLDivElement>, phase: 'down' | 'move') => {
      if (phase === 'down') {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        controller.pause();
      } else if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
        return;
      }
      controller.seek(snapToFrame(timeAt(e.clientX), latest.current.project.fps));
    },

    [controller],
  );

  // ---- arraste de clipes ----
  const propose = (state: ClipDrag, clientX: number, clientY: number): Partial<ClipDrag> => {
    const { project: p, scale: s } = latest.current;
    const dt = pxDeltaToTime(clientX - state.originX, s);
    if (state.mode === 'move') {
      const trackId = hitTest(clientX, clientY)?.trackId ?? state.trackId;
      const duration = state.origEndUs - state.origStartUs;
      const raw = state.origStartUs + dt;
      const start =
        magnetStart(
          p,
          trackId,
          raw,
          duration,
          pxDeltaToTime(SNAP_PX, s),
          controller.getSnapshot().timeUs,
          state.clipId,
        ) ?? Math.max(0, snapToFrame(raw, p.fps));
      const result = moveClip(p, state.clipId, start, trackId);
      const valid = result.ok || result.error.code === 'EDIT_NOOP';
      return { valueUs: start, trackId, valid };
    }
    const limits = trimLimits(p, state.clipId);
    if (!limits.ok) return { valid: false };
    const { startMinUs, startMaxUs, endMinUs, endMaxUs } = limits.value;
    // Aparos ficam limitados ao intervalo válido: o que se vê é sempre aplicável.
    if (state.mode === 'trimStart') {
      const v = snapToFrame(state.origStartUs + dt, p.fps);
      return { valueUs: Math.min(startMaxUs, Math.max(startMinUs, v)), valid: true };
    }
    const v = snapToFrame(state.origEndUs + dt, p.fps);
    return { valueUs: Math.min(endMaxUs, Math.max(endMinUs, v)), valid: true };
  };

  const handlers: ClipHandlers = useMemo(
    () => ({
      onPointerDown(e, clip: Clip, mode) {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        latest.current.onSelect(clip.id);
        const start = clip.timelineStartUs;
        const end = clipTimelineEndUs(clip);
        setDrag({
          clipId: clip.id,
          mode,
          pointerId: e.pointerId,
          originX: e.clientX,
          origStartUs: start,
          origEndUs: end,
          origTrackId: clip.trackId,
          valueUs: mode === 'trimEnd' ? end : start,
          trackId: clip.trackId,
          valid: true,
          moved: false,
        });
      },
      onPointerMove(e) {
        const state = dragRef.current;
        if (!state || state.pointerId !== e.pointerId) return;
        const moved = state.moved || Math.abs(e.clientX - state.originX) >= DRAG_THRESHOLD_PX;
        if (!moved && state.mode !== 'move') return;
        const next = { ...state, ...propose(state, e.clientX, e.clientY) };
        // Mudança só vertical também conta como arraste.
        next.moved = moved || next.trackId !== state.origTrackId;
        if (next.moved) setDrag(next);
      },
      onPointerUp(e) {
        const state = dragRef.current;
        if (!state || state.pointerId !== e.pointerId) return;
        setDrag(null);
        if (!state.moved) return;
        const { onEdit } = latest.current;
        // Uma única operação de domínio por arraste confirmado.
        if (state.mode === 'move') {
          if (state.valueUs !== state.origStartUs || state.trackId !== state.origTrackId) {
            onEdit({
              kind: 'move',
              clipId: state.clipId,
              startUs: state.valueUs,
              trackId: state.trackId,
            });
          }
        } else if (state.mode === 'trimStart') {
          if (state.valueUs !== state.origStartUs) {
            onEdit({ kind: 'trimStart', clipId: state.clipId, startUs: state.valueUs });
          }
        } else if (state.valueUs !== state.origEndUs) {
          onEdit({ kind: 'trimEnd', clipId: state.clipId, endUs: state.valueUs });
        }
      },
      onLostCapture() {
        if (dragRef.current) setDrag(null);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setDrag, hitTest, controller],
  );

  // Esc cancela o arraste de clipe sem alterar o projeto.
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDrag(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag, setDrag]);

  const movingGhost: DropGhost | null =
    drag && drag.mode === 'move' && drag.moved
      ? {
          trackId: drag.trackId,
          startUs: drag.valueUs,
          durationUs: drag.origEndUs - drag.origStartUs,
          valid: drag.valid,
          label: (() => {
            const clip = project.clips.find((c) => c.id === drag.clipId);
            const asset = clip && assets.get(clip.assetId);
            return asset ? fileNameOf(asset.path) : 'clipe';
          })(),
        }
      : null;
  const ghost = movingGhost ?? props.externalGhost;
  const trim =
    drag && drag.moved && drag.mode !== 'move'
      ? {
          clipId: drag.clipId,
          startUs: drag.mode === 'trimStart' ? drag.valueUs : drag.origStartUs,
          endUs: drag.mode === 'trimEnd' ? drag.valueUs : drag.origEndUs,
        }
      : null;

  const onLaneDown = useCallback(() => latest.current.onSelect(null), []);

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-grid" style={{ width: `${HEADER_PX + contentPx}px` }}>
          <div className="ruler-row">
            <div className="track-header corner">Faixas</div>
            <TimelineRuler
              scale={scale}
              contentUs={contentUs}
              rulerRef={rulerRef}
              onSeekPointer={onSeekPointer}
            />
          </div>
          {tracks.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              layerHint={
                track.kind === 'video'
                  ? track.id === topVideoId
                    ? 'camada superior'
                    : 'abaixo'
                  : null
              }
              clips={clipsOfTrack(project, track.id)}
              assets={assets}
              scale={scale}
              contentPx={contentPx}
              selectedClipId={props.selectedClipId}
              movingClipId={drag?.mode === 'move' && drag.moved ? drag.clipId : null}
              trim={
                trim?.clipId &&
                project.clips.some((c) => c.id === trim.clipId && c.trackId === track.id)
                  ? trim
                  : null
              }
              ghost={ghost?.trackId === track.id ? ghost : null}
              visible={visible}
              thumbs={thumbs}
              handlers={handlers}
              laneRef={laneRef}
              onLaneDown={onLaneDown}
            />
          ))}
          <Playhead controller={controller} scale={scale} scrollRef={scrollRef} />
        </div>
      </div>
    </section>
  );
}
