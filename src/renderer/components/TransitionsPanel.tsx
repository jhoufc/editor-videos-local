import type { Clip, Project } from '../../domain/project';
import { frameToUs, nearestFrame } from '../../domain/time';
import {
  isBetweenKind,
  transitionFreeze,
  transitionLabel,
  transitionLimits,
  TRANSITION_CATALOG,
  type Transition,
  type TransitionKind,
} from '../../domain/transitions';
import { TRANSITION_DRAG_TYPE } from '../timeline/TransitionMarks';
import { fileNameOf } from '../../shared/paths';
import { Facts, Note, PanelHeader, Row, Section } from './panel-kit';
import { NumberField } from './PropertiesPanel';

export interface TransitionsHandlers {
  /** Efeito clicado: troca o da transição selecionada ou aplica no clipe selecionado. */
  onPick(kind: TransitionKind): void;
  onKind(id: string, kind: TransitionKind): void;
  /** Aplica a duração; devolve mensagem de erro ou null. */
  onDuration(id: string, durationUs: number): string | null;
  onRemove(id: string): void;
  onDragStart(kind: TransitionKind): void;
  onDragEnd(): void;
}

const seconds = (us: number) => (us / 1_000_000).toFixed(2).replace('.', ',');

/** Miniatura desenhada localmente: A escuro → B claro, com o gesto do efeito. */
function Glyph({ kind }: { kind: TransitionKind }) {
  const a = 'var(--glyph-a, #5b6b8c)';
  const b = 'var(--glyph-b, #e3b04b)';
  const body = (() => {
    switch (kind) {
      case 'dissolve':
        return (
          <>
            <defs>
              <linearGradient id="g-dissolve">
                <stop offset="0" stopColor={a} />
                <stop offset="1" stopColor={b} />
              </linearGradient>
            </defs>
            <rect width="40" height="24" fill="url(#g-dissolve)" />
          </>
        );
      case 'dip-black':
      case 'dip-white': {
        const c = kind === 'dip-black' ? '#000' : '#fff';
        return (
          <>
            <defs>
              <linearGradient id={`g-${kind}`}>
                <stop offset="0" stopColor={a} />
                <stop offset="0.5" stopColor={c} />
                <stop offset="1" stopColor={b} />
              </linearGradient>
            </defs>
            <rect width="40" height="24" fill={`url(#g-${kind})`} />
          </>
        );
      }
      case 'wipe-left':
      case 'wipe-right': {
        const left = kind === 'wipe-left';
        return (
          <>
            <rect width="40" height="24" fill={left ? a : b} />
            <rect x="20" width="20" height="24" fill={left ? b : a} />
            <line x1="20" y1="0" x2="20" y2="24" stroke="#fff" strokeWidth="1.5" />
          </>
        );
      }
      case 'slide-left':
      case 'slide-right': {
        const left = kind === 'slide-left';
        return (
          <>
            <rect width="40" height="24" fill={left ? a : b} />
            <rect x="20" width="20" height="24" fill={left ? b : a} />
            <path
              d={left ? 'M27 12 L13 12 M17 8 L13 12 L17 16' : 'M13 12 L27 12 M23 8 L27 12 L23 16'}
              stroke="#fff"
              strokeWidth="1.8"
              fill="none"
            />
          </>
        );
      }
      case 'fade-in':
      case 'fade-out': {
        const inward = kind === 'fade-in';
        return (
          <>
            <defs>
              <linearGradient id={`g-${kind}`}>
                <stop offset="0" stopColor={inward ? '#000' : a} />
                <stop offset="1" stopColor={inward ? a : '#000'} />
              </linearGradient>
            </defs>
            <rect width="40" height="24" fill={`url(#g-${kind})`} />
          </>
        );
      }
    }
  })();
  return (
    <svg className="transition-glyph" viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
      {body}
    </svg>
  );
}

const BETWEEN = TRANSITION_CATALOG.filter((t) => isBetweenKind(t.kind));
const EDGES = TRANSITION_CATALOG.filter((t) => !isBetweenKind(t.kind));

/**
 * Catálogo de transições (aba Transições): arrastar até a junção dos clipes, clicar com um
 * clipe selecionado, ou usar o botão + que aparece entre dois clipes encostados.
 */
