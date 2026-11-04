import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  moveClip,
  removeClip,
  sequenceDurationUs,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from '../domain/edit';
import {
  addAsset,
  clipTimelineDurationUs,
  clipTimelineEndUs,
  createProject,
  ensureDefaultTracks,
  insertClip,
  randomId,
  type MediaAsset,
  type Project,
} from '../domain/project';
import { formatTimecode, formatUs, US_PER_SECOND } from '../domain/time';
import { clampZoom, DEFAULT_PX_PER_SECOND, type TimelineScale } from '../domain/timeline-scale';
import { mediaAssetFromProbe } from '../shared/media';
import { fileNameOf } from '../shared/paths';
import type { Result } from '../shared/result';
import { Monitor } from './components/Monitor';
import { MediaPanel } from './library/MediaPanel';
import { useLibraryDrag } from './library/useLibraryDrag';
import { ThumbnailStore } from './thumbnails/thumbnail-store';
import { Timeline } from './timeline/Timeline';
import type { TimelineApi, TimelineEdit } from './timeline/types';
import {
  currentProject,
  editorReducer,
  isDirty,
  redoAvailable,
  selectedClip,
  undoAvailable,
} from './editor/editor-state';
import { PlaybackController } from './playback/playback-controller';

type Notice = { kind: 'info' | 'error'; text: string } | null;

