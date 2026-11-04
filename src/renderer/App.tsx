import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  removeClip,
  sequenceDurationUs,
  setClipSpeed,
  setTrackMuted,
  setTrackVolume,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from '../domain/edit';
import {
  addAsset,
  clipTimelineDurationUs,
  clipTimelineEndUs,
  createProject,
  randomId,
  SPEED_PRESETS,
  type MediaAsset,
  type Project,
} from '../domain/project';
import { formatTimecode, formatUs, US_PER_SECOND } from '../domain/time';
import { clampZoom, DEFAULT_PX_PER_SECOND, type TimelineScale } from '../domain/timeline-scale';
import {
  insertWithPlacement,
  moveWithPlacement,
  planPlacement,
  type Placement,
} from '../domain/placement';
import { relinkAsset } from '../domain/relink';
import { addTrack, clipsInTrack, moveTrack, removeTrack, renameTrack } from '../domain/tracks';
import { snapToFrame } from '../domain/time';
import { mediaAssetFromProbe } from '../shared/media';
import { fileNameOf } from '../shared/paths';
import type { OpenProjectResult } from '../shared/ipc';
import type { Result } from '../shared/result';
import { ExportDialog, useExportStatus } from './components/ExportDialog';
import { Home } from './components/Home';
import { ShortcutsHelp } from './components/ShortcutsHelp';
import { useExternalDrop, type ExternalDropTarget } from './library/useExternalDrop';
import { Monitor } from './components/Monitor';
import { isActive } from '../shared/export';
import { MediaPanel } from './library/MediaPanel';
import { useLibraryDrag } from './library/useLibraryDrag';
import { ThumbnailStore } from './thumbnails/thumbnail-store';
import { Timeline } from './timeline/Timeline';
import type { TrackAudioHandlers, TrackHandlers } from './timeline/TrackHeader';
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
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [homeRefresh, setHomeRefresh] = useState(0);
  const exportStatus = useExportStatus();
  const exporting = isActive(exportStatus.state);
  const [notice, setNotice] = useState<Notice>(null);
  const [scale, setScale] = useState<TimelineScale>({ pxPerSecond: DEFAULT_PX_PER_SECOND });
  const viewportPx = useRef(800);

  const controller = useMemo(
    () =>
      new PlaybackController(async (asset) => {
        const result = await window.claro.resolveMediaUrl(asset.path);
        return result.ok
          ? { url: result.value.url }
          : { error: result.error.message, code: result.error.code };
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
    info('Projeto 1920×1080 criado. Arraste uma mídia para a timeline ou adicione faixas.');
  };

  const closeProject = () => {
    if (!confirmDiscard()) return;
    dispatch({ type: 'close' });
    setNotice(null);
    setHomeRefresh((n) => n + 1);
  };

  /** Carrega um projeto aberto (diálogo ou recentes) sem alterá-lo (CARTA 005.1, R1). */
  const loadOpened = (value: OpenProjectResult) => {
    const { project: opened, fileName, missingAssetIds } = value;
    dispatch({ type: 'load', project: opened, fileName });
    controller.seek(0);
    if (missingAssetIds.length > 0) {
      error(
        `${missingAssetIds.length} mídia(s) ausente(s) no disco. Os clipes foram mantidos e aparecem como indisponíveis.`,
      );
    } else {
      info(`Projeto "${fileName}" aberto.`);
    }
  };

  const openRecent = (id: string) =>
    run(async () => {
      if (!confirmDiscard()) return;
      const result = await window.claro.recentOpen(id);
      if (!result.ok) {
        error(result.error.message);
        setHomeRefresh((n) => n + 1);
        return;
      }
      loadOpened(result.value);
    });

  const openProject = () =>
    run(async () => {
      if (!confirmDiscard()) return;
      const result = await window.claro.openProject();
      if (!result.ok) return error(result.error.message);
      if (!result.value) return;
      loadOpened(result.value);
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

  const placedMessage = (
    asset: MediaAsset,
    p: Project,
    trackId: string,
    created: boolean,
    startUs: number,
  ) => {
    const name = p.tracks.find((t) => t.id === trackId)?.name ?? '';
    return `"${fileNameOf(asset.path)}" inserido em "${name}"${created ? ' (nova faixa)' : ''} em ${formatTimecode(startUs, p.fps)}.`;
  };

  /**
   * Alternativa ao arraste: mídia inteira no fim da primeira faixa compatível (D-018);
   * sem faixa compatível, cria uma na mesma operação (D-054).
   */
  const insertAtTrackEnd = (assetId: string) => {
    if (!project) return;
    const asset = project.assets.find((a) => a.id === assetId);
    if (!asset) return;
    const track = project.tracks
      .filter((t) => t.kind === asset.kind)
      .sort((a, b) => a.order - b.order)[0];
    const startUs = track
      ? project.clips
          .filter((c) => c.trackId === track.id)
          .reduce((max, c) => Math.max(max, clipTimelineEndUs(c)), 0)
      : 0;
    const placement: Placement = track
      ? { kind: 'existing', trackId: track.id, redirected: false }
      : planPlacement(project, {
          mediaKind: asset.kind,
          startUs,
          durationUs: asset.durationUs,
          desiredTrackId: null,
        });
    const clipId = randomId();
    const result = insertWithPlacement(project, { assetId, startUs, clipId }, placement);
    if (!result.ok) return apply(result, null);
    apply(
      { ok: true, value: result.value.project },
      placedMessage(
        asset,
        result.value.project,
        result.value.trackId,
        result.value.created,
        startUs,
      ),
      clipId,
    );
  };

  const insertAt = (asset: MediaAsset, placement: Placement, startUs: number) => {
    if (!project) return;
    const clipId = randomId();
    const result = insertWithPlacement(project, { assetId: asset.id, startUs, clipId }, placement);
    if (!result.ok) return apply(result, null);
    apply(
      { ok: true, value: result.value.project },
      placedMessage(
        asset,
        result.value.project,
        result.value.trackId,
        result.value.created,
        startUs,
      ),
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

  /**
   * Arquivos soltos do Windows (D-059): importa os válidos (reaproveita mídia já presente
   * pelo mesmo caminho) e, se soltos sobre a timeline, insere em sequência a partir do
   * ponto do drop. Importações + inserções = UMA entrada no histórico.
   */
  const importDropped = (files: File[], at: ExternalDropTarget) =>
    run(async () => {
      if (!project) {
        error('Crie ou abra um projeto para importar arquivos.');
        return;
      }
      info(`Analisando ${files.length} arquivo(s)…`);
      const result = await window.claro.importDroppedFiles(files);
      if (!result.ok) return error(result.error.message);
      let p = project;
      const imported: MediaAsset[] = [];
      const failures: string[] = [];
      let reused = 0;
      for (const item of result.value) {
        if ('error' in item) {
          failures.push(`${item.fileName} (${item.error})`);
          continue;
        }
        const existing = p.assets.find((a) => a.path === item.path);
        if (existing) {
          reused += 1;
          imported.push(existing);
          continue;
        }
        const asset = mediaAssetFromProbe(randomId(), item.path, item.probed);
        const added = addAsset(p, asset);
        if (!added.ok) {
          failures.push(`${item.fileName} (${added.error.message})`);
          continue;
        }
        p = added.value;
        imported.push(asset);
      }
      const hit = timelineApi.current?.hitTest(at.clientX, at.clientY) ?? null;
      let inserted = 0;
      if (hit && imported.length > 0) {
        let startUs = snapToFrame(hit.timeUs, p.fps);
        let desired = hit.trackId;
        for (const asset of imported.filter((a) => a.status === 'ready')) {
          const placement = planPlacement(p, {
            mediaKind: asset.kind,
            startUs,
            durationUs: asset.durationUs,
            desiredTrackId:
              desired !== null && p.tracks.find((t) => t.id === desired)?.kind === asset.kind
                ? desired
                : null,
          });
          const r = insertWithPlacement(p, { assetId: asset.id, startUs }, placement);
          if (!r.ok) {
            failures.push(`${fileNameOf(asset.path)} (${r.error.message})`);
            continue;
          }
          p = r.value.project;
          desired = r.value.trackId;
          startUs += clipTimelineDurationUs(p.clips[p.clips.length - 1]!);
          inserted += 1;
        }
      }
      if (p !== project) dispatch({ type: 'apply', project: p });
      const newCount = imported.length - reused;
      const parts = [
        newCount > 0 ? `${newCount} importado(s)` : null,
        reused > 0 ? `${reused} já estava(m) na biblioteca` : null,
        inserted > 0 ? `${inserted} inserido(s) na timeline` : null,
      ].filter(Boolean);
      const summary = parts.length > 0 ? `${parts.join('; ')}.` : 'Nada importado.';
      if (failures.length > 0) error(`${summary} Não importados: ${failures.join('; ')}.`);
      else info(summary);
    });
  const externalDrop = useExternalDrop(importDropped);

  const split = () => {
    if (!project) return;
    if (!selected) return error('Selecione um clipe para dividir.');
    const t = controller.getSnapshot().timeUs;
    controller.pause();
    apply(splitClip(project, selected.id, t), 'Clipe dividido no playhead.');
  };

  const changeSpeed = (speed: number) => {
    if (!project || !selected) return;
    apply(
      setClipSpeed(project, selected.id, speed),
      `Velocidade ${String(speed).replace('.', ',')}x aplicada.`,
    );
  };

  /** Religar mídia ausente (D-038): diálogo nativo → FFprobe → validação → troca. */
  const relink = (assetId: string) =>
    run(async () => {
      if (!project) return;
      const asset = project.assets.find((a) => a.id === assetId);
      if (!asset) return;
      const chosen = await window.claro.openMedia('relink');
      if (!chosen.ok) return error(chosen.error.message);
      if (!chosen.value) return;
      const { path } = chosen.value;
      const probed = await window.claro.probeMedia(path);
      if (!probed.ok) return error(`Não religado: ${probed.error.message}`);
      const result = relinkAsset(project, assetId, path, probed.value);
      if (!result.ok) return error(`Não religado: ${result.error.message}`);
      apply(
        result,
        `"${fileNameOf(asset.path)}" religada a "${fileNameOf(path)}". Os clipes foram preservados.`,
      );
    });

  // Volume/mute por faixa: handlers estáveis (cabeçalhos memoizados) com projeto atual via ref.
  const latestProject = useRef(project);
  const latestApply = useRef(apply);
  useEffect(() => {
    latestProject.current = project;
    latestApply.current = apply;
  });
  const audioHandlers: TrackAudioHandlers = useMemo(
    () => ({
      onToggleMute(trackId) {
        const p = latestProject.current;
        const track = p?.tracks.find((t) => t.id === trackId);
        if (!p || !track) return;
        latestApply.current(setTrackMuted(p, trackId, !track.muted), null);
      },
      onVolumePreview(trackId, volume) {
        controller.previewTrackVolume(trackId, volume);
      },
      onVolumeCommit(trackId, volume) {
        const p = latestProject.current;
        if (p) latestApply.current(setTrackVolume(p, trackId, volume), null);
      },
    }),
    [controller],
  );

  const trackHandlers: TrackHandlers = useMemo(
    () => ({
      onAdd(kind) {
        const p = latestProject.current;
        if (!p) return;
        const r = addTrack(p, kind);
        if (!r.ok) return latestApply.current(r, null);
        const name = r.value.project.tracks.find((t) => t.id === r.value.trackId)?.name;
        latestApply.current({ ok: true, value: r.value.project }, `Faixa "${name}" criada.`);
      },
      onRename(trackId, name) {
        const p = latestProject.current;
        if (!p) return null;
        const r = renameTrack(p, trackId, name);
        if (!r.ok) return r.error.code === 'EDIT_NOOP' ? null : r.error.message;
        latestApply.current(r, null);
        return null;
      },
      onMove(trackId, direction) {
        const p = latestProject.current;
        if (p) latestApply.current(moveTrack(p, trackId, direction), null);
      },
      onRemove(trackId) {
        const p = latestProject.current;
        const track = p?.tracks.find((t) => t.id === trackId);
        if (!p || !track) return;
        const count = clipsInTrack(p, trackId);
        if (
          count > 0 &&
          !window.confirm(
            `Remover a faixa "${track.name}" e ${count} clipe(s) dela da timeline?\n` +
              'As mídias continuam na biblioteca e os arquivos originais não são alterados. ' +
              'Você pode desfazer com Ctrl+Z.',
          )
        ) {
          return;
        }
        latestApply.current(
          removeTrack(p, trackId),
          `Faixa "${track.name}" removida${count > 0 ? ` com ${count} clipe(s)` : ''} (Ctrl+Z desfaz).`,
          null,
        );
      },
    }),
    [],
  );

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
      const r = moveWithPlacement(project, edit.clipId, edit.startUs, edit.placement);
      if (!r.ok) return apply(r, null);
      apply(
        { ok: true, value: r.value.project },
        r.value.created
          ? `Espaço ocupado: clipe movido para a nova faixa "${r.value.project.tracks.find((t) => t.id === r.value.trackId)?.name}".`
          : null,
      );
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
    // Com o diálogo de exportação aberto, atalhos da timeline não agem por trás dele.
    if (e.key === 'F1' || (e.key === '?' && !isTextEntry(e.target))) {
      e.preventDefault();
      setHelpOpen(true);
      return;
    }
    if (!project || busy || exportOpen || helpOpen || isTextEntry(e.target)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      redoEdit();
    } else if (ctrl && key === 'z') {
      e.preventDefault();
      undoEdit();
    } else if (ctrl && key === 's') {
      // Ctrl+S continua sendo Salvar; dividir é Ctrl+B (D-056, sem conflito).
      e.preventDefault();
      save(e.shiftKey);
    } else if (ctrl && key === 'b') {
      e.preventDefault();
      split();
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
        <button onClick={closeProject} disabled={busy || !project || exporting}>
          Fechar
        </button>
        <button
          className="primary"
          onClick={() => {
            controller.pause();
            setExportOpen(true);
          }}
          disabled={busy || !project}
          data-testid="export-open"
        >
          {exporting && exportStatus.percent !== null
            ? `Exportando ${Math.floor(exportStatus.percent)}%`
            : exporting
              ? 'Exportando…'
              : 'Exportar vídeo'}
        </button>
        <span className="spacer" />
        <button
          onClick={() => setHelpOpen(true)}
          title="Atalhos (F1)"
          aria-label="Atalhos de teclado"
          data-testid="help-open"
        >
          ?
        </button>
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
        <Home
          busy={busy}
          onNew={newProject}
          onOpen={openProject}
          onOpenRecent={openRecent}
          refreshKey={homeRefresh}
        />
      ) : (
        <main className="editor">
          <MediaPanel
            assets={project.assets}
            busy={busy}
            onImport={importMedia}
            onInsert={insertAtTrackEnd}
            onRelink={relink}
            onDragStart={libraryDrag.begin}
          />

          <Monitor project={project} controller={controller} sequenceUs={sequenceUs} />

          <div className="editbar" role="toolbar" aria-label="Ferramentas de edição">
            <button onClick={split} disabled={!selected} title="Ctrl+B (ou S)" data-testid="split">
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
            <span className="separator" />
            <label className="speed-control">
              Velocidade
              <select
                value={selected ? String(selected.speed) : ''}
                disabled={!selected}
                onChange={(e) => changeSpeed(Number(e.currentTarget.value))}
                data-testid="speed-select"
                aria-label="Velocidade do clipe selecionado"
              >
                {!selected && <option value="">—</option>}
                {selected && !(SPEED_PRESETS as readonly number[]).includes(selected.speed) && (
                  <option value={String(selected.speed)}>
                    {String(selected.speed).replace('.', ',')}x (personalizada)
                  </option>
                )}
                {SPEED_PRESETS.map((speed) => (
                  <option key={speed} value={String(speed)}>
                    {String(speed).replace('.', ',')}x
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => changeSpeed(1)}
              disabled={!selected || selected.speed === 1}
              data-testid="speed-reset"
              title="Voltar para 1x"
            >
              1x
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
                  }${selected.speed !== 1 ? ` · ${String(selected.speed).replace('.', ',')}x` : ''}`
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
            audioHandlers={audioHandlers}
            trackHandlers={trackHandlers}
            onZoom={(pxPerSecond) => setScale({ pxPerSecond })}
          />
        </main>
      )}
      {exportOpen && project && (
        <ExportDialog
          project={project}
          status={exportStatus}
          onClose={() => setExportOpen(false)}
        />
      )}
      {helpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} />}
      {externalDrop.active && (
        <div className="external-drop-overlay" data-testid="external-drop-overlay">
          <span>
            {project
              ? 'Solte para importar (sobre a timeline: importa e insere no ponto)'
              : 'Abra ou crie um projeto para importar arquivos'}
          </span>
        </div>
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
          {libraryDrag.floating.note && (
            <small className="drag-note">{libraryDrag.floating.note}</small>
          )}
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
