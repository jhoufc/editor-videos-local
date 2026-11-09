import { useEffect, useRef, useState } from 'react';
import { aspectLabel } from '../../domain/canvas';
import { sequenceDurationUs } from '../../domain/edit';
import type { Project } from '../../domain/project';
import { formatTimecode, formatUs } from '../../domain/time';
import {
  IDLE_STATUS,
  isActive,
  type ExportDestination,
  type ExportState,
  type ExportStatus,
} from '../../shared/export';

const STATE_LABEL: Record<ExportState, string> = {
  idle: 'Pronto para exportar',
  validating: 'Validando projeto e mídias…',
  preparing: 'Preparando…',
  rendering: 'Renderizando',
  finalizing: 'Verificando o arquivo gerado…',
  completed: 'Exportação concluída e verificada',
  failed: 'Falha na exportação',
  canceled: 'Exportação cancelada',
};

/** Estado da exportação vindo do main (eventos + leitura inicial). */
export function useExportStatus(): ExportStatus {
  const [status, setStatus] = useState<ExportStatus>(IDLE_STATUS);
  useEffect(() => {
    let alive = true;
    void window.claro.exportStatus().then((r) => {
      if (alive && r.ok) setStatus(r.value);
    });
    const off = window.claro.onExportStatus((s) => setStatus(s));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return status;
}

interface ExportDialogProps {
  project: Project;
  status: ExportStatus;
  onClose(): void;
}

/** Exportação MP4 no formato do projeto (D-046, D-069). O renderer não monta comandos. */
export function ExportDialog({ project, status, onClose }: ExportDialogProps) {
  const [destination, setDestination] = useState<ExportDestination | null>(null);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const active = isActive(status.state);
  const durationUs = sequenceDurationUs(project);
  const fps = project.fps.num / project.fps.den;

  useEffect(() => dialogRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !active) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, onClose]);

  const choose = async () => {
    setError(null);
    const r = await window.claro.exportChooseDestination(project.name);
    if (!r.ok) return setError(r.error.message);
    if (!r.value) return;
    setDestination(r.value);
    setReplace(false);
  };

  const start = async () => {
    setError(null);
    // Snapshot: o projeto deste instante; edições posteriores não afetam esta exportação.
    const r = await window.claro.exportStart({ project, replaceExisting: replace });
    // A confirmação vale para UMA exportação; a próxima exige confirmar de novo.
    setReplace(false);
    if (!r.ok && r.error.code !== 'EXPORT_CANCELED') setError(r.error.message);
    if (r.ok) setDestination((d) => (d ? { ...d, exists: true } : d));
  };

  const canStart =
    !active && destination !== null && (!destination.exists || replace) && durationUs > 0;
  const shownPercent = status.state === 'completed' ? 100 : status.percent;

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        tabIndex={-1}
        ref={dialogRef}
        data-testid="export-dialog"
      >
        <h2 id="export-title">Exportar vídeo</h2>
        <dl className="export-spec">
          <dt>Formato</dt>
          <dd>MP4 · vídeo H.264 · áudio AAC 48 kHz estéreo</dd>
          <dt>Resolução</dt>
          <dd data-testid="export-resolution">
            {project.width} × {project.height} ({aspectLabel(project.width, project.height)}, sem
            deformar a imagem)
          </dd>
          <dt>Quadros por segundo</dt>
          <dd>{Number.isInteger(fps) ? fps : fps.toFixed(3)} fps (do projeto)</dd>
          <dt>Duração</dt>
          <dd data-testid="export-duration">
            {formatUs(durationUs)} ({formatTimecode(durationUs, project.fps)})
          </dd>
          <dt>Destino</dt>
          <dd>
            <button onClick={choose} disabled={active} data-testid="export-choose">
              Escolher destino…
            </button>{' '}
            <span data-testid="export-destination">{destination?.fileName ?? 'nenhum'}</span>
          </dd>
        </dl>
        {destination?.exists && !active && (
          <label className="export-replace">
            <input
              type="checkbox"
              checked={replace}
              onChange={(e) => setReplace(e.currentTarget.checked)}
              data-testid="export-replace"
            />
            Substituir o arquivo existente (o anterior só é trocado depois que o novo for
            verificado)
          </label>
        )}

        <div
          className={`export-status ${status.state}`}
          data-testid="export-status"
          data-state={status.state}
        >
          <div className="export-state">{STATE_LABEL[status.state]}</div>
          {(active || status.state === 'completed') && (
            <div
              className={`export-progress ${shownPercent === null ? 'indeterminate' : ''}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={shownPercent ?? undefined}
              aria-valuetext={shownPercent === null ? 'em andamento' : `${shownPercent}%`}
              data-testid="export-progress"
              data-percent={shownPercent ?? ''}
            >
              <span style={{ width: `${shownPercent ?? 100}%` }} />
            </div>
          )}
          {status.state === 'rendering' && (
            <div className="hint">
              {status.percent?.toFixed(1)}% · {formatUs(status.renderedUs)} de{' '}
              {formatUs(status.totalUs)}
            </div>
          )}
          {status.message && !active && status.state !== 'idle' && (
            <div
              className={status.state === 'failed' ? 'export-error' : 'hint'}
              role={status.state === 'failed' ? 'alert' : undefined}
            >
              {status.message}
            </div>
          )}
          {status.state === 'completed' && status.outputName && (
            <div className="export-done">
              Arquivo: <strong>{status.outputName}</strong>{' '}
              <button onClick={() => void window.claro.exportReveal()} data-testid="export-reveal">
                Mostrar na pasta
              </button>
            </div>
          )}
          {error && status.state !== 'failed' && (
            <div className="export-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="modal-actions">
          {active ? (
            <button
              className="danger"
              onClick={() => void window.claro.exportCancel()}
              data-testid="export-cancel"
            >
              Cancelar exportação
            </button>
          ) : (
            <button
              className="primary"
              onClick={() => void start()}
              disabled={!canStart}
              data-testid="export-start"
            >
              Iniciar exportação
            </button>
          )}
          <button onClick={onClose} disabled={active} data-testid="export-close">
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
