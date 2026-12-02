import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { Project } from '../../domain/project';
import { activeCaptions } from '../../domain/speech-ops';
import {
  captionFont,
  captionGeometry,
  captionLines,
  MAX_CAPTION_FONT,
  MIN_CAPTION_FONT,
  resolveCaptionStyle,
  SHADOW_COLOR,
  SHADOW_OPACITY,
  shadowOffset,
  type Caption,
  type CaptionStyle,
} from '../../domain/speech';

/**
 * Caixa de uma linha como o drawtext a desenha: largura de avanço do texto e altura da tinta
 * das letras, mais a margem. Medida pelo Canvas 2D, que usa a mesma fonte do sistema.
 */
let measureContext: CanvasRenderingContext2D | null = null;
function lineBox(
  line: string,
  style: CaptionStyle,
  family: string,
  weight: number,
  anchorX: number,
  baseline: number,
) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if (!measureContext) return null;
  measureContext.font = `${weight} ${style.fontSize}px "${family}"`;
  const m = measureContext.measureText(line);
  const left =
    style.align === 'left'
      ? anchorX
      : style.align === 'right'
        ? anchorX - m.width
        : anchorX - m.width / 2;
  const pad = style.boxPadding;
  return {
    x: left - pad,
    y: baseline - m.actualBoundingBoxAscent - pad,
    width: m.width + pad * 2,
    height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + pad * 2,
  };
}
import { CENTER_SNAP_SCREEN_PX, screenDeltaToCanvas, snapToCenter } from '../../domain/transform';

const DRAG_THRESHOLD_PX = 3;
const ANCHOR = { left: 'start', center: 'middle', right: 'end' } as const;
const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CaptionOverlayProps {
  project: Project;
  timeUs: number;
  selectedId: string | null;
  /** Falso na tela cheia: só exibe, sem capturar o ponteiro. */
  editable: boolean;
  canvasRef: RefObject<HTMLDivElement | null>;
  onSelect(id: string): void;
  onStyle(id: string, change: Partial<CaptionStyle>): void;
  onText(id: string, text: string): void;
}

/**
 * Legendas sobre o monitor (T16, T20). Coordenadas em pixels lógicos, com a mesma geometria
 * da exportação. Fica acima da caixa do clipe: clicar numa legenda seleciona a legenda, e
 * isso limpa a seleção do clipe, então os dois modos nunca disputam o ponteiro.
 */
