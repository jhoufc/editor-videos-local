import { useState, type KeyboardEvent } from 'react';
import type { GlobalGapImpact, TimelineGap } from '../../domain/gaps';
import {
  clipTimelineDurationUs,
  SPEED_PRESETS,
  type Clip,
  type MediaAsset,
  type Project,
} from '../../domain/project';
import { matteIsStale } from '../../domain/matte';
import { formatTimecode, formatUs } from '../../domain/time';
import {
  isDefaultTransform,
  MAX_SCALE,
  MIN_SCALE,
  scalePercent,
  type ClipTransform,
} from '../../domain/transform';
import { fileNameOf } from '../../shared/paths';
import { EmptyState, Facts, Note, PanelHeader, Section, Toggle } from './panel-kit';

interface NumberFieldProps {
  label: string;
  value: number;
  suffix?: string;
  step: number;
  testId: string;
  /** Confirma o valor; devolve mensagem de erro ou null. */
  onCommit(value: number): string | null;
}

const display = (n: number) => String(n).replace('.', ',');

/**
 * Campo numérico com confirmação explícita (Enter ou sair do campo) e validação pelo
 * domínio; aceita vírgula. Setas ↑/↓ somam o passo (Shift: 10×). Esc descarta.
 */
export function NumberField({ label, value, suffix, step, testId, onCommit }: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const commit = (raw: string) => {
    const parsed = Number(raw.trim().replace(',', '.'));
    if (raw.trim() === '' || !Number.isFinite(parsed)) {
      setProblem('Digite um número.');
      return;
    }
    const message = onCommit(parsed);
    setProblem(message);
    if (!message) setText(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(e.currentTarget.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setText(null);
      setProblem(null);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const delta = (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1);
      commit(String(value + delta));
    }
  };

  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          type="text"
          inputMode="decimal"
          value={text ?? display(value)}
          aria-invalid={problem !== null}
          data-testid={testId}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setProblem(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            if (text !== null) commit(e.currentTarget.value);
          }}
        />
        {suffix && <span className="field-suffix">{suffix}</span>}
      </span>
      {problem && (
        <span className="field-error" role="alert">
          {problem}
        </span>
      )}
    </label>
  );
}

export interface PropertiesHandlers {
  onSpeed(speed: number): void;
  /** Aplica a mudança; devolve mensagem de erro ou null. */
  onTransform(change: Partial<ClipTransform>): string | null;
  /** Rascunho no monitor durante o controle deslizante (null = encerrar). */
  onTransformPreview(transform: ClipTransform | null): void;
  onCenter(): void;
  onResetTransform(): void;
  onCloseGap(scope: 'track' | 'all'): void;
  onOpenMatte(): void;
  onToggleMatte(enabled: boolean): void;
}

function TransformSection({ clip, handlers }: { clip: Clip; handlers: PropertiesHandlers }) {
  const { transform } = clip;
  const [slider, setSlider] = useState<number | null>(null);
  const shownPercent = slider ?? scalePercent(transform.scale);
  const finishSlider = () => {
    if (slider === null) return;
    setSlider(null);
    const message = handlers.onTransform({ scale: slider / 100 });
    if (message) handlers.onTransformPreview(null);
  };

  return (
    <Section
      title="Enquadramento"
      label="Transformação"
      extra={isDefaultTransform(transform) ? 'Padrão' : `${shownPercent}%`}
    >
      <div className="slider-row">
        <input
          type="range"
          min={Math.round(MIN_SCALE * 100)}
          max={Math.round(MAX_SCALE * 100)}
          step={1}
          value={shownPercent}
          aria-label="Escala"
          aria-valuetext={`${shownPercent}%`}
          data-testid="scale-slider"
          onChange={(e) => {
            const value = Number(e.currentTarget.value);
            setSlider(value);
            handlers.onTransformPreview({ ...transform, scale: value / 100 });
          }}
          onPointerUp={finishSlider}
          onKeyUp={finishSlider}
          onBlur={finishSlider}
        />
      </div>
      <div className="field-grid">
        <NumberField
          label="Escala"
          suffix="%"
          step={1}
          value={shownPercent}
          testId="scale-input"
          onCommit={(v) => handlers.onTransform({ scale: Math.round(v * 100) / 10_000 })}
        />
        <NumberField
          label="X"
          suffix="px"
          step={1}
          value={transform.x}
          testId="position-x-input"
          onCommit={(x) => handlers.onTransform({ x })}
        />
        <NumberField
          label="Y"
          suffix="px"
          step={1}
          value={transform.y}
          testId="position-y-input"
          onCommit={(y) => handlers.onTransform({ y })}
        />
      </div>
      <div className="props-actions">
        <button
          onClick={handlers.onCenter}
          disabled={transform.x === 0 && transform.y === 0}
          data-testid="transform-center"
        >
          Centralizar
        </button>
        <button
          onClick={handlers.onResetTransform}
          disabled={isDefaultTransform(transform)}
          data-testid="transform-reset"
        >
          Restaurar
        </button>
      </div>
      <Note>
        Pause e use as alças no monitor. O centro encaixa no meio do quadro; segure Alt para mover
        livremente.
      </Note>
    </Section>
  );
}

