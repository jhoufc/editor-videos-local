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
    <section className="props-section" aria-label="Transformação">
      <h3>Transformação</h3>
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
          label="Posição X"
          suffix="px"
          step={1}
          value={transform.x}
          testId="position-x-input"
          onCommit={(x) => handlers.onTransform({ x })}
        />
        <NumberField
          label="Posição Y"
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
      <p className="props-note">
        Com o vídeo pausado e o playhead sobre o clipe, use as alças no monitor. Ao mover, o centro
        encaixa no meio do quadro; segure Alt para mover livremente.
      </p>
    </section>
  );
}

/** Estado e controle do efeito (T15). Desligar nunca apaga o resultado. */
function MatteSection({ clip, handlers }: { clip: Clip; handlers: PropertiesHandlers }) {
  const { matte } = clip;
  const stale = matteIsStale(clip);
  return (
    <section className="props-section" aria-label="Remover fundo">
      <h3>Remover fundo (IA)</h3>
      {matte && (
        <label className="props-check">
          <input
            type="checkbox"
            checked={matte.enabled}
            data-testid="matte-toggle"
            onChange={(e) => handlers.onToggleMatte(e.currentTarget.checked)}
          />
          Fundo removido
        </label>
      )}
      {stale && (
        <p className="props-note" role="alert" data-testid="matte-stale">
          O trecho do clipe mudou. Reprocesse para usar o efeito de novo.
        </p>
      )}
      <button onClick={handlers.onOpenMatte} data-testid="matte-open">
        {matte ? 'Reprocessar…' : 'Remover fundo…'}
      </button>
    </section>
  );
}

function SpeedSection({ clip, onSpeed }: { clip: Clip; onSpeed(speed: number): void }) {
  return (
    <section className="props-section" aria-label="Velocidade">
      <h3>Velocidade</h3>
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
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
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
      <section className="props-section">
        <h3>{gap.kind === 'leading' ? 'Lacuna no início da faixa' : 'Lacuna entre clipes'}</h3>
        <dl className="props-facts">
          <Row label="Faixa" value={track?.name ?? ''} />
          <Row label="Início" value={formatTimecode(gap.startUs, project.fps)} />
          <Row label="Fim" value={formatTimecode(gap.endUs, project.fps)} />
          <Row label="Duração" value={formatUs(gap.durationUs)} />
          <Row label="Antes" value={nameOf(gap.previousClipId)} />
          <Row label="Depois" value={nameOf(gap.nextClipId)} />
        </dl>
      </section>
      <section className="props-section">
        <button
          className="primary"
          onClick={() => onCloseGap('track')}
          disabled={track?.locked}
          data-testid="gap-close"
        >
          Fechar lacuna nesta faixa
        </button>
        <p className="props-note">
          {track?.locked
            ? 'Indisponível: esta faixa está bloqueada.'
            : 'Só os clipes seguintes desta faixa se movem. As outras faixas não mudam.'}
        </p>
        <button
          onClick={() => onCloseGap('all')}
          disabled={!impact.allowed}
          data-testid="gap-close-all"
        >
          Fechar em todas as faixas
        </button>
        <p className="props-note">
          {impact.allowed
            ? `Move ${impact.clipsMoved} clipe(s) em ${impact.tracksMoved} faixa(s), mantendo o sincronismo.`
            : impact.blockingTrackIds.length > 0
              ? 'Indisponível: há clipes de outras faixas neste intervalo, e nada é cortado.'
              : 'Indisponível: isso moveria faixas bloqueadas.'}
        </p>
      </section>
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
    <aside className="properties" aria-label="Propriedades" data-testid="properties">
      <h2>Propriedades</h2>
      {gap && gapImpact ? (
        <GapProperties
          project={project}
          gap={gap}
          impact={gapImpact}
          onCloseGap={handlers.onCloseGap}
        />
      ) : clip ? (
        <div className="props-body" key={clip.id}>
          <section className="props-section">
            <h3 className="props-title" title={asset ? fileNameOf(asset.path) : undefined}>
              {asset ? fileNameOf(asset.path) : 'Clipe'}
            </h3>
            <dl className="props-facts" data-testid="clip-info">
              <Row label="Início" value={formatTimecode(clip.timelineStartUs, project.fps)} />
              <Row label="Duração" value={formatUs(clipTimelineDurationUs(clip))} />
              <Row
                label="Origem"
                value={`${formatUs(clip.sourceInUs)}–${formatUs(clip.sourceOutUs)}`}
              />
            </dl>
          </section>
          {locked && (
            <p className="props-note" data-testid="clip-locked-note">
              A faixa deste clipe está bloqueada. Desbloqueie-a para alterar.
            </p>
          )}
          <fieldset className="props-fieldset" disabled={locked}>
            {asset?.kind === 'video' && <TransformSection clip={clip} handlers={handlers} />}
            {asset?.kind === 'video' && <MatteSection clip={clip} handlers={handlers} />}
            <SpeedSection clip={clip} onSpeed={handlers.onSpeed} />
          </fieldset>
        </div>
      ) : (
        <p className="props-empty" data-testid="clip-info">
          Nenhum clipe selecionado. Clique em um clipe, ou em uma lacuna entre clipes, na timeline.
        </p>
      )}
    </aside>
  );
}