export function CaptionOverlay({
  project,
  timeUs,
  selectedId,
  editable,
  canvasRef,
  onSelect,
  onStyle,
  onText,
}: CaptionOverlayProps) {
  const canvas = { width: project.width, height: project.height };
  const [draft, setDraft] = useState<{ id: string; change: Partial<CaptionStyle> } | null>(null);
  const [centered, setCentered] = useState({ x: false, y: false });
  const [editing, setEditing] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const stopRef = useRef<() => void>(() => undefined);
  useEffect(() => () => stopRef.current(), []);

  const active = activeCaptions(project, timeUs);
  const styleOf = (caption: Caption) => ({
    ...resolveCaptionStyle(caption, project.captionStyle),
    ...(draft?.id === caption.id ? draft.change : {}),
  });

  const begin = (e: ReactPointerEvent<SVGElement>, caption: Caption, corner: boolean) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (e.button !== 0 || !rect) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(caption.id);
    const start = resolveCaptionStyle(caption, project.captionStyle);
    const originX = e.clientX;
    const originY = e.clientY;
    const anchorX = rect.left + rect.width * start.x;
    const anchorY = rect.top + rect.height * start.y;
    const startDistance = Math.max(1, Math.hypot(originX - anchorX, originY - anchorY));
    const toleranceX = screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, rect.width, canvas.width);
    const toleranceY = screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, rect.height, canvas.height);
    let change: Partial<CaptionStyle> | null = null;

    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKey, true);
      stopRef.current = () => undefined;
      setDraft(null);
      setCentered({ x: false, y: false });
    };
    const cancel = () => stop();
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - originX;
      const dy = ev.clientY - originY;
      if (!change && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (corner) {
        const ratio = Math.hypot(ev.clientX - anchorX, ev.clientY - anchorY) / startDistance;
        change = {
          fontSize: Math.round(
            Math.min(MAX_CAPTION_FONT, Math.max(MIN_CAPTION_FONT, start.fontSize * ratio)),
          ),
        };
      } else {
        const snap = snapToCenter(
          (start.x - 0.5) * canvas.width + screenDeltaToCanvas(dx, rect.width, canvas.width),
          (start.y - 0.5) * canvas.height + screenDeltaToCanvas(dy, rect.height, canvas.height),
          ev.altKey ? 0 : toleranceX,
          ev.altKey ? 0 : toleranceY,
        );
        const fraction = (value: number) =>
          Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;
        change = {
          x: fraction(snap.x / canvas.width + 0.5),
          y: fraction(snap.y / canvas.height + 0.5),
        };
        setCentered({ x: snap.centeredX, y: snap.centeredY });
      }
      setDraft({ id: caption.id, change });
    };
    const onUp = () => {
      stop();
      if (change) onStyle(caption.id, change);
    };
    const onKey = (ev: KeyboardEvent | globalThis.KeyboardEvent) => {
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

  const editingCaption = active.find((c) => c.id === editing);
  const editingBox = editing ? boxes[editing] : undefined;

  return (
    <div className="caption-layer" data-testid="caption-layer">
      <svg
        viewBox={`0 0 ${canvas.width} ${canvas.height}`}
        preserveAspectRatio="none"
        aria-hidden={!editable}
      >
        {active.map((caption) => (
          <CaptionBlock
            key={caption.id}
            caption={caption}
            style={styleOf(caption)}
            canvas={canvas}
            hidden={caption.id === editing}
            selected={editable && caption.id === selectedId}
            interactive={editable}
            onMeasure={(box) =>
              setBoxes((all) => {
                const old = all[caption.id];
                return old &&
                  old.x === box.x &&
                  old.y === box.y &&
                  old.width === box.width &&
                  old.height === box.height
                  ? all
                  : { ...all, [caption.id]: box };
              })
            }
            onDown={(e, corner) => begin(e, caption, corner)}
            onEdit={() => setEditing(caption.id)}
          />
        ))}
      </svg>
      {centered.x && <div className="smart-guide vertical" data-testid="smart-guide-vertical" />}
      {centered.y && (
        <div className="smart-guide horizontal" data-testid="smart-guide-horizontal" />
      )}
      {editable && editingCaption && editingBox && (
        <CaptionTextEditor
          caption={editingCaption}
          box={editingBox}
          canvas={canvas}
          onDone={(text) => {
            setEditing(null);
            if (text !== null) onText(editingCaption.id, text);
          }}
        />
      )}
    </div>
  );
}

