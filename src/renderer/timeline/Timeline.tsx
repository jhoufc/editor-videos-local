import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type Ref,
} from 'react';
import { magnetStart, sequenceDurationUs, trimLimits } from '../../domain/edit';
import { emptyRegionAt, isGap, type TimelineGap } from '../../domain/gaps';
import { planPlacement, type Placement } from '../../domain/placement';
import { resolvePreview } from '../../domain/preview';
import {
  clipTimelineEndUs,
  clipsOfTrack,
  tracksForDisplay,
  type Clip,
  type MediaAsset,
  type Project,
  type TrackKind,
} from '../../domain/project';
import { formatTimecode, snapToFrame, US_PER_SECOND } from '../../domain/time';
import { removableEmptyTracks } from '../../domain/tracks';
import {
  anchoredScrollLeft,
  clampZoom,
  pxDeltaToTime,
  pxToTime,
  timeToPx,
  type TimelineScale,
} from '../../domain/timeline-scale';
import { fileNameOf } from '../../shared/paths';
import { MoreIcon } from '../components/Icons';
import { PopupMenu, type MenuAnchor } from '../components/PopupMenu';
import type { PlaybackController } from '../playback/playback-controller';
import type { ThumbnailStore } from '../thumbnails/thumbnail-store';
import {
  DEFAULT_TRACK_VIEW,
  type TrackView,
  type TrackViewCommand,
} from '../workspace/workspace-prefs';
import type { TrackAudioHandlers, TrackHandlers } from './TrackHeader';
import type { ClipDragMode, ClipHandlers } from './ClipView';
import { Playhead } from './Playhead';
import { CaptionLane } from './CaptionLane';
import { TimelineRuler } from './TimelineRuler';
import { TrackRow } from './TrackRow';
import type { TransitionMarkHandlers } from './TransitionMarks';
import {
  effectiveTransitions,
  junctionsOf,
  type Junction,
  type PlacedTransition,
} from '../../domain/transitions';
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
  /** Faixa sob o ponteiro (null = área de nova faixa). */
  desiredTrackId: string | null;
  placement: Placement;
  valid: boolean;
  moved: boolean;
}

interface TimelineProps {
  project: Project;
  scale: TimelineScale;
  selectedClipId: string | null;
  selectedGap: TimelineGap | null;
  /** Clipe com enquadramento sendo ajustado no monitor. */
  transformingClipId: string | null;
  controller: PlaybackController;
  thumbs: ThumbnailStore;
  /** Destino de um arraste vindo da biblioteca (controlado pelo App). */
  externalGhost: DropGhost | null;
  apiRef: Ref<TimelineApi>;
  onSelect(clipId: string | null): void;
  onSelectGap(trackId: string, atUs: number): void;
  onCloseGap(): void;
  onEdit(edit: TimelineEdit): void;
  onViewportWidth(px: number): void;
  audioHandlers: TrackAudioHandlers;
  trackHandlers: TrackHandlers;
  /** Zoom pedido pela própria timeline (Alt + roda). */
  onZoom(pxPerSecond: number): void;
  /** Aparência local das faixas deste projeto (só o que difere do padrão). */
  trackViews: Readonly<Record<string, TrackView>>;
  onTrackViewCommand(command: TrackViewCommand): void;
  selectedCaptionId: string | null;
  onSelectCaption(id: string): void;
  onCaptionTiming(id: string, startUs: number, endUs: number): void;
  /** Transições (CARTA 008): seleção, arraste vindo do painel e ações das marcas. */
  selectedTransitionId: string | null;
  transitionDragging: boolean;
  transitionHandlers: TransitionMarkHandlers;
  onTransitionDrop(trackId: string, timeUs: number, kind: string): void;
}

const TRAILING_SPACE_US = 5 * US_PER_SECOND;
const VISIBLE_MARGIN_PX = 300;
const SCROLL_QUANTUM_PX = 100;

