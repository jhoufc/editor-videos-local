import { useEffect, useState } from 'react';
import { matteEligibility } from '../../domain/background-removal';
import type { Clip, Project } from '../../domain/project';
import { formatUs } from '../../domain/time';
import { isMatteActive, type MatteEnvironment, type MatteStatus } from '../../shared/matte';

interface MatteDialogProps {
  project: Project;
  clip: Clip;
  status: MatteStatus;
  onStart(): void;
  onCancelJob(): void;
  onClose(): void;
}

/** "Remover fundo (IA)": resumo, estado do modelo, progresso real e cancelamento (T14). */
export function MatteDialog({
  project,
  clip,
  status,
  onStart,
  onCancelJob,
  onClose,
}: MatteDialogProps) {
  const [env, setEnv] = useState<MatteEnvironment | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void window.claro.matteEnvironment().then((r) => {
      if (!alive) return;
      if (r.ok) setEnv(r.value);
      else setProblem(r.error.message);
    });
    return () => {
      alive = false;
    };
  }, []);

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

  const locateModel = async () => {
    const result = await window.claro.matteLocateModel();
    if (!result.ok) return setProblem(result.error.message);
    if (!result.value) return;
    setProblem(null);
    const next = await window.claro.matteEnvironment();
    if (next.ok) setEnv(next.value);
  };

  const eligibility = matteEligibility(project, clip.id);
  const active = isMatteActive(status.state);
  const running = active && status.clipId === clip.id;
  const blocker = !eligibility.ok ? eligibility.error.message : null;
  const ready = env?.modelInstalled && env.codecsAvailable && env.runtimeAvailable;

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal matte-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="matte-title"
        data-testid="matte-dialog"
      >
        <h2 id="matte-title">Remover fundo (IA)</h2>
        <dl className="export-spec">
          <dt>Trecho selecionado</dt>
          <dd data-testid="matte-duration">
            {formatUs(clip.sourceOutUs - clip.sourceInUs)} (limite: 60 s)
          </dd>
          <dt>Pensado para</dt>
          <dd>Pessoas. O resultado varia conforme a cena; bordas de cabelo podem ter falhas.</dd>
          <dt>Processamento</dt>
          <dd>Neste computador. Nenhum quadro é enviado para a internet.</dd>
          <dt>Modelo</dt>
          <dd data-testid="matte-model-state">
            {env === null ? (
              'Verificando…'
            ) : env.modelInstalled ? (
              'Instalado'
            ) : (
              <>
                Ausente.{' '}
                <button onClick={() => void locateModel()} data-testid="matte-locate-model">
                  Localizar modelo…
                </button>
              </>
            )}
          </dd>
        </dl>
        {env && !env.modelInstalled && (
          <p className="hint small">
            Rode <code>npm run setup:model</code> e reabra este diálogo, ou aponte o arquivo
            baixado.
          </p>
        )}
        {env && !env.codecsAvailable && (
          <p className="field-error" role="alert">
            O FFmpeg instalado não tem suporte a VP9 (libvpx-vp9).
          </p>
        )}
        <p className="hint small">
          Usa bastante CPU e memória enquanto processa. A mídia original nunca é alterada.
        </p>
        {(blocker ?? problem) && (
          <p className="field-error" role="alert" data-testid="matte-blocked">
            {blocker ?? problem}
          </p>
        )}
        {running && (
          <div data-testid="matte-progress">
            <progress max={100} value={status.percent ?? undefined} />
            <p className="hint small">
              {status.message ?? `Quadro ${status.framesDone} de ${status.framesTotal}`}
            </p>
          </div>
        )}
        {!running && status.state === 'failed' && status.clipId === clip.id && (
          <p className="field-error" role="alert" data-testid="matte-failed">
            {status.message}
          </p>
        )}
        <div className="modal-actions">
          {running ? (
            <button onClick={onCancelJob} data-testid="matte-cancel">
              Cancelar processamento
            </button>
          ) : (
            <button onClick={onClose}>Fechar</button>
          )}
          <button
            className="primary"
            onClick={onStart}
            disabled={active || !ready || blocker !== null}
            data-testid="matte-start"
          >
            Processar
          </button>
        </div>
      </div>
    </div>
  );
}