function CaptionBlock({
  caption,
  style,
  canvas,
  hidden,
  selected,
  interactive,
  onMeasure,
  onDown,
  onEdit,
}: {
  caption: Caption;
  style: CaptionStyle;
  canvas: { width: number; height: number };
  hidden: boolean;
  selected: boolean;
  interactive: boolean;
  onMeasure(box: Box): void;
  onDown(e: ReactPointerEvent<SVGElement>, corner: boolean): void;
  onEdit(): void;
}) {
  const textRef = useRef<SVGGElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const lines = captionLines(caption.text);
  const { anchorX, baselines } = captionGeometry(style, lines.length, canvas);
  const font = captionFont(style.fontId);
  const firstBaseline = baselines[0];

  useLayoutEffect(() => {
    const measured = textRef.current?.getBBox();
    if (!measured) return;
    const pad = style.outlineWidth + 4;
    const next = {
      x: measured.x - pad,
      y: measured.y - pad,
      width: measured.width + pad * 2,
      height: measured.height + pad * 2,
    };
    setBox(next);
    onMeasure(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    caption.text,
    font.css,
    font.weight,
    style.fontSize,
    style.outlineWidth,
    style.align,
    style.box,
    style.boxPadding,
    anchorX,
    firstBaseline,
  ]);
  const maskId = `vazado-${caption.id}`;
  const off = shadowOffset(style.fontSize);
  const textAt = (line: string, i: number, extra: Record<string, unknown>) => (
    <text
      key={`${i}-${String(extra.key ?? '')}`}
      x={anchorX + ((extra.dx as number) ?? 0)}
      y={baselines[i]! + ((extra.dy as number) ?? 0)}
      textAnchor={ANCHOR[style.align]}
      fontFamily={font.css}
      fontWeight={font.weight}
      fontSize={style.fontSize}
      xmlSpace="preserve"
      {...(extra.props as object)}
    >
      {line}
    </text>
  );

  const handle = Math.max(10, Math.min(canvas.width, canvas.height) * 0.016);
  return (
    <g data-testid="caption" data-caption-id={caption.id} opacity={hidden ? 0 : 1}>
      <g ref={textRef}>
        {style.box &&
          lines.map((line, i) => {
            const b = line.trim()
              ? lineBox(line, style, font.css, font.weight, anchorX, baselines[i]!)
              : null;
            return b ? (
              <rect
                key={`box-${i}`}
                {...b}
                fill={style.boxColor}
                fillOpacity={style.boxOpacity / 100}
                data-testid="text-box"
              />
            ) : null;
          })}
        {style.shadow &&
          style.fill &&
          lines.map((line, i) =>
            textAt(line, i, {
              key: 'sombra',
              dx: off,
              dy: off,
              props: { fill: SHADOW_COLOR, fillOpacity: SHADOW_OPACITY },
            }),
          )}
        {style.fill ? (
          lines.map((line, i) =>
            textAt(line, i, {
              key: 'texto',
              props: {
                fill: style.color,
                stroke: style.outlineColor,
                strokeWidth: style.outlineWidth * 2,
                strokeLinejoin: 'round',
                paintOrder: 'stroke',
              },
            }),
          )
        ) : (
          <>
            {/* Anel de fora do contorno, como o recorte da exportação: o miolo fica vazio. */}
            <mask
              id={maskId}
              maskUnits="userSpaceOnUse"
              x={0}
              y={0}
              width={canvas.width}
              height={canvas.height}
            >
              <rect width={canvas.width} height={canvas.height} fill="white" />
              {lines.map((line, i) => textAt(line, i, { key: 'miolo', props: { fill: 'black' } }))}
            </mask>
            <g mask={`url(#${maskId})`} data-testid="text-hollow">
              {lines.map((line, i) =>
                textAt(line, i, {
                  key: 'anel',
                  props: {
                    fill: 'none',
                    stroke: style.outlineColor,
                    strokeWidth: style.outlineWidth * 2,
                    strokeLinejoin: 'round',
                  },
                }),
              )}
            </g>
          </>
        )}
      </g>
      {interactive && box && (
        <rect
          {...box}
          className={`caption-hit ${selected ? 'selected' : ''}`}
          vectorEffect="non-scaling-stroke"
          data-testid="caption-hit"
          onPointerDown={(e) => onDown(e, false)}
          onDoubleClick={onEdit}
        />
      )}
      {selected &&
        box &&
        CORNERS.map((corner) => (
          <rect
            key={corner}
            className="caption-handle"
            data-testid={`caption-handle-${corner}`}
            x={(corner.endsWith('e') ? box.x + box.width : box.x) - handle / 2}
            y={(corner.startsWith('s') ? box.y + box.height : box.y) - handle / 2}
            width={handle}
            height={handle}
            onPointerDown={(e) => onDown(e, true)}
          />
        ))}
    </g>
  );
}

function CaptionTextEditor({
  caption,
  box,
  canvas,
  onDone,
}: {
  caption: Caption;
  box: Box;
  canvas: { width: number; height: number };
  onDone(text: string | null): void;
}) {
  const [text, setText] = useState(caption.text);
  const finished = useRef(false);
  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(value);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      finish(null);
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      finish(text);
    }
  };
  return (
    <textarea
      className="caption-editor"
      autoFocus
      value={text}
      aria-label="Texto da legenda"
      title="Ctrl+Enter confirma, Esc cancela"
      data-testid="caption-editor"
      style={{
        left: `${(box.x / canvas.width) * 100}%`,
        top: `${(box.y / canvas.height) * 100}%`,
        width: `${Math.max(30, (box.width / canvas.width) * 100)}%`,
        height: `${Math.max(12, (box.height / canvas.height) * 100)}%`,
      }}
      onChange={(e) => setText(e.currentTarget.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(text)}
    />
  );
}
