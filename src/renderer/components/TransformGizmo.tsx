import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { Clip } from '../../domain/project';
import {
  CENTER_SNAP_SCREEN_PX,
  clampTransform,
  scaleFromDrag,
  scalePercent,
  screenDeltaToCanvas,
  snapToCenter,
  transformedBox,
  type CanvasSize,
  type ClipTransform,
} from '../../domain/transform';
import type { PlaybackController } from '../playback/playback-controller';

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
const DRAG_THRESHOLD_PX = 3;

interface TransformGizmoProps {
  clip: Clip;
  /** Proporção da imagem exibida (largura / altura, já com pixels quadrados). */
  aspect: number;
  canvas: CanvasSize;
  canvasRef: RefObject<HTMLDivElement | null>;
  controller: PlaybackController;
  onActive(clipId: string | null): void;
  onCommit(clipId: string, transform: ClipTransform): void;
}

const percent = (value: number, total: number) => (value / total) * 100;
/**
 * Alça na quina real da imagem, inclusive fora do formato; só fica presa à borda VISÍVEL do
 * monitor (`.screen`, contêiner de consulta), para continuar alcançável quando a imagem
 * passa da tela. O canvas é centralizado: a tela vai de 50% − 50cq até 50% + 50cq.
 */
const HANDLE_INSET_PX = 7;
const clampToScreen = (percent: number, axis: 'x' | 'y') => {
  const unit = axis === 'x' ? 'cqw' : 'cqh';
  return (
    `clamp(calc(50% - 50${unit} + ${HANDLE_INSET_PX}px), ${percent}%, ` +
    `calc(50% + 50${unit} - ${HANDLE_INSET_PX}px))`
  );
};

/**
 * Caixa de transformação do clipe visível (T10). É só uma interface sobre o domínio:
 * o arraste atualiza um rascunho no controlador (sem histórico nem render do projeto)
 * e soltar confirma UMA edição. Posições em % do canvas: acompanha o redimensionamento
 * do monitor sem medições. As alças ficam presas às bordas do canvas, para continuarem
 * acessíveis quando a imagem é maior que ele; a escala usa a distância até o centro da
 * imagem, então funciona igual com a alça presa. Ao mover, o centro da imagem encaixa nos
 * centros do canvas e as guias aparecem só durante o arraste; Alt desliga o encaixe (D-081).
 */
export function TransformGizmo({
  clip,
  aspect,
  canvas,
  canvasRef,
  controller,
  onActive,
  onCommit,
}: TransformGizmoProps) {
  const [draft, setDraft] = useState<ClipTransform | null>(null);
  const [centered, setCentered] = useState({ x: false, y: false });
  const cancelRef = useRef<() => void>(() => undefined);
  const latest = useRef({ onActive, onCommit });
  useEffect(() => {
    latest.current = { onActive, onCommit };
  });
  useEffect(() => () => cancelRef.current(), []);

  const shown = draft ?? clip.transform;
  const box = transformedBox(aspect, shown, canvas);
  const left = percent(box.x, canvas.width);
  const top = percent(box.y, canvas.height);
  const width = percent(box.width, canvas.width);
  const height = percent(box.height, canvas.height);

  const begin = (e: PointerEvent<HTMLElement>, corner: Corner | null) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (e.button !== 0 || !rect) return;
    e.preventDefault();
    e.stopPropagation();
    const start = clip.transform;
    const clipId = clip.id;
    const originX = e.clientX;
    const originY = e.clientY;
    // Centro da imagem na tela: referência da escala.
    const centerX = rect.left + (rect.width * (canvas.width / 2 + start.x)) / canvas.width;
    const centerY = rect.top + (rect.height * (canvas.height / 2 + start.y)) / canvas.height;
    const startDistance = Math.hypot(originX - centerX, originY - centerY);
    let current: ClipTransform | null = null;
    const toleranceX = screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, rect.width, canvas.width);
    const toleranceY = screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, rect.height, canvas.height);

    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKey, true);
      cancelRef.current = () => undefined;
    };
    const cancel = () => {
      stop();
      setDraft(null);
      setCentered({ x: false, y: false });
      controller.previewTransform(clipId, null);
      latest.current.onActive(null);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - originX;
      const dy = ev.clientY - originY;
      if (!current && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (!current) latest.current.onActive(clipId);
      if (corner) {
        current = {
          ...start,
          scale: scaleFromDrag(
            start.scale,
            startDistance,
            Math.hypot(ev.clientX - centerX, ev.clientY - centerY),
          ),
        };
      } else {
        const snap = snapToCenter(
          start.x + screenDeltaToCanvas(dx, rect.width, canvas.width),
          start.y + screenDeltaToCanvas(dy, rect.height, canvas.height),
          ev.altKey ? 0 : toleranceX,
          ev.altKey ? 0 : toleranceY,
        );
        current = clampTransform({ ...start, x: snap.x, y: snap.y });
        setCentered({ x: snap.centeredX, y: snap.centeredY });
      }
      setDraft(current);
      controller.previewTransform(clipId, current);
    };
    const onUp = () => {
      stop();
      setDraft(null);
      setCentered({ x: false, y: false });
      latest.current.onActive(null);
      if (current) latest.current.onCommit(clipId, current);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKey, true);
    cancelRef.current = cancel;
  };

  const handlePosition = (corner: Corner) => ({
    left: clampToScreen(corner.endsWith('e') ? left + width : left, 'x'),
    top: clampToScreen(corner.startsWith('s') ? top + height : top, 'y'),
  });

  return (
    <div className={`gizmo ${draft ? 'active' : ''}`} data-testid="gizmo">
      <div
        className="gizmo-box"
        data-testid="gizmo-box"
        title="Arraste para posicionar; use os cantos para redimensionar"
        style={{
          left: `${left}%`,
          top: `${top}%`,
          width: `${width}%`,
          height: `${height}%`,
        }}
        onPointerDown={(e) => begin(e, null)}
      />
      {CORNERS.map((corner) => (
        <div
          key={corner}
          className={`gizmo-handle ${corner}`}
          data-testid={`gizmo-handle-${corner}`}
          style={handlePosition(corner)}
          onPointerDown={(e) => begin(e, corner)}
        />
      ))}
      {draft && centered.x && (
        <div className="smart-guide vertical" data-testid="smart-guide-vertical" />
      )}
      {draft && centered.y && (
        <div className="smart-guide horizontal" data-testid="smart-guide-horizontal" />
      )}
      {draft && (
        <span className="gizmo-label" data-testid="gizmo-label">
          Escala {scalePercent(draft.scale)}% · X {draft.x} · Y {draft.y}
        </span>
      )}
    </div>
  );
}
