/**
 * Arraste da biblioteca para a timeline (D-031): eventos de ponteiro, não o DnD
 * nativo do HTML — permite Esc confiável, o mesmo sistema de coordenadas dos
 * clipes (TimelineApi.hitTest) e testes reais com mouse no Electron.
 * O projeto só muda ao soltar, numa única inserção validada pelo domínio.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { magnetStart, rangeIsFree } from '../../domain/edit';
import type { MediaAsset, Project } from '../../domain/project';
import { snapToFrame } from '../../domain/time';
import { pxDeltaToTime, type TimelineScale } from '../../domain/timeline-scale';
import { fileNameOf } from '../../shared/paths';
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
  reason: string | null;
}

interface Options {
  project: Project | null;
  scale: TimelineScale;
  playheadUs(): number;
  apiRef: RefObject<TimelineApi | null>;
  onDrop(asset: MediaAsset, trackId: string, startUs: number): void;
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

  const propose = (state: LibraryDrag): Pick<LibraryDrag, 'ghost' | 'reason'> => {
    const { project, scale, apiRef, playheadUs } = latest.current;
    const hit = apiRef.current?.hitTest(state.x, state.y);
    if (!project || !hit) return { ghost: null, reason: null };
    const track = project.tracks.find((t) => t.id === hit.trackId);
    if (!track) return { ghost: null, reason: null };
    const { asset } = state;
    const durationUs = asset.durationUs;
    const startUs =
      magnetStart(
        project,
        track.id,
        hit.timeUs,
        durationUs,
        pxDeltaToTime(SNAP_PX, scale),
        playheadUs(),
      ) ?? snapToFrame(hit.timeUs, project.fps);
    let reason: string | null = null;
    if (asset.status !== 'ready') reason = 'A mídia está ausente ou inválida.';
    else if (asset.kind !== track.kind) {
      reason =
        asset.kind === 'video'
          ? `Vídeos só podem ir para faixas de vídeo (não "${track.name}").`
          : `Áudios só podem ir para faixas de áudio (não "${track.name}").`;
    } else if (!rangeIsFree(project, track.id, startUs, durationUs)) {
      reason = `Colide com um clipe em "${track.name}".`;
    }
    return {
      ghost: {
        trackId: track.id,
        startUs,
        durationUs,
        valid: reason === null,
        label: fileNameOf(asset.path),
      },
      reason,
    };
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
      const { ghost, reason } = propose(final);
      if (ghost && ghost.valid) latest.current.onDrop(state.asset, ghost.trackId, ghost.startUs);
      else if (reason) latest.current.onRejected(reason);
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
          overTimeline: drag.ghost !== null,
        }
      : null,
  };
}