const isTextEntry = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function App() {
  const [editor, dispatch] = useReducer(editorReducer, null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [scale, setScale] = useState<TimelineScale>({ pxPerSecond: DEFAULT_PX_PER_SECOND });
  const viewportPx = useRef(800);

  const controller = useMemo(
    () =>
      new PlaybackController(async (asset) => {
        const result = await window.claro.resolveMediaUrl(asset.path);
        return result.ok ? { url: result.value.url } : { error: result.error.message };
      }),
    [],
  );
  useEffect(() => () => controller.dispose(), [controller]);
  const thumbs = useMemo(
    () => new ThumbnailStore((request) => window.claro.requestThumbnails(request)),
    [],
  );
  useEffect(() => () => thumbs.dispose(), [thumbs]);
  const timelineApi = useRef<TimelineApi>(null);

  const project = editor ? currentProject(editor) : null;
  const dirty = editor ? isDirty(editor) : false;
  const selected = editor ? selectedClip(editor) : undefined;
  const sequenceUs = project ? sequenceDurationUs(project) : 0;

  // O controlador sempre enxerga o mesmo projeto que a timeline (fonte única).
  useEffect(() => controller.setProject(project), [controller, project]);

  // Fechar a janela com alterações pendentes pede confirmação (via main).
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = false;
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const error = (text: string) => setNotice({ kind: 'error', text });
  const info = (text: string) => setNotice({ kind: 'info', text });

  /** Aplica resultado de domínio: sucesso vira uma entrada no histórico; erro não altera nada. */
  const apply = (result: Result<Project>, okText: string | null, select?: string | null) => {
    if (!result.ok) {
      if (result.error.code !== 'EDIT_NOOP') error(result.error.message);
      return false;
    }
    dispatch({ type: 'apply', project: result.value, select });
    if (okText) info(okText);
    return true;
  };

  const confirmDiscard = () =>
    !dirty || window.confirm('Há alterações não salvas. Deseja descartá-las?');

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch {
      error('Falha inesperada de comunicação com o aplicativo.');
    } finally {
      setBusy(false);
    }
  };

  const newProject = () => {
    if (!confirmDiscard()) return;
    dispatch({ type: 'load', project: createProject({ name: 'Novo projeto' }), fileName: null });
    info('Projeto 1920×1080 criado com Vídeo 1, Vídeo 2, Áudio 1 e Áudio 2.');
  };

  const closeProject = () => {
    if (!confirmDiscard()) return;
    dispatch({ type: 'close' });
    setNotice(null);
  };

  const openProject = () =>
    run(async () => {
      if (!confirmDiscard()) return;
      const result = await window.claro.openProject();
      if (!result.ok) return error(result.error.message);
      if (!result.value) return;
      const { project: opened, fileName, missingAssetIds } = result.value;
      // Projetos anteriores (1 faixa) ganham as faixas padrão que faltam (D-025).
      dispatch({ type: 'load', project: ensureDefaultTracks(opened), fileName });
      controller.seek(0);
      if (missingAssetIds.length > 0) {
        error(
          `${missingAssetIds.length} mídia(s) ausente(s) no disco. Os clipes foram mantidos e aparecem como indisponíveis.`,
        );
      } else {
        info(`Projeto "${fileName}" aberto.`);
      }
    });

  const save = (saveAs: boolean) =>
    run(async () => {
      if (!project) return;
      const toSave: Project = { ...project, updatedAt: new Date().toISOString() };
      const result = await window.claro.saveProject({ project: toSave, saveAs });
      if (!result.ok) return error(result.error.message);
      if (!result.value) return;
      dispatch({ type: 'saved', project: toSave, fileName: result.value.fileName });
      info(`Projeto salvo em "${result.value.fileName}".`);
    });

  const importMedia = () =>
    run(async () => {
      if (!project) return;
      const chosen = await window.claro.openMedia();
      if (!chosen.ok) return error(chosen.error.message);
      if (!chosen.value) return;
      const { path } = chosen.value;
      if (project.assets.some((a) => a.path === path)) return info('Esta mídia já foi importada.');
      info(`Analisando "${fileNameOf(path)}" com FFprobe…`);
      const probed = await window.claro.probeMedia(path);
      if (!probed.ok) return error(probed.error.message);
      apply(
        addAsset(project, mediaAssetFromProbe(randomId(), path, probed.value)),
        `"${fileNameOf(path)}" importada.`,
      );
    });

  /** Alternativa ao arraste: mídia inteira no fim da primeira faixa compatível (D-018). */
  const insertAtTrackEnd = (assetId: string) => {
    if (!project) return;
    const asset = project.assets.find((a) => a.id === assetId);
    const track = project.tracks
      .filter((t) => t.kind === asset?.kind)
      .sort((a, b) => a.order - b.order)[0];
    if (!asset || !track) return error('Não há faixa compatível com esta mídia.');
    const trackEnd = project.clips
      .filter((c) => c.trackId === track.id)
      .reduce((max, c) => Math.max(max, clipTimelineEndUs(c)), 0);
    const clipId = randomId();
    apply(
      insertClip(project, { trackId: track.id, assetId, timelineStartUs: trackEnd, clipId }),
      `Clipe inserido em "${track.name}" em ${formatTimecode(trackEnd, project.fps)}.`,
      clipId,
    );
  };

  const insertAt = (asset: MediaAsset, trackId: string, startUs: number) => {
    if (!project) return;
    const track = project.tracks.find((t) => t.id === trackId);
    const clipId = randomId();
    apply(
      insertClip(project, { trackId, assetId: asset.id, timelineStartUs: startUs, clipId }),
      `"${fileNameOf(asset.path)}" inserido em "${track?.name}" em ${formatTimecode(startUs, project.fps)}.`,
      clipId,
    );
  };

  const libraryDrag = useLibraryDrag({
    project,
    scale,
    playheadUs: () => controller.getSnapshot().timeUs,
    apiRef: timelineApi,
    onDrop: insertAt,
    onRejected: (reason) => error(`Não inserido: ${reason}`),
    onCancelled: () => info('Arraste cancelado.'),
  });

  const split = () => {
    if (!project) return;
    if (!selected) return error('Selecione um clipe para dividir.');
    const t = controller.getSnapshot().timeUs;
    controller.pause();
    apply(splitClip(project, selected.id, t), 'Clipe dividido no playhead.');
  };

  const remove = () => {
    if (!project || !selected) return;
    apply(
      removeClip(project, selected.id),
      'Clipe removido da timeline (a mídia continua importada).',
      null,
    );
  };

  const undoEdit = () => editor && undoAvailable(editor) && dispatch({ type: 'undo' });
  const redoEdit = () => editor && redoAvailable(editor) && dispatch({ type: 'redo' });

  const onTimelineEdit = (edit: TimelineEdit) => {
    if (!project) return;
    if (edit.kind === 'move') {
      apply(moveClip(project, edit.clipId, edit.startUs, edit.trackId), null);
    } else if (edit.kind === 'trimStart')
      apply(trimClipStart(project, edit.clipId, edit.startUs), null);
    else apply(trimClipEnd(project, edit.clipId, edit.endUs), null);
  };

  const zoom = (factor: number) =>
    setScale((s) => ({ pxPerSecond: clampZoom(s.pxPerSecond * factor) }));
  const fitZoom = () => {
    if (sequenceUs === 0) return;
    setScale({ pxPerSecond: clampZoom(((viewportPx.current - 40) * US_PER_SECOND) / sequenceUs) });
  };
  const onViewportWidth = useCallback((px: number) => {
    viewportPx.current = px;
  }, []);

  // Atalhos globais (ignorados enquanto se digita em campos de texto).
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!project || busy || isTextEntry(e.target)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      redoEdit();
    } else if (ctrl && key === 'z') {
      e.preventDefault();
      undoEdit();
    } else if (ctrl && key === 's') {
      e.preventDefault();
      save(e.shiftKey);
    } else if (ctrl) {
      return;
    } else if (e.key === ' ') {
      e.preventDefault();
      controller.toggle();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) {
        controller.pause();
        controller.seek(controller.getSnapshot().timeUs + dir * US_PER_SECOND);
      } else {
        controller.step(dir);
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      controller.seek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      controller.seek(sequenceUs);
    } else if (key === 's') {
      e.preventDefault();
      split();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
    }
  };
  useEffect(() => {
    keyHandler.current = onKeyDown;
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const selectedAsset = selected && project?.assets.find((a) => a.id === selected.assetId);

  return (
    <div className="app">
      <header className="toolbar" role="toolbar" aria-label="Ações do projeto">
        <strong className="brand">CLARO Cut</strong>
        <button onClick={newProject} disabled={busy}>
          Novo projeto
        </button>
        <button onClick={openProject} disabled={busy}>
          Abrir…
        </button>
        <button onClick={() => save(false)} disabled={busy || !project} title="Ctrl+S">
          Salvar
        </button>
        <button onClick={() => save(true)} disabled={busy || !project} title="Ctrl+Shift+S">
          Salvar como…
        </button>
        <button onClick={closeProject} disabled={busy || !project}>
          Fechar
        </button>
        <span className="spacer" />
        {editor && (
          <span className="project-title" data-testid="project-title">
            {editor.fileName ?? 'Não salvo'}
            {dirty ? ' • alterado' : ''}
          </span>
        )}
      </header>

      <p
        className={`notice ${notice?.kind ?? ''}`}
        role="status"
        aria-live="polite"
        data-testid="notice"
      >
        {notice?.text ?? ''}
      </p>

      {!editor || !project ? (
        <main className="empty">
          <h1>Bem-vindo ao CLARO Cut</h1>
          <p>Crie um projeto novo ou abra um projeto salvo para começar.</p>
        </main>
      ) : (
        <main className="editor">
          <MediaPanel
            assets={project.assets}
            busy={busy}
            onImport={importMedia}
            onInsert={insertAtTrackEnd}
            onDragStart={libraryDrag.begin}
          />

          <Monitor project={project} controller={controller} sequenceUs={sequenceUs} />

          <div className="editbar" role="toolbar" aria-label="Ferramentas de edição">
            <button onClick={split} disabled={!selected} title="S" data-testid="split">
              Dividir no playhead
            </button>
            <button onClick={remove} disabled={!selected} title="Delete">
              Remover clipe
            </button>
            <button
              onClick={() => undoEdit()}
              disabled={!undoAvailable(editor)}
              title="Ctrl+Z"
              data-testid="undo"
            >
              Desfazer
            </button>
            <button
              onClick={() => redoEdit()}
              disabled={!redoAvailable(editor)}
              title="Ctrl+Y"
              data-testid="redo"
            >
              Refazer
            </button>
            <span className="separator" />
            <button onClick={() => zoom(1 / 1.5)} aria-label="Diminuir zoom">
              −
            </button>
            <button onClick={() => zoom(1.5)} aria-label="Aumentar zoom">
              +
            </button>
            <button onClick={fitZoom} disabled={sequenceUs === 0}>
              Ajustar
            </button>
            <span className="clip-info" data-testid="clip-info">
              {selected
                ? `${selectedAsset ? fileNameOf(selectedAsset.path) : 'Clipe'} · início ${formatTimecode(
                    selected.timelineStartUs,
                    project.fps,
                  )} · duração ${formatUs(clipTimelineDurationUs(selected))} · origem ${formatUs(
                    selected.sourceInUs,
                  )}–${formatUs(selected.sourceOutUs)}${
                    selectedAsset ? ` de ${formatUs(selectedAsset.durationUs)}` : ''
                  }`
                : 'Nenhum clipe selecionado'}
            </span>
          </div>

          <Timeline
            project={project}
            scale={scale}
            selectedClipId={selected?.id ?? null}
            controller={controller}
            thumbs={thumbs}
            externalGhost={libraryDrag.ghost}
            apiRef={timelineApi}
            onSelect={(clipId) => dispatch({ type: 'select', clipId })}
            onEdit={onTimelineEdit}
            onViewportWidth={onViewportWidth}
          />
        </main>
      )}
      {libraryDrag.floating && (
        <div
          className={`drag-floating ${libraryDrag.floating.reason ? 'invalid' : ''}`}
          style={{
            left: `${libraryDrag.floating.x + 14}px`,
            top: `${libraryDrag.floating.y + 14}px`,
          }}
          data-testid="drag-floating"
          aria-live="polite"
        >
          {libraryDrag.floating.label}
          <small>
            {libraryDrag.floating.reason ??
              (libraryDrag.floating.overTimeline
                ? 'Solte para inserir · Esc cancela'
                : 'Arraste até uma faixa · Esc cancela')}
          </small>
        </div>
      )}
    </div>
  );
}