/** Estado e controle do efeito (T15). Desligar nunca apaga o resultado. */
function MatteSection({ clip, handlers }: { clip: Clip; handlers: PropertiesHandlers }) {
  const { matte } = clip;
  const stale = matteIsStale(clip);
  return (
    <Section
      title="Remover fundo (IA)"
      label="Remover fundo"
      extra={matte ? (matte.enabled ? 'Ligado' : 'Desligado') : undefined}
    >
      {matte && (
        <Toggle
          label="Fundo removido"
          checked={matte.enabled}
          testId="matte-toggle"
          onChange={handlers.onToggleMatte}
        />
      )}
      {stale && (
        <Note tone="warning" role="alert" testId="matte-stale">
          O trecho do clipe mudou. Reprocesse para usar o efeito de novo.
        </Note>
      )}
      <button onClick={handlers.onOpenMatte} data-testid="matte-open">
        {matte ? 'Reprocessar…' : 'Remover fundo…'}
      </button>
    </Section>
  );
}

function SpeedSection({ clip, onSpeed }: { clip: Clip; onSpeed(speed: number): void }) {
  return (
    <Section title="Velocidade" extra={`${display(clip.speed)}x`}>
      <div className="props-row">
        <select
          value={String(clip.speed)}
          onChange={(e) => onSpeed(Number(e.currentTarget.value))}
          data-testid="speed-select"
          aria-label="Velocidade do clipe selecionado"
        >
          {!(SPEED_PRESETS as readonly number[]).includes(clip.speed) && (
            <option value={String(clip.speed)}>{display(clip.speed)}x (personalizada)</option>
          )}
          {SPEED_PRESETS.map((speed) => (
            <option key={speed} value={String(speed)}>
              {display(speed)}x
            </option>
          ))}
        </select>
        <button
          onClick={() => onSpeed(1)}
          disabled={clip.speed === 1}
          data-testid="speed-reset"
          title="Voltar para 1x"
        >
          1x
        </button>
      </div>
    </Section>
  );
}

