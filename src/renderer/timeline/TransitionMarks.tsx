import { memo, useCallback, useState, type PointerEvent } from 'react';
import { formatUs } from '../../domain/time';
import { pxDeltaToTime, timeToPx, type TimelineScale } from '../../domain/timeline-scale';
import { PopupMenu, type MenuAnchor } from '../components/PopupMenu';
import {
  isBetweenKind,
  TRANSITION_CATALOG,
  transitionLabel,
  type BetweenKind,
  type Junction,
  type PlacedTransition,
  type TransitionLimits,
} from '../../domain/transitions';

/** Tipo de dado do arraste HTML de um efeito do painel até a timeline. */
export const TRANSITION_DRAG_TYPE = 'application/x-claro-transition';

export interface TransitionMarkHandlers {
  onSelect(id: string): void;
  /** Nova duração ao soltar a borda (a duração da sequência não muda). */
  onResize(id: string, durationUs: number): void;
  limits(id: string): TransitionLimits | null;
  /** Escolhido no botão + de uma junção livre. */
  onAdd(junction: Junction, kind: BetweenKind): void;
}

const BETWEEN = TRANSITION_CATALOG.filter((t) => isBetweenKind(t.kind));

interface TransitionMarksProps {
  placed: readonly PlacedTransition[];
  junctions: readonly Junction[];
  scale: TimelineScale;
  selectedId: string | null;
  locked: boolean;
  /** Um efeito está sendo arrastado do painel: mostra as junções disponíveis. */
  showJunctions: boolean;
  handlers: TransitionMarkHandlers;
}

/**
 * Marcas das transições de uma faixa (CARTA 008, T9): largura real da janela, seleção por
 * clique e duração pelas bordas. Entre clipes a janela é centrada no corte (as duas bordas
 * mexem juntas); Surgir só tem a borda final, Sumir só a inicial.
 */
export const TransitionMarks = memo(function TransitionMarks({
  placed,
  junctions,
  scale,
  selectedId,
  locked,
  showJunctions,
  handlers,
}: TransitionMarksProps) {
  const [draft, setDraft] = useState<{ id: string; durationUs: number } | null>(null);
  const [menu, setMenu] = useState<{ junction: Junction; anchor: MenuAnchor } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const beginResize = (
    e: PointerEvent<HTMLDivElement>,
    item: PlacedTransition,
    edge: 'left' | 'right',
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const { id } = item.transition;
    handlers.onSelect(id);
    const limits = handlers.limits(id);
    if (!limits) return;
    const originX = e.clientX;
    const start = item.window.endUs - item.window.startUs;
    const factor = (edge === 'right' ? 1 : -1) * (isBetweenKind(item.transition.kind) ? 2 : 1);
    let current = start;
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', stop);
      setDraft(null);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      const wanted = start + factor * pxDeltaToTime(ev.clientX - originX, scale);
      current = Math.min(limits.maxUs, Math.max(limits.minUs, wanted));
      setDraft({ id, durationUs: current });
    };
    const onUp = () => {
      stop();
      if (current !== start) handlers.onResize(id, current);
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', stop);
  };

  const used = new Set(placed.map((p) => `${p.transition.fromClipId}>${p.transition.toClipId}`));

  const free = junctions.filter((j) => !used.has(`${j.fromClipId}>${j.toClipId}`));

  return (
    <>
      {showJunctions &&
        free.map((j) => (
          <div
            key={`${j.fromClipId}>${j.toClipId}`}
            className="transition-junction"
            data-testid="transition-junction"
            style={{ left: `${timeToPx(j.atUs, scale)}px` }}
            aria-hidden="true"
          />
        ))}
      {!locked &&
        !showJunctions &&
        free.map((j) => {
          const open = menu?.junction.fromClipId === j.fromClipId;
          return (
            <button
              key={`add>${j.fromClipId}>${j.toClipId}`}
              className={`junction-add ${open ? 'open' : ''}`}
              style={{ left: `${timeToPx(j.atUs, scale)}px` }}
              aria-label="Adicionar transição entre estes clipes"
              aria-haspopup="menu"
              aria-expanded={open}
              title="Adicionar transição"
              data-testid="junction-add"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(
                  open
                    ? null
                    : { junction: j, anchor: { left: r.left, top: r.top, bottom: r.bottom } },
                );
              }}
            >
              +
            </button>
          );
        })}
      {menu && (
        <PopupMenu
          anchor={menu.anchor}
          label="Transições"
          onClose={closeMenu}
          items={BETWEEN.map((t) => ({
            label: t.label,
            title: t.hint,
            testId: `junction-add-${t.kind}`,
            onSelect: () => {
              setMenu(null);
              handlers.onAdd(menu.junction, t.kind as BetweenKind);
            },
          }))}
        />
      )}
      {placed.map((item) => {
        const { transition, window } = item;
        const kind = transition.kind;
        const full = window.endUs - window.startUs;
        const durationUs = draft?.id === transition.id ? draft.durationUs : full;
        // Bordas fixas: o corte (entre clipes), o início (Surgir) ou o fim (Sumir).
        const startUs =
          kind === 'fade-in'
            ? window.startUs
            : kind === 'fade-out'
              ? window.endUs - durationUs
              : (window.startUs + window.endUs) / 2 - durationUs / 2;
        const selected = transition.id === selectedId;
        const label = transitionLabel(kind);
        return (
          <div
            key={transition.id}
            className={`transition-mark ${kind} ${selected ? 'selected' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={`Transição ${label}, ${formatUs(durationUs)}`}
            title={`${label} — ${formatUs(durationUs)}${locked ? ' (faixa bloqueada)' : ''}`}
            data-testid="transition-mark"
            data-transition-id={transition.id}
            data-kind={kind}
            style={{
              left: `${timeToPx(startUs, scale)}px`,
              width: `${Math.max(6, timeToPx(durationUs, scale))}px`,
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              handlers.onSelect(transition.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handlers.onSelect(transition.id);
              }
            }}
          >
            <span className="transition-mark-label">{label}</span>
            {!locked && kind !== 'fade-in' && (
              <div
                className="transition-handle left"
                data-testid="transition-handle-left"
                onPointerDown={(e) => beginResize(e, item, 'left')}
              />
            )}
            {!locked && kind !== 'fade-out' && (
              <div
                className="transition-handle right"
                data-testid="transition-handle-right"
                onPointerDown={(e) => beginResize(e, item, 'right')}
              />
            )}
          </div>
        );
      })}
    </>
  );
});
