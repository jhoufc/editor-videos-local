import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

export interface MenuItem {
  label: string;
  onSelect(): void;
  disabled?: boolean;
  danger?: boolean;
  /** Definido = item de marcação: fica com o menu aberto ao alternar. */
  checked?: boolean;
  /** Explica por que o item está indisponível. */
  title?: string;
  testId?: string;
  separatorBefore?: boolean;
}

export interface MenuAnchor {
  left: number;
  top: number;
  bottom: number;
}

interface PopupMenuProps {
  anchor: MenuAnchor;
  items: MenuItem[];
  label: string;
  onClose(): void;
}

const EDGE_PX = 8;

/**
 * Menu flutuante único (faixa, timeline, guias). Vai para o `body` para não ser cortado
 * pela rolagem da timeline nem coberto por cabeçalhos fixos, e abre para cima se faltar
 * espaço. Setas navegam, Esc fecha.
 */
export function PopupMenu({ anchor, items, label, onClose }: PopupMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: anchor.left, top: anchor.bottom + 2 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const fitsBelow = anchor.bottom + 2 + height + EDGE_PX <= window.innerHeight;
    setPosition({
      left: Math.max(EDGE_PX, Math.min(anchor.left, window.innerWidth - width - EDGE_PX)),
      top: fitsBelow ? anchor.bottom + 2 : Math.max(EDGE_PX, anchor.top - height - 2),
    });
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [anchor]);

  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [
      ...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    buttons[(index + delta + buttons.length) % buttons.length]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      className="popup-menu"
      role="menu"
      aria-label={label}
      style={position}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.label}
          role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={item.checked}
          className={[
            item.danger ? 'danger-item' : '',
            item.separatorBefore ? 'separated' : '',
          ].join(' ')}
          disabled={item.disabled}
          title={item.title}
          data-testid={item.testId}
          onClick={() => {
            if (item.checked === undefined) onClose();
            item.onSelect();
          }}
        >
          {item.checked !== undefined && (
            <span className="menu-check" aria-hidden="true">
              {item.checked ? '✓' : ''}
            </span>
          )}
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
