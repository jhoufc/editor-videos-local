/**
 * Arraste da biblioteca para a timeline (D-031): eventos de ponteiro, não o DnD
 * nativo do HTML — permite Esc confiável, o mesmo sistema de coordenadas dos
 * clipes (TimelineApi.hitTest) e testes reais com mouse no Electron.
 * O projeto só muda ao soltar, numa única inserção validada pelo domínio. O destino
 * segue a inserção inteligente (D-054): espaço ocupado → faixa livre ou nova faixa.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { magnetStart } from '../../domain/edit';
import { planPlacement, type Placement } from '../../domain/placement';
import type { MediaAsset, Project } from '../../domain/project';
import { snapToFrame } from '../../domain/time';
import { pxDeltaToTime, type TimelineScale } from '../../domain/timeline-scale';
import { fileNameOf } from '../../shared/paths';
import { ghostFor } from '../timeline/Timeline';
import { DRAG_THRESHOLD_PX, SNAP_PX, type DropGhost, type TimelineApi } from '../timeline/types';

interface LibraryDrag {
  asset: MediaAsset;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  started: boolean;
  ghost: DropGhost | null;
  placement: Placement | null;
  reason: string | null;
}

interface Options {
  project: Project | null;
  scale: TimelineScale;
  playheadUs(): number;
  apiRef: RefObject<TimelineApi | null>;
  onDrop(asset: MediaAsset, placement: Placement, startUs: number): void;
  onRejected(reason: string): void;
  onCancelled(): void;
}

export function useLibraryDrag(options: Options) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const dragRef = useRef<LibraryDrag | null>(null);
  const [drag, setDragState] = useState<LibraryDrag | null>(null);
  const setDrag = (next: LibraryDrag | null) => {
    dragRef.current = next;
    setDragState(next);
  };
  const cleanup = useRef<() => void>(() => undefined);

  const propose = (state: LibraryDrag): Pick<LibraryDrag, 'ghost' | 'reason' | 'placement'> => {
    const { project, scale, apiRef, playheadUs } = latest.current;
    const hit = apiRef.current?.hitTest(state.x, state.y);
    if (!project || !hit) return { ghost: null, reason: null, placement: null };
    const { asset } = state;
    const durationUs = asset.durationUs;
    const magnet =
      hit.trackId !== null
        ? magnetStart(
            project,
            hit.trackId,
            hit.timeUs,
            durationUs,
            pxDeltaToTime(SNAP_PX, scale),
            playheadUs(),
          )
        : null;
    const startUs = magnet ?? snapToFrame(hit.timeUs, project.fps);
    const placement: Placement =
      asset.status !== 'ready'
        ? { kind: 'invalid', reason: 'A mídia está ausente ou inválida.' }
        : planPlacement(project, {
            mediaKind: asset.kind,
            startUs,
            durationUs,
            desiredTrackId: hit.trackId,
          });
    const ghost = ghostFor(
      project,
      placement,
      hit.trackId,
      startUs,
      durationUs,
      fileNameOf(asset.path),
    );
    return { ghost, placement, reason: placement.kind === 'invalid' ? placement.reason : null };
  };

  const begin = useCallback((e: PointerEvent<HTMLElement>, asset: MediaAsset) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    cleanup.current();
    const initial: LibraryDrag = {
      asset,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      started: false,
      ghost: null,
      placement: null,
      reason: null,
    };
    dragRef.current = initial;

    const onMove = (ev: globalThis.PointerEvent) => {
      const state = dragRef.current;
      if (!state || ev.pointerId !== state.pointerId) return;
      const started =
        state.started ||
        Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY) >= DRAG_THRESHOLD_PX;
      if (!started) return;
      const moved = { ...state, x: ev.clientX, y: ev.clientY, started };
      setDrag({ ...moved, ...propose(moved) });
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onCancel);
      cleanup.current = () => undefined;
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      const state = dragRef.current;
      if (!state || ev.pointerId !== state.pointerId) return;
      finish();
      setDrag(null); // limpa antes de agir: soltar repetido não insere duas vezes
      if (!state.started) return;
      const final = { ...state, x: ev.clientX, y: ev.clientY };
      const { ghost, reason, placement } = propose(final);
      if (ghost && placement && placement.kind !== 'invalid') {
        latest.current.onDrop(state.asset, placement, ghost.startUs);
      } else if (reason) latest.current.onRejected(reason);
    };
    const onCancel = () => {
      const had = dragRef.current?.started;
      finish();
      setDrag(null);
      if (had) latest.current.onCancelled();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && dragRef.current) {
        ev.preventDefault();
        ev.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onCancel);
    cleanup.current = finish;
  }, []);

  useEffect(() => () => cleanup.current(), []);

  return {
    begin,
    ghost: drag?.started ? drag.ghost : null,
    floating: drag?.started
      ? {
          x: drag.x,
          y: drag.y,
          label: fileNameOf(drag.asset.path),
          reason: drag.reason,
          note: drag.ghost?.valid ? (drag.ghost.note ?? null) : null,
          overTimeline: drag.ghost !== null,
        }
      : null,
  };
}
