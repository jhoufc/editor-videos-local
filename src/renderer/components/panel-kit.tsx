import { useState, type ReactNode } from 'react';
import { ChevronIcon } from './Icons';

/**
 * Peças de diagramação do painel lateral: um cabeçalho que diz o que está selecionado,
 * seções recolhíveis com título, fatos em duas colunas, alternâncias e grupos
 * segmentados. Só apresentação: nenhum estado de edição mora aqui.
 */

export type PanelKind =
  'clip' | 'audio' | 'gap' | 'caption' | 'title' | 'transition' | 'transcript';

const KIND_LABEL: Record<PanelKind, string> = {
  clip: 'Clipe de vídeo',
  audio: 'Clipe de áudio',
  gap: 'Lacuna',
  caption: 'Legenda',
  title: 'Texto',
  transition: 'Transição',
  transcript: 'Transcrição',
};

export function PanelHeader({
  kind,
  title,
  children,
}: {
  kind: PanelKind;
  title: string;
  /** Linha de apoio (duração, faixa…). */
  children?: ReactNode;
}) {
  return (
    <header className={`panel-header is-${kind}`}>
      <span className="panel-kind">{KIND_LABEL[kind]}</span>
      <strong className="panel-title" title={title}>
        {title}
      </strong>
      {children && <span className="panel-sub">{children}</span>}
    </header>
  );
}

/** Seção com título clicável; recolher só esconde, nada é desfeito. */
export function Section({
  title,
  children,
  label,
  defaultOpen = true,
  testId,
  extra,
}: {
  title: string;
  children: ReactNode;
  /** Rótulo acessível (padrão: o título). */
  label?: string;
  defaultOpen?: boolean;
  testId?: string;
  /** Resumo curto mostrado à direita do título (ex.: "1x", "Ligado"). */
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      className={`props-section ${open ? 'open' : 'closed'}`}
      aria-label={label ?? title}
      data-testid={testId}
    >
      <button
        type="button"
        className="section-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronIcon open={open} />
        <span className="section-title">{title}</span>
        {extra !== undefined && <span className="section-extra">{extra}</span>}
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

export function Facts({ rows, testId }: { rows: [string, ReactNode][]; testId?: string }) {
  return (
    <dl className="props-facts" data-testid={testId}>
      {rows.map(([label, value]) => (
        <div className="fact" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Caixa de seleção com aparência de chave, rótulo à esquerda. */
export function Toggle({
  label,
  checked,
  disabled,
  testId,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  testId?: string;
  onChange(checked: boolean): void;
}) {
  return (
    <label className={`toggle ${disabled ? 'disabled' : ''}`}>
      <span className="toggle-label">{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  );
}

/** Linha rótulo + controle, para selects e cores. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="prop-row">
      <span className="prop-row-label">{label}</span>
      <span className="prop-row-control">{children}</span>
    </label>
  );
}

export function Note({
  children,
  tone = 'info',
  role,
  testId,
}: {
  children: ReactNode;
  tone?: 'info' | 'warning' | 'error';
  role?: 'alert' | 'note';
  testId?: string;
}) {
  return (
    <p className={`props-note ${tone}`} role={role} data-testid={testId}>
      {children}
    </p>
  );
}

export function EmptyState({
  title,
  children,
  testId,
}: {
  title: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="panel-empty" data-testid={testId}>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
