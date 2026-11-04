import { useCallback } from 'react';
import type { Project } from '../../domain/project';
import { formatTimecode } from '../../domain/time';
import type { PlaybackController } from '../playback/playback-controller';
import { usePlayback } from '../playback/usePlayback';
import { MasterMeter } from './Meters';

interface MonitorProps {
  project: Project;
  controller: PlaybackController;
  sequenceUs: number;
}

const OVERLAY: Record<string, string> = {
  empty: 'Insira um clipe na timeline para visualizar.',
  gap: 'Sem clipe neste ponto (preto).',
  loading: 'Carregando mídia…',
};

/**
 * Voz de uma faixa (vídeo ou áudio): <audio> sem controles, CORS, ligado ao grafo de
 * mixagem pelo controlador. O <video> do monitor é mudo; o som vem só daqui.
 */
function AudioOutput({
  trackId,
  name,
  controller,
}: {
  trackId: string;
  name: string;
  controller: PlaybackController;
}) {
  const attach = useCallback(
    (el: HTMLAudioElement | null) => controller.attachAudio(trackId, el),
    [controller, trackId],
  );
  return (
    <audio
      ref={attach}
      preload="auto"
      crossOrigin="anonymous"
      data-testid={`audio-out-${name}`}
      hidden
    />
  );
}

export function Monitor({ project, controller, sequenceUs }: MonitorProps) {
  const { timeUs, playing, status, message } = usePlayback(controller);
  const attach = useCallback(
    (el: HTMLVideoElement | null) => controller.attachVideo(el),
    [controller],
  );
  const overlay = message ?? OVERLAY[status] ?? null;
  const empty = sequenceUs === 0;

  return (
    <section className="monitor" aria-label="Pré-visualização">
      <div className="screen">
        <video
          ref={attach}
          className={status === 'clip' ? '' : 'hidden'}
          preload="auto"
          muted
          playsInline
          data-testid="preview-video"
        />
        {project.tracks.map((track) => (
          <AudioOutput
            key={track.id}
            trackId={track.id}
            name={track.name}
            controller={controller}
          />
        ))}
        {overlay && (
          <div
            className={`screen-overlay ${status}`}
            role={status === 'error' ? 'alert' : undefined}
          >
            {overlay}
          </div>
        )}
      </div>
      <div className="transport" role="group" aria-label="Controles de reprodução">
        <button onClick={() => controller.seek(0)} disabled={empty} aria-label="Ir para o início">
          ⏮
        </button>
        <button onClick={() => controller.step(-1)} disabled={empty} aria-label="Quadro anterior">
          ◀|
        </button>
        <button
          className="play"
          onClick={() => controller.toggle()}
          disabled={empty}
          aria-label={playing ? 'Pausar' : 'Reproduzir'}
          data-testid="play-toggle"
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button onClick={() => controller.step(1)} disabled={empty} aria-label="Próximo quadro">
          |▶
        </button>
        <button
          onClick={() => controller.seek(sequenceUs)}
          disabled={empty}
          aria-label="Ir para o fim"
        >
          ⏭
        </button>
        <span className="timecode" data-testid="timecode" aria-live="off">
          {formatTimecode(timeUs, project.fps)}
        </span>
        <span className="hint">/ {formatTimecode(sequenceUs, project.fps)} (sequência)</span>
        <MasterMeter controller={controller} />
      </div>
    </section>
  );
}