function GapProperties({
  project,
  gap,
  impact,
  onCloseGap,
}: {
  project: Project;
  gap: TimelineGap;
  impact: GlobalGapImpact;
  onCloseGap: PropertiesHandlers['onCloseGap'];
}) {
  const nameOf = (id: string | null) => {
    const clip = project.clips.find((c) => c.id === id);
    const asset = clip && project.assets.find((a) => a.id === clip.assetId);
    return asset ? fileNameOf(asset.path) : 'início da faixa';
  };
  const track = project.tracks.find((t) => t.id === gap.trackId);
  return (
    <div className="props-body" data-testid="gap-properties">
      <PanelHeader
        kind="gap"
        title={gap.kind === 'leading' ? 'Espaço no início da faixa' : 'Espaço entre clipes'}
      >
        {formatUs(gap.durationUs)} · {track?.name ?? ''}
      </PanelHeader>
      <Section title="Fechar lacuna">
        <button
          className="primary"
          onClick={() => onCloseGap('track')}
          disabled={track?.locked}
          data-testid="gap-close"
        >
          Fechar nesta faixa
        </button>
        <Note>
          {track?.locked
            ? 'Indisponível: esta faixa está bloqueada.'
            : 'Só os clipes seguintes desta faixa se movem. As outras faixas não mudam.'}
        </Note>
        <button
          onClick={() => onCloseGap('all')}
          disabled={!impact.allowed}
          data-testid="gap-close-all"
        >
          Fechar em todas as faixas
        </button>
        <Note>
          {impact.allowed
            ? `Move ${impact.clipsMoved} clipe(s) em ${impact.tracksMoved} faixa(s), mantendo o sincronismo.`
            : impact.blockingTrackIds.length > 0
              ? 'Indisponível: há clipes de outras faixas neste intervalo, e nada é cortado.'
              : 'Indisponível: isso moveria faixas bloqueadas.'}
        </Note>
      </Section>
      <Section title="Detalhes" defaultOpen={false}>
        <Facts
          rows={[
            ['Início', formatTimecode(gap.startUs, project.fps)],
            ['Fim', formatTimecode(gap.endUs, project.fps)],
            ['Antes', nameOf(gap.previousClipId)],
            ['Depois', nameOf(gap.nextClipId)],
          ]}
        />
      </Section>
    </div>
  );
}

interface PropertiesPanelProps {
  project: Project;
  clip: Clip | undefined;
  asset: MediaAsset | undefined;
  gap: TimelineGap | null;
  gapImpact: GlobalGapImpact | null;
  /** Faixa do clipe selecionada está bloqueada: controles desabilitados (o domínio recusa). */
  locked: boolean;
  handlers: PropertiesHandlers;
}

/** Painel do item selecionado (T11): uma seleção por vez, sem controles duplicados. */
export function PropertiesPanel({
  project,
  clip,
  asset,
  gap,
  gapImpact,
  locked,
  handlers,
}: PropertiesPanelProps) {
  return (
    <div className="props-panel" data-testid="properties">
      {gap && gapImpact ? (
        <GapProperties
          project={project}
          gap={gap}
          impact={gapImpact}
          onCloseGap={handlers.onCloseGap}
        />
      ) : clip ? (
        <div className="props-body" key={clip.id}>
          <PanelHeader
            kind={asset?.kind === 'audio' ? 'audio' : 'clip'}
            title={asset ? fileNameOf(asset.path) : 'Clipe'}
          >
            {formatUs(clipTimelineDurationUs(clip))} na timeline
          </PanelHeader>
          {locked && (
            <Note tone="warning" testId="clip-locked-note">
              A faixa deste clipe está bloqueada. Desbloqueie-a para alterar.
            </Note>
          )}
          <fieldset className="props-fieldset" disabled={locked}>
            {asset?.kind === 'video' && <TransformSection clip={clip} handlers={handlers} />}
            <SpeedSection clip={clip} onSpeed={handlers.onSpeed} />
            {asset?.kind === 'video' && <MatteSection clip={clip} handlers={handlers} />}
          </fieldset>
          <Section title="Detalhes" defaultOpen={false}>
            <Facts
              testId="clip-info"
              rows={[
                ['Início', formatTimecode(clip.timelineStartUs, project.fps)],
                ['Duração', formatUs(clipTimelineDurationUs(clip))],
                ['Origem', `${formatUs(clip.sourceInUs)}–${formatUs(clip.sourceOutUs)}`],
              ]}
            />
          </Section>
        </div>
      ) : (
        <EmptyState title="Nada selecionado" testId="clip-info">
          Clique em um clipe, numa lacuna ou numa transição da timeline para ver e ajustar as
          propriedades aqui.
        </EmptyState>
      )}
    </div>
  );
}