export function TransitionCatalog({
  transition,
  clip,
  handlers,
}: {
  transition: Transition | undefined;
  clip: Clip | undefined;
  handlers: TransitionsHandlers;
}) {
  const tile = (t: (typeof TRANSITION_CATALOG)[number]) => (
    <button
      key={t.kind}
      role="listitem"
      className={`transition-tile ${transition?.kind === t.kind ? 'current' : ''}`}
      draggable
      title={t.hint}
      data-testid={`transition-${t.kind}`}
      disabled={!transition && !clip}
      onClick={() => handlers.onPick(t.kind)}
      onDragStart={(e) => {
        e.dataTransfer.setData(TRANSITION_DRAG_TYPE, t.kind);
        e.dataTransfer.effectAllowed = 'copy';
        handlers.onDragStart(t.kind);
      }}
      onDragEnd={handlers.onDragEnd}
    >
      <Glyph kind={t.kind} />
      <span>{t.label}</span>
    </button>
  );
  return (
    <div className="props-body transitions-panel" data-testid="transitions-panel">
      <p className="panel-lead">
        Clique no <strong>+</strong> entre dois clipes na timeline, arraste um efeito até a junção
        ou selecione um clipe e clique no efeito. A duração do vídeo não muda.
      </p>
      <Section title="Entre clipes" extra={String(BETWEEN.length)}>
        <div className="transition-grid" role="list">
          {BETWEEN.map(tile)}
        </div>
      </Section>
      <Section title="Entrada e saída do clipe" extra={String(EDGES.length)}>
        <div className="transition-grid" role="list">
          {EDGES.map(tile)}
        </div>
      </Section>
      {!transition && !clip && <Note>Selecione um clipe de vídeo para aplicar pelo clique.</Note>}
    </div>
  );
}

/** Propriedades da transição selecionada (aba Propriedades). */
export function TransitionProperties({
  project,
  transition,
  locked,
  handlers,
}: {
  project: Project;
  transition: Transition;
  locked: boolean;
  handlers: TransitionsHandlers;
}) {
  const limits = transitionLimits(project, transition.id);
  const freeze = transitionFreeze(project, transition.id);
  const frames = nearestFrame(transition.durationUs, project.fps);
  const compatible = TRANSITION_CATALOG.filter((t) =>
    isBetweenKind(transition.kind) ? isBetweenKind(t.kind) : t.kind === transition.kind,
  );
  const nameOf = (id: string | null) => {
    const clip = project.clips.find((c) => c.id === id);
    const asset = clip && project.assets.find((a) => a.id === clip.assetId);
    return asset ? fileNameOf(asset.path) : '—';
  };

  return (
    <div className="props-body" data-testid="transition-props">
      <PanelHeader kind="transition" title={transitionLabel(transition.kind)}>
        {seconds(transition.durationUs)} s · {frames} quadros
      </PanelHeader>
      {locked && <Note tone="warning">Faixa bloqueada: desbloqueie para alterar.</Note>}
      <Section title="Efeito">
        {compatible.length > 1 && (
          <Row label="Tipo">
            <select
              value={transition.kind}
              disabled={locked}
              data-testid="transition-kind"
              onChange={(e) =>
                handlers.onKind(transition.id, e.currentTarget.value as TransitionKind)
              }
            >
              {compatible.map((t) => (
                <option key={t.kind} value={t.kind}>
                  {t.label}
                </option>
              ))}
            </select>
          </Row>
        )}
        <div className="field-grid two">
          <NumberField
            key={`${transition.id}|${transition.durationUs}`}
            label="Duração"
            value={Number((transition.durationUs / 1_000_000).toFixed(3))}
            suffix="s"
            step={frameToUs(1, project.fps) / 1_000_000}
            testId="transition-duration"
            onCommit={(value) => handlers.onDuration(transition.id, Math.round(value * 1_000_000))}
          />
        </div>
        <p className="props-note info" data-testid="transition-limits">
          {frames} quadros
          {limits && ` · de ${seconds(limits.minUs)} s a ${seconds(limits.maxUs)} s aqui`}
        </p>
        {(freeze.fromUs > 0 || freeze.toUs > 0) && (
          <Note tone="warning" role="note" testId="transition-freeze">
            Sem material extra na mídia:{' '}
            {[
              freeze.fromUs > 0 &&
                `o fim do clipe que sai fica parado por ${seconds(freeze.fromUs)} s`,
              freeze.toUs > 0 &&
                `o início do clipe que entra fica parado por ${seconds(freeze.toUs)} s`,
            ]
              .filter(Boolean)
              .join('; ')}
            .
          </Note>
        )}
      </Section>
      <Section title="Clipes" defaultOpen={false}>
        <Facts
          rows={[
            ...(transition.fromClipId
              ? [['Sai', nameOf(transition.fromClipId)] as [string, string]]
              : []),
            ...(transition.toClipId
              ? [['Entra', nameOf(transition.toClipId)] as [string, string]]
              : []),
          ]}
        />
      </Section>
      <div className="panel-footer">
        <button
          className="danger"
          onClick={() => handlers.onRemove(transition.id)}
          disabled={locked}
          data-testid="transition-remove"
          title="Delete"
        >
          Remover transição
        </button>
      </div>
    </div>
  );
}
