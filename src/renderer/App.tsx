import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  centerClip,
  removeClip,
  resetClipTransform,
  sequenceDurationUs,
  setClipSpeed,
  setClipTransform,
  setProjectFormat,
  setTrackHidden,
  setTrackLocked,
  setTrackMuted,
  setTrackVolume,
  splitClip,
  trimClipEnd,
  trimClipStart,
  type ProjectFormat,
} from '../domain/edit';
import { formatLabel } from '../domain/canvas';
import { setClipMatte, setMatteEnabled } from '../domain/background-removal';
import {
  addTitle,
  addTranscript,
  applyTextTemplate,
  captionsLinkedTo,
  editSegmentText,
  generateCaptions,
  mergeSegmentWithNext,
  promoteCaptionStyle,
  removeCaption,
  resetCaptionStyle,
  setCaptionStyle,
  setCaptionText,
  setCaptionTiming,
  setCaptionVisible,
  splitCaption,
  transcriptForClip,
  unlinkCaption,
} from '../domain/speech-ops';
import { closeGap, closeGapAllTracks, globalGapImpact } from '../domain/gaps';
import {
  addAsset,
  clipTimelineDurationUs,
  clipTimelineEndUs,
  createProject,
  randomId,
  type MediaAsset,
  type Project,
} from '../domain/project';
import { formatTimecode, formatUs, US_PER_SECOND } from '../domain/time';
import type { ClipTransform } from '../domain/transform';
import { clampZoom, DEFAULT_PX_PER_SECOND, type TimelineScale } from '../domain/timeline-scale';
import {
  insertWithPlacement,
  moveWithPlacement,
  planPlacement,
  type Placement,
} from '../domain/placement';
import { relinkAsset } from '../domain/relink';
import {
  addTrack,
  addTrackBeside,
  clipsInTrack,
  moveTrack,
  removeEmptyTracks,
  removeTrack,
  renameTrack,
} from '../domain/tracks';
import { snapToFrame } from '../domain/time';
import { mediaAssetFromProbe } from '../shared/media';
import { fileNameOf } from '../shared/paths';
import type { OpenProjectResult } from '../shared/ipc';
import type { Result } from '../shared/result';
import { ExportDialog, useExportStatus } from './components/ExportDialog';
import { CaptionPanel, type CaptionPanelHandlers } from './components/CaptionPanel';
import { PopupMenu, type MenuAnchor } from './components/PopupMenu';
import { TEXT_TEMPLATES, type TextTemplateId } from '../domain/speech';
import { MatteDialog } from './components/MatteDialog';
import { TranscriptPanel, type TranscriptHandlers } from './components/TranscriptPanel';
import { IDLE_TRANSCRIPTION, type TranscriptionStatus } from '../shared/transcription';
import { Home } from './components/Home';
import { ShortcutsHelp } from './components/ShortcutsHelp';
import { useExternalDrop, type ExternalDropTarget } from './library/useExternalDrop';
import { Monitor } from './components/Monitor';
import { ProjectFormatDialog } from './components/ProjectFormatDialog';
import { PropertiesPanel, type PropertiesHandlers } from './components/PropertiesPanel';
import {
  TransitionCatalog,
  TransitionProperties,
  type TransitionsHandlers,
} from './components/TransitionsPanel';
import { SlidersIcon, TextLinesIcon, TransitionIcon } from './components/Icons';
import type { TransitionMarkHandlers } from './timeline/TransitionMarks';
import {
  applyTransition,
  isBetweenKind,
  isEdgeKind,
  reconcileNotice,
  reconcileTransitionsReport,
  removeTransition,
  setTransitionDuration,
  setTransitionKind,
  targetFor,
  transitionLabel,
  transitionLimits,
  type ApplyTransitionInput,
  type TransitionKind,
} from '../domain/transitions';
import { isActive } from '../shared/export';
import { IDLE_MATTE_STATUS, type MatteStatus } from '../shared/matte';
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
  selectedCaption,
  selectedClip,
  selectedGap,
  selectedTransition,
  undoAvailable,
} from './editor/editor-state';
import { PlaybackController } from './playback/playback-controller';
import { fullscreenKeyAction } from './workspace/fullscreen-keys';
import {
  withAllTrackViews,
  withTrackView,
  type GuidePrefs,
  type TrackViewCommand,
  type WorkspacePrefs,
} from './workspace/workspace-prefs';
import { loadWorkspacePrefs, saveWorkspacePrefs } from './workspace/workspace-storage';

