import { memo, useEffect, useState } from 'react';
import {
  clipTimelineDurationUs,
  type Clip,
  type MediaAsset,
  type Project,
} from '../../domain/project';
import { segmentTimelineRange, transcriptForClip } from '../../domain/speech-ops';
import type { Transcript, TranscriptSegment } from '../../domain/speech';
import { formatTimecode, formatUs } from '../../domain/time';
import {
  isTranscriptionActive,
  TRANSCRIPTION_LANGUAGES,
  type TranscriptionEnvironment,
  type TranscriptionStatus,
} from '../../shared/transcription';
import type { PlaybackController } from '../playback/playback-controller';
import { usePlayback } from '../playback/usePlayback';
import { fileNameOf } from '../../shared/paths';
import { EmptyState, Note, PanelHeader, Row, Section } from './panel-kit';

export interface TranscriptHandlers {
  onStart(language: string): void;
  onCancel(): void;
  onEditSegment(transcriptId: string, segmentId: string, text: string): void;
  onMerge(transcriptId: string, segmentId: string): void;
  onExportJson(transcriptId: string): void;
  onGenerateCaptions(transcriptId: string): void;
}

const SegmentRow = memo(function SegmentRow({
  segment,
  label,
  active,
  canMerge,
  range,
  onSeek,
  onEdit,
  onMerge,
}: {
  segment: TranscriptSegment;
  label: string;
  active: boolean;
  canMerge: boolean;
  range: { startUs: number; endUs: number } | null;
  onSeek(us: number): void;
  onEdit(id: string, text: string): void;
  onMerge(id: string): void;
}) {
  const [text, setText] = useState(segment.text);
  return (
    <li className={`segment ${active ? 'active' : ''}`} data-testid="segment" data-active={active}>
      <div className="segment-head">
        <button
          className="segment-time"
          disabled={!range}
          title={range ? 'Ir para este ponto da timeline' : 'Trecho fora dos clipes'}
          data-testid="segment-seek"
          onClick={() => range && onSeek(range.startUs)}
        >
          {label}
        </button>
        {segment.edited && <span className="segment-edited">corrigido</span>}
        {canMerge && (
          <button
            className="segment-merge"
            title="Unir com o trecho seguinte"
            data-testid="segment-merge"
            onClick={() => onMerge(segment.id)}
          >
            Unir
          </button>
        )}
      </div>
      <textarea
        rows={2}
        value={text}
        aria-label={`Texto do trecho ${label}`}
        data-testid="segment-text"
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => e.stopPropagation()}
        onBlur={() => {
          if (text.trim() !== segment.text) onEdit(segment.id, text);
          else setText(segment.text);
        }}
      />
    </li>
  );
});

function SegmentList({
  project,
  transcript,
  controller,
  handlers,
}: {
  project: Project;
  transcript: Transcript;
  controller: PlaybackController;
  handlers: TranscriptHandlers;
}) {
  const { timeUs } = usePlayback(controller);
  const ranges = transcript.segments.map((s) => segmentTimelineRange(project, transcript, s));
  return (
    <ul className="segment-list" data-testid="segment-list">
      {transcript.segments.map((segment, i) => {
        const range = ranges[i] ?? null;
        return (
          <SegmentRow
            key={`${segment.id}|${segment.text}`}
            segment={segment}
            label={range ? formatTimecode(range.startUs, project.fps) : 'fora dos clipes'}
            active={range !== null && range.startUs <= timeUs && timeUs < range.endUs}
            canMerge={i + 1 < transcript.segments.length}
            range={range}
            onSeek={(us) => controller.seek(us)}
            onEdit={(id, text) => handlers.onEditSegment(transcript.id, id, text)}
            onMerge={(id) => handlers.onMerge(transcript.id, id)}
          />
        );
      })}
    </ul>
  );
}

/** Transcrição do clipe selecionado (T9): consultar, corrigir, exportar e gerar legendas. */
export function TranscriptPanel({
  project,
  clip,
  asset,
  status,
  controller,
  handlers,
}: {
  project: Project;
  clip: Clip | undefined;
  asset: MediaAsset | undefined;
  status: TranscriptionStatus;
  controller: PlaybackController;
  handlers: TranscriptHandlers;
}) {
  const [env, setEnv] = useState<TranscriptionEnvironment | null>(null);
  const [language, setLanguage] = useState('pt');
  useEffect(() => {
    let alive = true;
    void window.claro.transcribeEnvironment().then((r) => {
      if (alive && r.ok) setEnv(r.value);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!clip || !asset) {
    return (
      <EmptyState title="Selecione um clipe com fala" testId="transcript-empty">
        A transcrição é feita no seu computador, a partir do áudio do clipe selecionado na timeline.
      </EmptyState>
    );
  }
  const transcript = transcriptForClip(project, clip);
  const running = isTranscriptionActive(status.state);
  const ready = env?.modelInstalled && env.engineAvailable && asset.audio;
  return (
    <div className="props-body" data-testid="transcript-panel">
      <PanelHeader kind="transcript" title={fileNameOf(asset.path)}>
        Trecho de {formatUs(clip.sourceOutUs - clip.sourceInUs)} ·{' '}
        {formatUs(clipTimelineDurationUs(clip))} na timeline
      </PanelHeader>
      <Section title="Transcrever" extra={transcript ? 'Feita' : undefined}>
        <Row label="Idioma">
          <select
            value={language}
            disabled={running}
            data-testid="transcript-language"
            onChange={(e) => setLanguage(e.currentTarget.value)}
          >
            {TRANSCRIPTION_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Row>
        {running ? (
          <div className="progress-block" data-testid="transcript-progress">
            <progress />
            <p className="props-note info">{status.message}</p>
            <button onClick={handlers.onCancel} data-testid="transcript-cancel">
              Cancelar
            </button>
          </div>
        ) : (
          <button
            className="primary"
            disabled={!ready}
            data-testid="transcript-start"
            onClick={() => handlers.onStart(language)}
          >
            {transcript ? 'Transcrever de novo' : 'Transcrever'}
          </button>
        )}
        {env && !env.modelInstalled && (
          <Note tone="error" role="alert" testId="transcript-no-model">
            Modelo de fala ausente. Rode <code>npm run setup:model</code>.
          </Note>
        )}
        {env && !env.engineAvailable && (
          <Note tone="error" role="alert">
            O FFmpeg instalado não tem o filtro whisper (use a compilação full).
          </Note>
        )}
        {!asset.audio && <Note tone="warning">Este clipe não tem áudio.</Note>}
        {status.state === 'failed' && status.clipId === clip.id && (
          <Note tone="error" role="alert" testId="transcript-failed">
            {status.message}
          </Note>
        )}
        <Note>
          Processado neste computador. O texto é uma sugestão da IA: revise antes de publicar.
        </Note>
      </Section>
      {transcript && (
        <Section title="Trechos" extra={String(transcript.segments.length)}>
          <div className="props-actions">
            <button
              className="primary"
              onClick={() => handlers.onGenerateCaptions(transcript.id)}
              disabled={transcript.segments.length === 0}
              data-testid="captions-generate"
            >
              Gerar legendas
            </button>
            <button
              onClick={() => handlers.onExportJson(transcript.id)}
              data-testid="transcript-export"
            >
              Exportar JSON
            </button>
          </div>
          {transcript.segments.length === 0 && (
            <Note>Nenhuma fala foi encontrada neste trecho.</Note>
          )}
          <SegmentList
            project={project}
            transcript={transcript}
            controller={controller}
            handlers={handlers}
          />
        </Section>
      )}
    </div>
  );
}