export function Timeline(props: TimelineProps) {
  const { project, scale, controller, thumbs, onViewportWidth } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const lanes = useRef(new Map<string, HTMLDivElement>());
  const newZoneRef = useRef<HTMLDivElement>(null);
  /** Rolagem a aplicar depois que a nova escala for renderizada (zoom com âncora). */
  const pendingScroll = useRef<number | null>(null);
  const [hover, setHover] = useState<{ timeUs: number } | null>(null);
  const [gapHover, setGapHover] = useState<{ trackId: string; startUs: number } | null>(null);
  const [viewport, setViewport] = useState({ left: 0, width: 800 });
  const [timelineMenu, setTimelineMenu] = useState<MenuAnchor | null>(null);
  const closeTimelineMenu = useCallback(() => setTimelineMenu(null), []);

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
  const clipsByTrack = useMemo(
    () => new Map(tracks.map((t) => [t.id, clipsOfTrack(project, t.id)])),
    [project, tracks],
  );
  const assets = useMemo(
    () => new Map<string, MediaAsset>(project.assets.map((a) => [a.id, a])),
    [project.assets],
  );
  const emptyCount = useMemo(() => removableEmptyTracks(project).length, [project]);
  // Listas estáveis por faixa: a linha (memo) só renderiza quando as dela mudam.
  const transitionsByTrack = useMemo(() => {
    const map = new Map<string, PlacedTransition[]>();
    for (const placed of effectiveTransitions(project)) {
      map.set(placed.trackId, [...(map.get(placed.trackId) ?? []), placed]);
    }
    return map;
  }, [project]);
  const junctionsByTrack = useMemo(
    () => new Map(tracks.map((t) => [t.id, junctionsOf(project, t.id)])),
    [project, tracks],
  );
  const topVideoId = tracks.find((t) => t.kind === 'video')?.id;
  const audioIssues = useSyncExternalStore(controller.subscribe, controller.getAudioIssues);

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
    const rulerBox = rulerRef.current?.getBoundingClientRect();
    const timeUs = pxToTime(
      clientX - (rulerBox?.left ?? box.left + HEADER_PX),
      latest.current.scale,
    );
    if (rulerBox && clientY < rulerBox.bottom) return null; // régua não é destino
    for (const [trackId, lane] of lanes.current) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return { trackId, timeUs };
    }
    // Abaixo das faixas (ou timeline vazia): área de nova faixa.
    const zone = newZoneRef.current?.getBoundingClientRect();
    if (zone && clientY >= zone.top) return { trackId: null, timeUs };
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
      const hit = hitTest(clientX, clientY);
      // Fora da timeline mantém o último destino; área vazia = nova faixa.
      const desiredTrackId = hit ? hit.trackId : state.desiredTrackId;
      const duration = state.origEndUs - state.origStartUs;
      const raw = state.origStartUs + dt;
      const magnet =
        desiredTrackId !== null
          ? magnetStart(
              p,
              desiredTrackId,
              raw,
              duration,
              pxDeltaToTime(SNAP_PX, s),
              controller.getSnapshot().timeUs,
              state.clipId,
            )
          : null;
      const start = magnet ?? Math.max(0, snapToFrame(raw, p.fps));
      const clip = p.clips.find((c) => c.id === state.clipId)!;
      const kind = p.assets.find((a) => a.id === clip.assetId)?.kind ?? 'video';
      const placement = planPlacement(p, {
        mediaKind: kind,
        startUs: start,
        durationUs: duration,
        desiredTrackId,
        ignoreClipId: state.clipId,
      });
      return { valueUs: start, desiredTrackId, placement, valid: placement.kind !== 'invalid' };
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

  /**
   * Arraste de clipes por eventos da JANELA (D-060): a captura de ponteiro do elemento
   * podia ser perdida no meio do arraste (re-renderização/mudança de layout) e o soltar
   * nunca chegava ao clipe — causa da intermitência P-030. Agora mover/soltar não
   * dependem do elemento; só Esc ou perda de foco da janela cancelam.
   */
  const detachWindow = useRef<() => void>(() => undefined);

  const finishDrag = (e: { pointerId: number }) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    detachWindow.current();
    setDrag(null);
    if (!state.moved) return;
    const { onEdit } = latest.current;
    // Uma única operação de domínio por arraste confirmado.
    if (state.mode === 'move') {
      const sameTrack =
        state.placement.kind === 'existing' && state.placement.trackId === state.origTrackId;
      if (state.valueUs !== state.origStartUs || !sameTrack) {
        onEdit({
          kind: 'move',
          clipId: state.clipId,
          startUs: state.valueUs,
          placement: state.placement,
        });
      }
    } else if (state.mode === 'trimStart') {
      if (state.valueUs !== state.origStartUs) {
        onEdit({ kind: 'trimStart', clipId: state.clipId, startUs: state.valueUs });
      }
    } else if (state.valueUs !== state.origEndUs) {
      onEdit({ kind: 'trimEnd', clipId: state.clipId, endUs: state.valueUs });
    }
  };

  const moveDrag = (e: { pointerId: number; clientX: number; clientY: number }) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const moved = state.moved || Math.abs(e.clientX - state.originX) >= DRAG_THRESHOLD_PX;
    if (!moved && state.mode !== 'move') return;
    const next = { ...state, ...propose(state, e.clientX, e.clientY) };
    // Mudança só vertical também conta como arraste.
    next.moved = moved || next.desiredTrackId !== state.origTrackId;
    if (next.moved) setDrag(next);
  };

  const cancelDrag = useCallback(() => {
    detachWindow.current();
    if (dragRef.current) setDrag(null);
  }, [setDrag]);

  const handlers: ClipHandlers = useMemo(
    () => ({
      onPointerDown(e, clip: Clip, mode) {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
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
          desiredTrackId: clip.trackId,
          placement: { kind: 'existing', trackId: clip.trackId, redirected: false },
          valid: true,
          moved: false,
        });
        detachWindow.current();
        const onMove = (ev: globalThis.PointerEvent) => moveDrag(ev);
        const onUp = (ev: globalThis.PointerEvent) => finishDrag(ev);
        const onBlur = () => cancelDrag();
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('blur', onBlur);
        detachWindow.current = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('blur', onBlur);
          detachWindow.current = () => undefined;
        };
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setDrag, hitTest, controller, cancelDrag],
  );
  useEffect(() => () => detachWindow.current(), []);

  // Esc cancela o arraste de clipe sem alterar o projeto.
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelDrag();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag, cancelDrag]);

  const movingGhost: DropGhost | null =
    drag && drag.mode === 'move' && drag.moved
      ? ghostFor(
          project,
          drag.placement,
          drag.desiredTrackId,
          drag.valueUs,
          drag.origEndUs - drag.origStartUs,
          (() => {
            const clip = project.clips.find((c) => c.id === drag.clipId);
            const asset = clip && assets.get(clip.assetId);
            return asset ? fileNameOf(asset.path) : 'clipe';
          })(),
        )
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

  // ---- lacunas: derivadas a cada consulta; só as fecháveis reagem ao cursor ----
  const gapAt = (trackId: string, clientX: number): TimelineGap | null => {
    const region = emptyRegionAt(latest.current.project, trackId, timeAt(clientX));
    return isGap(region) ? region : null;
  };
  const onLaneDown = useCallback((trackId: string, clientX: number) => {
    const gap = gapAt(trackId, clientX);
    if (gap) latest.current.onSelectGap(trackId, gap.startUs);
    else latest.current.onSelect(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onLaneHover = useCallback((trackId: string, clientX: number | null) => {
    const gap = clientX === null || dragRef.current ? null : gapAt(trackId, clientX);
    setGapHover((current) =>
      current?.trackId === gap?.trackId && current?.startUs === gap?.startUs
        ? current
        : gap && { trackId, startUs: gap.startUs },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hoveredGap = useMemo(() => {
    if (!gapHover || drag) return null;
    const region = emptyRegionAt(project, gapHover.trackId, gapHover.startUs);
    return isGap(region) ? region : null;
  }, [gapHover, drag, project]);
  const selectedClipTrack = project.clips.find((c) => c.id === props.selectedClipId)?.trackId;
  const { selectedGap, onCloseGap } = props;

  // ---- zoom com Alt + roda, mantendo o instante sob o cursor ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.altKey || e.deltaY === 0) return; // sem Alt: rolagem normal
      e.preventDefault();
      const box = el.getBoundingClientRect();
      const cursorOffsetPx = Math.max(0, e.clientX - box.left - HEADER_PX);
      const { scale: s } = latest.current;
      const timeUs = pxToTime(el.scrollLeft + cursorOffsetPx, s);
      const next = clampZoom(s.pxPerSecond * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
      if (next === s.pxPerSecond) return;
      pendingScroll.current = anchoredScrollLeft(timeUs, { pxPerSecond: next }, cursorOffsetPx);
      latest.current.onZoom(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && pendingScroll.current !== null) {
      el.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [scale]);

  // Estável: as linhas (memo) não renderizam de novo a cada renderização do App.
  const onTransitionDrop = useCallback(
    (trackId: string, clientX: number, kind: string) =>
      latest.current.onTransitionDrop(
        trackId,
        pxToTime(
          clientX - (rulerRef.current?.getBoundingClientRect().left ?? 0),
          latest.current.scale,
        ),
        kind,
      ),
    [],
  );

  const onRulerHover = useCallback((clientX: number | null) => {
    setHover(clientX === null ? null : { timeUs: timeAt(clientX) });
  }, []);

  const rowFor = (track: (typeof tracks)[number]) => (
    <TrackRow
      key={track.id}
      track={track}
      layerHint={
        track.kind === 'video' ? (track.id === topVideoId ? 'camada superior' : 'abaixo') : null
      }
      clips={clipsByTrack.get(track.id) ?? NO_CLIPS}
      assets={assets}
      scale={scale}
      contentPx={contentPx}
      selectedClipId={props.selectedClipId}
      movingClipId={drag?.mode === 'move' && drag.moved ? drag.clipId : null}
      transformingClipId={props.transformingClipId}
      active={track.id === (selectedGap?.trackId ?? selectedClipTrack)}
      gapHover={
        hoveredGap?.trackId === track.id && hoveredGap.startUs !== selectedGap?.startUs
          ? hoveredGap
          : null
      }
      gapSelected={selectedGap?.trackId === track.id ? selectedGap : null}
      trim={
        trim?.clipId && project.clips.some((c) => c.id === trim.clipId && c.trackId === track.id)
          ? trim
          : null
      }
      ghost={ghost?.trackId === track.id ? ghost : null}
      visible={visible}
      thumbs={thumbs}
      handlers={handlers}
      audioIssue={audioIssues[track.id] ?? null}
      controller={controller}
      audioHandlers={props.audioHandlers}
      trackHandlers={props.trackHandlers}
      canMoveUp={tracks.filter((t) => t.kind === track.kind)[0]?.id !== track.id}
      canMoveDown={tracks.filter((t) => t.kind === track.kind).at(-1)?.id !== track.id}
      height={(props.trackViews[track.id] ?? DEFAULT_TRACK_VIEW).height}
      collapsed={(props.trackViews[track.id] ?? DEFAULT_TRACK_VIEW).collapsed}
      emptyCount={emptyCount}
      laneRef={laneRef}
      onLaneDown={onLaneDown}
      onLaneHover={onLaneHover}
      onCloseGap={onCloseGap}
      transitions={transitionsByTrack.get(track.id) ?? NO_TRANSITIONS}
      junctions={junctionsByTrack.get(track.id) ?? NO_JUNCTIONS}
      selectedTransitionId={props.selectedTransitionId}
      transitionDragging={props.transitionDragging}
      transitionHandlers={props.transitionHandlers}
      onTransitionDrop={onTransitionDrop}
    />
  );
  const videoTracks = tracks.filter((t) => t.kind === 'video');
  const audioTracks = tracks.filter((t) => t.kind === 'audio');
  const newGhost = ghost && ghost.trackId === null ? ghost : null;

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-grid" style={{ width: `${HEADER_PX + contentPx}px` }}>
          <div className="ruler-row">
            <div className="track-header corner">
              <span>Faixas</span>
              <span className="corner-actions">
                <button
                  onClick={() => props.trackHandlers.onAdd('video')}
                  title="Nova faixa de vídeo (vira a camada superior)"
                  data-testid="add-video-track"
                >
                  + Vídeo
                </button>
                <button
                  onClick={() => props.trackHandlers.onAdd('audio')}
                  title="Nova faixa de áudio"
                  data-testid="add-audio-track"
                >
                  + Áudio
                </button>
                <button
                  aria-label="Opções das faixas"
                  aria-haspopup="menu"
                  aria-expanded={timelineMenu !== null}
                  title="Opções das faixas"
                  data-testid="timeline-menu"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setTimelineMenu((open) =>
                      open ? null : { left: r.left, top: r.top, bottom: r.bottom },
                    );
                  }}
                >
                  <MoreIcon />
                </button>
              </span>
              {timelineMenu && (
                <PopupMenu
                  anchor={timelineMenu}
                  label="Opções das faixas"
                  onClose={closeTimelineMenu}
                  items={[
                    {
                      label: 'Recolher todas',
                      disabled: tracks.length === 0,
                      onSelect: () => props.onTrackViewCommand('collapse-all'),
                    },
                    {
                      label: 'Expandir todas',
                      disabled: tracks.length === 0,
                      onSelect: () => props.onTrackViewCommand('expand-all'),
                    },
                    {
                      label: 'Restaurar alturas',
                      disabled: tracks.length === 0,
                      onSelect: () => props.onTrackViewCommand('reset-heights'),
                    },
                    {
                      label: `Remover faixas vazias (${emptyCount})`,
                      danger: true,
                      separatorBefore: true,
                      disabled: emptyCount === 0,
                      title: emptyCount === 0 ? 'Não há faixas vazias para remover.' : undefined,
                      testId: 'remove-empty-tracks',
                      onSelect: () => props.trackHandlers.onRemoveEmpty(),
                    },
                  ]}
                />
              )}
            </div>
            <TimelineRuler
              scale={scale}
              contentUs={contentUs}
              rulerRef={rulerRef}
              onSeekPointer={onSeekPointer}
              onHover={onRulerHover}
            />
          </div>
          {(['title', 'caption'] as const).map((kind) => {
            const items = project.captions.filter((c) => c.kind === kind);
            return items.length === 0 ? null : (
              <CaptionLane
                key={kind}
                kind={kind}
                captions={items}
                scale={scale}
                contentPx={contentPx}
                fps={project.fps}
                selectedId={props.selectedCaptionId}
                onSelect={props.onSelectCaption}
                onCommit={props.onCaptionTiming}
              />
            );
          })}
          {newGhost?.newTrack === 'video' && (
            <NewTrackGhostRow ghost={newGhost} scale={scale} contentPx={contentPx} kind="video" />
          )}
          {videoTracks.map(rowFor)}
          {audioTracks.map(rowFor)}
          {newGhost && newGhost.newTrack !== 'video' && (
            <NewTrackGhostRow
              ghost={newGhost}
              scale={scale}
              contentPx={contentPx}
              kind={newGhost.newTrack ?? 'audio'}
            />
          )}
          <div
            ref={newZoneRef}
            className={`new-track-zone ${tracks.length === 0 ? 'empty' : ''}`}
            data-testid="new-track-zone"
          >
            <div className="track-header new-zone-header" />
            <div className="new-zone-body">
              {tracks.length === 0 ? (
                <div className="timeline-empty" data-testid="timeline-empty">
                  <strong>Timeline vazia</strong>
                  <span>
                    Arraste uma mídia da biblioteca (ou um arquivo do Windows) para cá — a faixa é
                    criada automaticamente — ou adicione uma faixa:
                  </span>
                  <span className="empty-actions">
                    <button onClick={() => props.trackHandlers.onAdd('video')}>
                      + Faixa de vídeo
                    </button>
                    <button onClick={() => props.trackHandlers.onAdd('audio')}>
                      + Faixa de áudio
                    </button>
                  </span>
                </div>
              ) : (
                <span className="hint small">Solte aqui para criar uma nova faixa</span>
              )}
            </div>
          </div>
          <Playhead controller={controller} scale={scale} scrollRef={scrollRef} />
          {hover && (
            <RulerHover project={project} timeUs={hover.timeUs} scale={scale} thumbs={thumbs} />
          )}
        </div>
      </div>
    </section>
  );
}

const ZOOM_STEP = 1.2;
const NO_CLIPS: Clip[] = [];
const NO_TRANSITIONS: PlacedTransition[] = [];
const NO_JUNCTIONS: Junction[] = [];

/** Fantasma do destino a partir do plano de posicionamento (D-054). */
export function ghostFor(
  project: Project,
  placement: Placement,
  desiredTrackId: string | null,
  startUs: number,
  durationUs: number,
  label: string,
): DropGhost {
  if (placement.kind === 'invalid') {
    return {
      trackId: desiredTrackId,
      startUs,
      durationUs,
      valid: false,
      label,
      note: placement.reason,
    };
  }
  if (placement.kind === 'new') {
    return {
      trackId: null,
      newTrack: placement.trackKind,
      startUs,
      durationUs,
      valid: true,
      label,
      note: `nova faixa de ${placement.trackKind === 'video' ? 'vídeo' : 'áudio'}`,
    };
  }
  const name = project.tracks.find((t) => t.id === placement.trackId)?.name ?? '';
  return {
    trackId: placement.trackId,
    startUs,
    durationUs,
    valid: true,
    label,
    note: placement.redirected ? `ocupado: vai para "${name}"` : undefined,
  };
}

function NewTrackGhostRow({
  ghost,
  scale,
  contentPx,
  kind,
}: {
  ghost: DropGhost;
  scale: TimelineScale;
  contentPx: number;
  kind: TrackKind;
}) {
  return (
    <div className={`track-row ghost-row ${kind}`} data-testid="new-track-ghost">
      <div className="track-header">
        <span className={`track-kind ${kind}`}>{kind === 'video' ? 'V' : 'A'}</span>
        <span className="track-name">Nova faixa</span>
      </div>
      <div className={`track-lane ${kind} drop-ok`} style={{ width: `${contentPx}px` }}>
        <div
          className="drop-ghost valid"
          data-testid="drop-ghost"
          data-valid="true"
          data-new-track={kind}
          style={{
            left: `${timeToPx(ghost.startUs, scale)}px`,
            width: `${Math.max(2, timeToPx(ghost.durationUs, scale))}px`,
          }}
        >
          <span>{ghost.label}</span>
          <span>{ghost.note}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Prévia ao passar o mouse na régua (D-058): linha + timecode + miniatura da camada
 * visível naquele instante (cache de miniaturas; nunca move o playhead nem o monitor).
 */
function RulerHover({
  project,
  timeUs,
  scale,
  thumbs,
}: {
  project: Project;
  timeUs: number;
  scale: TimelineScale;
  thumbs: ThumbnailStore;
}) {
  const version = useSyncExternalStore(thumbs.subscribe, thumbs.getVersion);
  const target = resolvePreview(project, timeUs);
  // Origem quantizada a 0,25 s para reaproveitar extrações.
  const sourceUs = target.kind === 'clip' ? Math.floor(target.sourceUs / 250_000) * 250_000 : null;
  const entry =
    target.kind === 'clip' && sourceUs !== null
      ? thumbs.get(target.asset.id, target.asset.path, sourceUs)
      : undefined;
  useEffect(() => {
    if (target.kind === 'clip' && sourceUs !== null && entry === undefined) {
      thumbs.want(target.asset, [sourceUs]);
    }
  }, [target.kind, sourceUs, entry, thumbs, version, target]);
  const label =
    target.kind === 'clip'
      ? fileNameOf(target.asset.path)
      : target.kind === 'missing'
        ? 'mídia ausente'
        : target.kind === 'gap'
          ? 'lacuna (preto)'
          : 'fim da sequência';
  return (
    <div
      className="ruler-hover"
      style={{ left: `${HEADER_PX + timeToPx(timeUs, scale)}px` }}
      data-testid="ruler-hover"
    >
      <div className="ruler-hover-card">
        {target.kind === 'clip' && entry && typeof entry === 'object' ? (
          <img src={entry.url} alt="" draggable={false} />
        ) : (
          <span className={`ruler-hover-blank ${target.kind}`} />
        )}
        <span className="timecode-small">{formatTimecode(timeUs, project.fps)}</span>
        <span className="hint small">{label}</span>
      </div>
    </div>
  );
}