type Notice = { kind: 'info' | 'error'; text: string } | null;

const NO_TRACK_VIEWS: WorkspacePrefs['projects'][string] = {};

type SideTab = 'properties' | 'transitions' | 'transcript';
/** Abas do painel lateral: o item selecionado, a biblioteca de transições e a fala. */
const SIDE_TABS: { id: SideTab; label: string; Icon: () => React.JSX.Element }[] = [
  { id: 'properties', label: 'Propriedades', Icon: SlidersIcon },
  { id: 'transitions', label: 'Transições', Icon: TransitionIcon },
  { id: 'transcript', label: 'Transcrição', Icon: TextLinesIcon },
];

const isTextEntry = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function App() {
  const [editor, dispatch] = useReducer(editorReducer, null);
  const [busy, setBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [homeRefresh, setHomeRefresh] = useState(0);
  const [formatOpen, setFormatOpen] = useState(false);
  const [matteOpen, setMatteOpen] = useState(false);
  const [matteStatus, setMatteStatus] = useState<MatteStatus>(IDLE_MATTE_STATUS);
  useEffect(() => window.claro.onMatteStatus(setMatteStatus), []);
  const [sideTab, setSideTab] = useState<SideTab>('properties');
  /** Efeito sendo arrastado do painel de transições (mostra as junções livres). */
  const [transitionDrag, setTransitionDrag] = useState<TransitionKind | null>(null);
  const [textMenu, setTextMenu] = useState<MenuAnchor | null>(null);
  const closeTextMenu = useCallback(() => setTextMenu(null), []);
  const [transcriptionStatus, setTranscriptionStatus] =
    useState<TranscriptionStatus>(IDLE_TRANSCRIPTION);
  useEffect(() => window.claro.onTranscriptionStatus(setTranscriptionStatus), []);
  const [monitorFullscreen, setMonitorFullscreen] = useState(false);
  // Preferências locais: nunca entram no projeto, no histórico nem na exportação (D-074).
  const [prefs, setPrefs] = useState(loadWorkspacePrefs);
  useEffect(() => saveWorkspacePrefs(prefs), [prefs]);
  const [transformingClipId, setTransformingClipId] = useState<string | null>(null);
  const exportStatus = useExportStatus();
  const exporting = isActive(exportStatus.state);
  const [notice, setNotice] = useState<Notice>(null);
  const [scale, setScale] = useState<TimelineScale>({ pxPerSecond: DEFAULT_PX_PER_SECOND });
  const viewportPx = useRef(800);

  const controller = useMemo(
    () =>
      new PlaybackController(
        async (asset) => {
          const result = await window.claro.resolveMediaUrl(asset.path);
          return result.ok
            ? { url: result.value.url }
            : { error: result.error.message, code: result.error.code };
        },
        async (asset, matte) => {
          const result = await window.claro.matteUrl({
            resultId: matte.resultId,
            assetPath: asset.path,
          });
          return result.ok
            ? { url: result.value.url }
            : { error: result.error.message, code: result.error.code };
        },
      ),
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
  const gap = editor ? selectedGap(editor) : null;
  const caption = editor ? selectedCaption(editor) : undefined;
  const transition = editor ? selectedTransition(editor) : undefined;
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
    // Edição que removeu ou encurtou transições: aviso discreto, sem bloquear (R4). A conta
    // é a mesma que o reducer faz (pura), aqui só para o texto.
    const adjusted = project
      ? reconcileNotice(reconcileTransitionsReport(project, result.value))
      : null;
    dispatch({ type: 'apply', project: result.value, select });
    if (okText || adjusted) info([okText, adjusted].filter(Boolean).join(' '));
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
    info('Projeto criado. Arraste uma mídia para a timeline ou adicione faixas.');
  };

  const closeProject = () => {
    if (!confirmDiscard()) return;
    dispatch({ type: 'close' });
    setNotice(null);
    setHomeRefresh((n) => n + 1);
  };

  /** Carrega um projeto aberto (diálogo ou recentes) sem alterá-lo (CARTA 005.1, R1). */
  const loadOpened = (value: OpenProjectResult) => {
    const { project: opened, fileName, missingAssetIds, droppedTransitions } = value;
    dispatch({ type: 'load', project: opened, fileName });
    controller.seek(0);
    if (droppedTransitions > 0) {
      error(
        `${droppedTransitions} transição(ões) inválida(s) foram descartadas ao abrir; o restante do projeto está intacto.`,
      );
    } else if (missingAssetIds.length > 0) {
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
      .filter((t) => t.kind === asset.kind && !t.locked)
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
    if (caption) {
      apply(
        splitCaption(project, caption.id, controller.getSnapshot().timeUs),
        'Legenda dividida.',
      );
      return;
    }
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
      onAddBeside(trackId, side) {
        const p = latestProject.current;
        if (!p) return;
        const r = addTrackBeside(p, trackId, side);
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
          !track.locked &&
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
      onRemoveEmpty() {
        const p = latestProject.current;
        if (!p) return;
        const r = removeEmptyTracks(p);
        if (!r.ok) return latestApply.current(r, null);
        const { removed, keptLocked } = r.value;
        const kept = keptLocked > 0 ? ` ${keptLocked} bloqueada(s) mantida(s).` : '';
        latestApply.current(
          { ok: true, value: r.value.project },
          `${removed} faixa(s) vazia(s) removida(s) (Ctrl+Z desfaz).${kept}`,
        );
      },
      onToggleHidden(trackId) {
        const p = latestProject.current;
        const track = p?.tracks.find((t) => t.id === trackId);
        if (p && track) latestApply.current(setTrackHidden(p, trackId, !track.hidden), null);
      },
      onToggleLocked(trackId) {
        const p = latestProject.current;
        const track = p?.tracks.find((t) => t.id === trackId);
        if (p && track) latestApply.current(setTrackLocked(p, trackId, !track.locked), null);
      },
      onViewChange(trackId, change) {
        const p = latestProject.current;
        if (p) setPrefs((current) => withTrackView(current, p.id, trackId, change));
      },
    }),
    [],
  );

  const projectId = project?.id ?? null;
  const onTrackViewCommand = useCallback((command: TrackViewCommand) => {
    const p = latestProject.current;
    if (!p) return;
    const ids = p.tracks.map((t) => t.id);
    setPrefs((current) => withAllTrackViews(current, p.id, ids, command));
  }, []);
  const setGuides = useCallback(
    (guides: GuidePrefs) => setPrefs((current) => ({ ...current, guides })),
    [],
  );

  /** Formato da sequência (T13): uma entrada no histórico; a mensagem volta ao diálogo. */
  const applyFormat = (format: ProjectFormat) => {
    if (!project) return null;
    const result = setProjectFormat(project, format);
    if (!result.ok) return result.error.code === 'EDIT_NOOP' ? null : result.error.message;
    apply(result, `Formato alterado para ${formatLabel(format.width, format.height)}.`);
    return null;
  };

  const remove = () => {
    if (project && transition) {
      apply(removeTransition(project, transition.id), 'Transição removida (Ctrl+Z desfaz).');
      return;
    }
    if (project && caption) {
      apply(removeCaption(project, caption.id), 'Legenda excluída (Ctrl+Z desfaz).');
      return;
    }
    if (!project || !selected) return;
    apply(
      removeClip(project, selected.id),
      'Clipe removido da timeline (a mídia continua importada).',
      null,
    );
  };

  /** Fecha a lacuna selecionada; a operação global pede confirmação se move outras faixas. */
  const closeSelectedGap = (scope: 'track' | 'all') => {
    if (!project || !gap) return;
    const duration = formatUs(gap.durationUs);
    if (scope === 'track') {
      const name = project.tracks.find((t) => t.id === gap.trackId)?.name;
      apply(
        closeGap(project, gap.trackId, gap.startUs),
        `Lacuna de ${duration} fechada em "${name}".`,
      );
      return;
    }
    const impact = globalGapImpact(project, gap);
    if (
      impact.allowed &&
      impact.tracksMoved > 1 &&
      !window.confirm(
        `Fechar a lacuna de ${duration} em todas as faixas?\n` +
          `${impact.clipsMoved} clipe(s) em ${impact.tracksMoved} faixas serão movidos juntos, ` +
          'mantendo o sincronismo. Nenhum clipe é cortado. Você pode desfazer com Ctrl+Z.',
      )
    ) {
      return;
    }
    apply(
      closeGapAllTracks(project, gap.trackId, gap.startUs),
      `Lacuna de ${duration} fechada em todas as faixas.`,
    );
  };

  const properties: PropertiesHandlers = {
    onSpeed: changeSpeed,
    onTransform(change) {
      if (!project || !selected) return null;
      const result = setClipTransform(project, selected.id, change);
      if (!result.ok) return result.error.code === 'EDIT_NOOP' ? null : result.error.message;
      apply(result, null);
      return null;
    },
    onTransformPreview(transform) {
      if (selected) controller.previewTransform(selected.id, transform);
    },
    onCenter() {
      if (project && selected) apply(centerClip(project, selected.id), null);
    },
    onResetTransform() {
      if (project && selected) apply(resetClipTransform(project, selected.id), null);
    },
    onCloseGap: closeSelectedGap,
    onOpenMatte: () => setMatteOpen(true),
    onToggleMatte(enabled) {
      if (project && selected) apply(setMatteEnabled(project, selected.id, enabled), null);
    },
  };

  const captionHandlers: CaptionPanelHandlers = {
    onText(id, text) {
      if (project) apply(setCaptionText(project, id, text), null);
    },
    onStyle(id, change) {
      if (project) apply(setCaptionStyle(project, id, change), null);
    },
    onResetStyle(id) {
      if (project) apply(resetCaptionStyle(project, id), null);
    },
    onPromoteStyle(id) {
      if (project) apply(promoteCaptionStyle(project, id), 'Estilo padrão atualizado.');
    },
    onVisible(id, visible) {
      if (project) apply(setCaptionVisible(project, id, visible), null);
    },
    onUnlink(id) {
      if (project) apply(unlinkCaption(project, id), null);
    },
    onRemove(id) {
      if (project) apply(removeCaption(project, id), 'Excluído (Ctrl+Z desfaz).');
    },
    onTemplate(id, templateId) {
      if (project) apply(applyTextTemplate(project, id, templateId), null);
    },
  };

  /** Texto livre no playhead, já selecionado para editar (D-098). */
  const addText = (templateId: TextTemplateId) => {
    if (!project) return;
    const result = addTitle(project, templateId, controller.getSnapshot().timeUs);
    if (!result.ok) return apply(result, null);
    controller.pause();
    if (
      apply(
        { ok: true, value: result.value.project },
        'Texto adicionado: dê duplo clique nele no monitor para escrever.',
      )
    ) {
      dispatch({ type: 'selectCaption', captionId: result.value.id });
      setSideTab('properties');
    }
  };

  const startTranscription = async (language: string) => {
    if (!project || !selected) return;
    const clipId = selected.id;
    const existing = transcriptForClip(project, selected);
    if (
      existing?.segments.some((s) => s.edited) &&
      !window.confirm('Transcrever de novo substitui suas correções neste clipe. Continuar?')
    ) {
      return;
    }
    const result = await window.claro.transcribeStart({ project, clipId, language });
    if (!result.ok) {
      if (result.error.code !== 'TRANSCRIBE_CANCELED') error(result.error.message);
      return;
    }
    const current = latestProject.current;
    if (current) {
      latestApply.current(addTranscript(current, result.value, true), 'Transcrição concluída.');
    }
  };

  const transcriptHandlers: TranscriptHandlers = {
    onStart: (language) => void startTranscription(language),
    onCancel: () => void window.claro.transcribeCancel(),
    onEditSegment(transcriptId, segmentId, text) {
      if (project) apply(editSegmentText(project, transcriptId, segmentId, text), null);
    },
    onMerge(transcriptId, segmentId) {
      if (project) apply(mergeSegmentWithNext(project, transcriptId, segmentId), null);
    },
    onExportJson(transcriptId) {
      if (!project) return;
      void window.claro.transcriptExport({ project, transcriptId }).then((result) => {
        if (!result.ok) error(result.error.message);
        else if (result.value) info(`Transcrição exportada em "${result.value.fileName}".`);
      });
    },
    onGenerateCaptions(transcriptId) {
      if (!project || !selected) return;
      const count = captionsLinkedTo(project, selected.id, transcriptId);
      if (
        count > 0 &&
        !window.confirm(`Substituir as ${count} legendas já geradas deste clipe? Ctrl+Z desfaz.`)
      ) {
        return;
      }
      apply(generateCaptions(project, transcriptId, selected.id), 'Legendas geradas.');
    },
  };

  /** Processa fora da interface; o resultado entra no histórico só depois de conferido. */
  const startMatte = async () => {
    if (!project || !selected) return;
    const clipId = selected.id;
    const result = await window.claro.matteStart({ project, clipId });
    if (!result.ok) {
      if (result.error.code !== 'MATTE_CANCELED') error(result.error.message);
      return;
    }
    const current = latestProject.current;
    if (!current) return;
    if (latestApply.current(setClipMatte(current, clipId, result.value), 'Fundo removido.')) {
      setMatteOpen(false);
    }
  };

  /** Soltar a alça/imagem no monitor: uma única entrada no histórico (R6). */
  const commitTransform = (clipId: string, transform: ClipTransform) => {
    if (!project) return;
    const applied = apply(setClipTransform(project, clipId, transform), null);
    if (!applied) controller.previewTransform(clipId, null);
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
    // Tela cheia: lista fechada de ações, para nenhum atalho de edição disparar (T19).
    if (monitorFullscreen) {
      // Tab e Enter continuam navegando pelos controles da própria tela cheia.
      if (e.key === 'Tab' || e.key === 'Enter') return;
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      switch (fullscreenKeyAction(e)) {
        case 'exit':
          setMonitorFullscreen(false);
          break;
        case 'toggle-play':
          controller.toggle();
          break;
        case 'step-back':
        case 'step-forward':
          controller.step(dir);
          break;
        case 'second-back':
        case 'second-forward':
          controller.pause();
          controller.seek(controller.getSnapshot().timeUs + dir * US_PER_SECOND);
          break;
        case 'go-start':
          controller.seek(0);
          break;
        case 'go-end':
          controller.seek(sequenceUs);
          break;
        case 'ignore':
          break;
      }
      return;
    }
    // Com o diálogo de exportação aberto, atalhos da timeline não agem por trás dele.
    if (e.key === 'F1' || (e.key === '?' && !isTextEntry(e.target))) {
      e.preventDefault();
      setHelpOpen(true);
      return;
    }
    if (
      !project ||
      busy ||
      exportOpen ||
      helpOpen ||
      formatOpen ||
      matteOpen ||
      isTextEntry(e.target)
    ) {
      return;
    }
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
    } else if (key === 'g') {
      e.preventDefault();
      setGuides({ ...prefs.guides, visible: !prefs.guides.visible });
    } else if (key === 'f') {
      e.preventDefault();
      if (sequenceUs > 0) setMonitorFullscreen(true);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      // Regra por seleção (exclusiva): lacuna selecionada fecha; clipe selecionado sai.
      e.preventDefault();
      if (gap) closeSelectedGap('track');
      else remove();
    } else if (e.key === 'Escape') {
      dispatch({ type: 'select', clipId: null });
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

  // ---- transições (CARTA 008) ----
  const placeTransition = (
    kind: TransitionKind,
    at: { clipId: string; timeUs?: number } | { trackId: string; timeUs: number },
  ) => {
    if (!project) return;
    const target = targetFor(project, kind, at);
    if (!target.ok) {
      error(target.error.message);
      return;
    }
    addTransition(target.value);
  };
  /** Aplica e seleciona a transição criada (mostra as propriedades dela). */
  const addTransition = (input: ApplyTransitionInput) => {
    if (!project) return;
    const result = applyTransition(project, input);
    if (!apply(result, `"${transitionLabel(input.kind)}" aplicada. A duração do vídeo não mudou.`))
      return;
    const created =
      result.ok &&
      result.value.transitions.find(
        (t) => t.fromClipId === input.fromClipId && t.toClipId === input.toClipId,
      );
    if (created) selectTransitionMark(created.id);
  };
  /** Selecionar uma transição mostra as propriedades dela no painel lateral. */
  const selectTransitionMark = (id: string) => {
    dispatch({ type: 'selectTransition', transitionId: id });
    setSideTab('properties');
  };
  const transitionsHandlers: TransitionsHandlers = {
    onPick: (kind) => {
      if (!project) return;
      if (transition) {
        const compatible = isBetweenKind(transition.kind)
          ? isBetweenKind(kind)
          : transition.kind === kind;
        if (compatible) apply(setTransitionKind(project, transition.id, kind), null);
        else error('Para aplicar este efeito, selecione um clipe na timeline.');
        return;
      }
      if (!selected) {
        error('Selecione um clipe de vídeo na timeline.');
        return;
      }
      placeTransition(kind, { clipId: selected.id, timeUs: controller.getSnapshot().timeUs });
    },
    onKind: (id, kind) => {
      if (project) apply(setTransitionKind(project, id, kind), null);
    },
    onDuration: (id, durationUs) => {
      if (!project) return null;
      const result = setTransitionDuration(project, id, durationUs);
      if (!result.ok) return result.error.message;
      apply(result, null);
      return null;
    },
    onRemove: (id) => {
      if (project) apply(removeTransition(project, id), 'Transição removida (Ctrl+Z desfaz).');
    },
    onDragStart: (kind) => setTransitionDrag(kind),
    onDragEnd: () => setTransitionDrag(null),
  };
  // Marcas da timeline: objeto estável (linhas memorizadas), lendo sempre o estado atual.
  const markActions = useRef<TransitionMarkHandlers | null>(null);
  useEffect(() => {
    markActions.current = {
      onSelect: selectTransitionMark,
      onResize: (id, durationUs) => {
        if (project) apply(setTransitionDuration(project, id, durationUs), null);
      },
      limits: (id) => (project ? transitionLimits(project, id) : null),
      onAdd: (junction, kind) =>
        addTransition({ kind, fromClipId: junction.fromClipId, toClipId: junction.toClipId }),
    };
  });
  const markHandlers = useMemo<TransitionMarkHandlers>(
    () => ({
      onSelect: (id) => markActions.current?.onSelect(id),
      onResize: (id, durationUs) => markActions.current?.onResize(id, durationUs),
      limits: (id) => markActions.current?.limits(id) ?? null,
      onAdd: (junction, kind) => markActions.current?.onAdd(junction, kind),
    }),
    [],
  );
  const onTransitionDrop = (trackId: string, timeUs: number, kind: string) => {
    setTransitionDrag(null);
    if (!isBetweenKind(kind) && !isEdgeKind(kind)) return; // só o catálogo fechado
    placeTransition(kind, { trackId, timeUs });
  };
  const transitionLocked =
    !!transition &&
    !!project?.tracks.find(
      (t) =>
        t.id ===
        project.clips.find((c) => c.id === (transition.fromClipId ?? transition.toClipId))?.trackId,
    )?.locked;

  const selectedAsset = selected && project?.assets.find((a) => a.id === selected.assetId);
  const selectedLocked = project?.tracks.find((t) => t.id === selected?.trackId)?.locked ?? false;
  const showProperties = prefs.showProperties;
  const trackViews = (projectId && prefs.projects[projectId]) || NO_TRACK_VIEWS;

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
        {project && (
          <button
            onClick={() => setFormatOpen(true)}
            disabled={busy || exporting}
            title="Proporção, resolução e quadros por segundo da sequência"
            data-testid="format-open"
          >
            Formato: {formatLabel(project.width, project.height)}
          </button>
        )}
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
        <main className={`editor ${showProperties ? '' : 'no-properties'}`}>
          <MediaPanel
            assets={project.assets}
            busy={busy}
            onImport={importMedia}
            onInsert={insertAtTrackEnd}
            onRelink={relink}
            onDragStart={libraryDrag.begin}
          />

          <Monitor
            project={project}
            controller={controller}
            sequenceUs={sequenceUs}
            selectedClipId={selected?.id ?? null}
            onTransformActive={setTransformingClipId}
            onTransformCommit={commitTransform}
            guides={prefs.guides}
            onGuidesChange={setGuides}
            fullscreen={monitorFullscreen}
            onFullscreenChange={setMonitorFullscreen}
            selectedCaptionId={caption?.id ?? null}
            onSelectCaption={(captionId) => dispatch({ type: 'selectCaption', captionId })}
            onCaptionStyle={captionHandlers.onStyle}
            onCaptionText={captionHandlers.onText}
          />

          {showProperties && (
            <div className="side-panel">
              <div className="side-tabs" role="tablist" aria-label="Painel lateral">
                {SIDE_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={sideTab === tab.id}
                    data-testid={`tab-${tab.id}`}
                    title={tab.label}
                    onClick={() => setSideTab(tab.id)}
                  >
                    <tab.Icon />
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>
              <aside
                className="properties side-body"
                aria-label={SIDE_TABS.find((t) => t.id === sideTab)?.label}
              >
                {sideTab === 'transitions' ? (
                  <TransitionCatalog
                    transition={transition}
                    clip={selected}
                    handlers={transitionsHandlers}
                  />
                ) : sideTab === 'transcript' ? (
                  <TranscriptPanel
                    project={project}
                    clip={selected}
                    asset={selectedAsset}
                    status={transcriptionStatus}
                    controller={controller}
                    handlers={transcriptHandlers}
                  />
                ) : transition ? (
                  <TransitionProperties
                    key={transition.id}
                    project={project}
                    transition={transition}
                    locked={transitionLocked}
                    handlers={transitionsHandlers}
                  />
                ) : caption ? (
                  <CaptionPanel
                    key={`${caption.id}|${caption.text}`}
                    project={project}
                    caption={caption}
                    handlers={captionHandlers}
                  />
                ) : (
                  <PropertiesPanel
                    project={project}
                    clip={selected}
                    asset={selectedAsset}
                    gap={gap}
                    gapImpact={gap ? globalGapImpact(project, gap) : null}
                    locked={selectedLocked}
                    handlers={properties}
                  />
                )}
              </aside>
            </div>
          )}

          <div className="editbar" role="toolbar" aria-label="Ferramentas de edição">
            <button
              onClick={split}
              disabled={!selected && !caption}
              title="Ctrl+B (ou S)"
              data-testid="split"
            >
              Dividir no playhead
            </button>
            <button onClick={remove} disabled={!selected} title="Delete">
              Remover clipe
            </button>
            <button
              onClick={() => closeSelectedGap('track')}
              disabled={!gap}
              title="Selecione uma lacuna na timeline (Delete)"
              data-testid="gap-close-toolbar"
            >
              Fechar lacuna
            </button>
            <button
              aria-haspopup="menu"
              aria-expanded={textMenu !== null}
              title="Adicionar texto ou título a partir de um modelo"
              data-testid="add-text"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setTextMenu((open) =>
                  open ? null : { left: r.left, top: r.top, bottom: r.bottom },
                );
              }}
            >
              + Texto
            </button>
            {textMenu && (
              <PopupMenu
                anchor={textMenu}
                label="Modelos de texto"
                onClose={closeTextMenu}
                items={TEXT_TEMPLATES.map((t) => ({
                  label: t.label,
                  testId: `text-template-${t.id}`,
                  onSelect: () => addText(t.id),
                }))}
              />
            )}
            <span className="separator" />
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
            <span className="spacer" />
            <button
              onClick={() =>
                setPrefs((current) => ({ ...current, showProperties: !current.showProperties }))
              }
              aria-pressed={showProperties}
              data-testid="properties-toggle"
              title="Mostrar ou ocultar o painel de propriedades"
            >
              Propriedades
            </button>
          </div>

          <Timeline
            project={project}
            scale={scale}
            selectedClipId={selected?.id ?? null}
            selectedGap={gap}
            transformingClipId={transformingClipId}
            controller={controller}
            thumbs={thumbs}
            externalGhost={libraryDrag.ghost}
            apiRef={timelineApi}
            onSelect={(clipId) => dispatch({ type: 'select', clipId })}
            onSelectGap={(trackId, atUs) => dispatch({ type: 'selectGap', gap: { trackId, atUs } })}
            onCloseGap={() => closeSelectedGap('track')}
            onEdit={onTimelineEdit}
            onViewportWidth={onViewportWidth}
            audioHandlers={audioHandlers}
            trackHandlers={trackHandlers}
            onZoom={(pxPerSecond) => setScale({ pxPerSecond })}
            trackViews={trackViews}
            onTrackViewCommand={onTrackViewCommand}
            selectedCaptionId={caption?.id ?? null}
            onSelectCaption={(captionId) => dispatch({ type: 'selectCaption', captionId })}
            onCaptionTiming={(id, startUs, endUs) => {
              if (project) apply(setCaptionTiming(project, id, startUs, endUs), null);
            }}
            selectedTransitionId={transition?.id ?? null}
            transitionDragging={transitionDrag !== null}
            transitionHandlers={markHandlers}
            onTransitionDrop={onTransitionDrop}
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
      {matteOpen && project && selected && (
        <MatteDialog
          project={project}
          clip={selected}
          status={matteStatus}
          onStart={() => void startMatte()}
          onCancelJob={() => void window.claro.matteCancel()}
          onClose={() => setMatteOpen(false)}
        />
      )}
      {formatOpen && project && (
        <ProjectFormatDialog
          project={project}
          onApply={applyFormat}
          onClose={() => setFormatOpen(false)}
        />
      )}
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
