import { useEffect, useState } from 'react';
import {
  canvasSizeProblem,
  formatLabel,
  FORMAT_PRESETS,
  FPS_PRESETS,
  presetOf,
} from '../../domain/canvas';
import type { ProjectFormat } from '../../domain/edit';
import type { Project } from '../../domain/project';

interface ProjectFormatDialogProps {
  project: Project;
  /** Aplica o formato; devolve a mensagem de erro do domínio ou null. */
  onApply(format: ProjectFormat): string | null;
  onClose(): void;
}

const CUSTOM = 'custom';
const SHAPE_PX = 22;
const fpsText = (fps: Project['fps']) =>
  fps.den === 1 ? String(fps.num) : (fps.num / fps.den).toFixed(3);

/** Formato da sequência (T11, T13): mostra atual, novo e o aviso antes de confirmar. */
export function ProjectFormatDialog({ project, onApply, onClose }: ProjectFormatDialogProps) {
  const [choice, setChoice] = useState(presetOf(project.width, project.height)?.id ?? CUSTOM);
  const [widthText, setWidthText] = useState(String(project.width));
  const [heightText, setHeightText] = useState(String(project.height));
  const [fpsNum, setFpsNum] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const preset = FORMAT_PRESETS.find((p) => p.id === choice);
  const width = preset?.width ?? Number(widthText.trim());
  const height = preset?.height ?? Number(heightText.trim());
  const problem = canvasSizeProblem(width, height);
  const fps = fpsNum === null ? project.fps : { num: fpsNum, den: 1 };
  const changed =
    width !== project.width ||
    height !== project.height ||
    fps.num !== project.fps.num ||
    fps.den !== project.fps.den;
  const framingChanges = width * project.height !== height * project.width;

  const apply = () => {
    const message = onApply({ width, height, fps });
    if (message) setError(message);
    else onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal format-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="format-title"
        data-testid="format-dialog"
      >
        <h2 id="format-title">Formato da sequência</h2>
        <fieldset className="format-choices">
          <legend>Proporção e resolução</legend>
          {FORMAT_PRESETS.map((p) => (
            <label key={p.id} className="format-choice">
              <input
                type="radio"
                name="format"
                checked={choice === p.id}
                data-testid={`format-${p.id}`}
                onChange={() => setChoice(p.id)}
              />
              <span className="format-shape-box" aria-hidden="true">
                <span
                  className="format-shape"
                  style={{
                    width: `${(SHAPE_PX * p.width) / Math.max(p.width, p.height)}px`,
                    height: `${(SHAPE_PX * p.height) / Math.max(p.width, p.height)}px`,
                  }}
                />
              </span>
              <span>
                {p.label} <small>{`${p.width}×${p.height}`}</small>
              </span>
            </label>
          ))}
          <label className="format-choice">
            <input
              type="radio"
              name="format"
              checked={choice === CUSTOM}
              data-testid="format-custom"
              onChange={() => setChoice(CUSTOM)}
            />
            <span className="format-shape-box" aria-hidden="true">
              <span className="format-shape custom" />
            </span>
            <span>Personalizado</span>
          </label>
        </fieldset>
        {choice === CUSTOM && (
          <div className="format-custom">
            <label className="field">
              <span className="field-label">Largura</span>
              <span className="field-input">
                <input
                  type="text"
                  inputMode="numeric"
                  value={widthText}
                  aria-invalid={problem !== null}
                  data-testid="format-width"
                  onChange={(e) => setWidthText(e.currentTarget.value)}
                />
                <span className="field-suffix">px</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">Altura</span>
              <span className="field-input">
                <input
                  type="text"
                  inputMode="numeric"
                  value={heightText}
                  aria-invalid={problem !== null}
                  data-testid="format-height"
                  onChange={(e) => setHeightText(e.currentTarget.value)}
                />
                <span className="field-suffix">px</span>
              </span>
            </label>
          </div>
        )}
        <label className="format-fps">
          <span className="field-label">Quadros por segundo</span>
          <select
            value={fpsText(fps)}
            data-testid="format-fps"
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFpsNum(value === fpsText(project.fps) ? null : Number(value));
            }}
          >
            {!(project.fps.den === 1 && FPS_PRESETS.includes(project.fps.num)) && (
              <option value={fpsText(project.fps)}>{fpsText(project.fps)} (atual)</option>
            )}
            {FPS_PRESETS.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <dl className="export-spec" data-testid="format-summary">
          <dt>Atual</dt>
          <dd>
            {formatLabel(project.width, project.height)} · {fpsText(project.fps)} fps
          </dd>
          <dt>Novo</dt>
          <dd>{problem ? '—' : `${formatLabel(width, height)} · ${fpsText(fps)} fps`}</dd>
        </dl>
        {(problem ?? error) && (
          <p className="field-error" role="alert" data-testid="format-error">
            {problem ?? error}
          </p>
        )}
        {!problem && framingChanges && project.clips.length > 0 && (
          <p className="format-warning" data-testid="format-warning">
            Clipes, cortes, áudio e velocidades não mudam. Escala e posição mantêm os mesmos
            valores, mas o enquadramento pode mudar: confira a imagem e ajuste os clipes depois, se
            algo ficar cortado. Ctrl+Z desfaz.
          </p>
        )}
        <div className="modal-actions">
          <button onClick={onClose}>Cancelar</button>
          <button
            className="primary"
            onClick={apply}
            disabled={problem !== null || !changed}
            data-testid="format-apply"
          >
            Aplicar formato
          </button>
        </div>
      </div>
    </div>
  );
}
