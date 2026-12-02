import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type SyntheticEvent,
} from 'react';
import { anyGuide, guideGeometry, NO_GUIDES } from '../../domain/guides';
import { resolveLayers } from '../../domain/preview';
import type { Project } from '../../domain/project';
import { formatTimecode } from '../../domain/time';
import type { CanvasSize, ClipTransform } from '../../domain/transform';
import {
  AUX_VOICE,
  MAX_PREVIEW_LAYERS,
  type PlaybackController,
} from '../playback/playback-controller';
import { usePlayback } from '../playback/usePlayback';
import type { CaptionStyle } from '../../domain/speech';
import type { GuidePrefs } from '../workspace/workspace-prefs';
import { CaptionOverlay } from './CaptionOverlay';
import { FullscreenIcon, GridIcon } from './Icons';
import { MasterMeter } from './Meters';
import { PopupMenu, type MenuAnchor } from './PopupMenu';
import { TransformGizmo } from './TransformGizmo';

interface MonitorProps {
  project: Project;
  controller: PlaybackController;
  sequenceUs: number;
  selectedClipId: string | null;
  onTransformActive(clipId: string | null): void;
  onTransformCommit(clipId: string, transform: ClipTransform): void;
  guides: GuidePrefs;
  onGuidesChange(guides: GuidePrefs): void;
  fullscreen: boolean;
  onFullscreenChange(fullscreen: boolean): void;
  selectedCaptionId: string | null;
  onSelectCaption(id: string): void;
  onCaptionStyle(id: string, change: Partial<CaptionStyle>): void;
  onCaptionText(id: string, text: string): void;
}

const CONTROLS_IDLE_MS = 2500;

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

/**
 * Superfície de imagem de uma faixa: elemento sem estado próprio. Fonte, tempo, seek,
 * visibilidade e empilhamento são definidos só pelo controlador (D-080).
 */
function VideoSurface({
  trackId,
  slot,
  controller,
  onMeasure,
}: {
  trackId: string;
  slot: 0 | 1;
  controller: PlaybackController;
  onMeasure(trackId: string, slot: 0 | 1, e: SyntheticEvent<HTMLVideoElement>): void;
}) {
  const attach = useCallback(
    (el: HTMLVideoElement | null) => controller.attachSurface(trackId, el, slot),
    [controller, trackId, slot],
  );
  return (
    <div className="track-side">
      <video
        ref={attach}
        preload="auto"
        muted
        playsInline
        onLoadedMetadata={(e) => onMeasure(trackId, slot, e)}
        onResize={(e) => onMeasure(trackId, slot, e)}
      />
    </div>
  );
}

/**
 * Grupo isolado de uma faixa de vídeo (CARTA 008): dois lados (para transições) e a cor
 * sólida dos mergulhos. Os lados se somam dentro do grupo; o grupo se compõe sobre as
 * faixas de baixo. Estilos e empilhamento vêm só do controlador.
 */
function TrackLayer({
  trackId,
  controller,
  onMeasure,
}: {
  trackId: string;
  controller: PlaybackController;
  onMeasure(trackId: string, slot: 0 | 1, e: SyntheticEvent<HTMLVideoElement>): void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dipRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const dip = dipRef.current;
    if (root && dip) controller.attachTrackLayer(trackId, { root, dip });
    return () => controller.attachTrackLayer(trackId, null);
  }, [controller, trackId]);
  return (
    <div className="track-layer" ref={rootRef}>
      <VideoSurface trackId={trackId} slot={0} controller={controller} onMeasure={onMeasure} />
      <VideoSurface trackId={trackId} slot={1} controller={controller} onMeasure={onMeasure} />
      <div className="track-dip" ref={dipRef} aria-hidden="true" />
    </div>
  );
}

/** Guias da composição (T16): só interface, sobre o canvas e em coordenadas lógicas. */
function CompositionGuides({ canvas, guides }: { canvas: CanvasSize; guides: GuidePrefs }) {
  const { lines, safeArea } = guideGeometry(canvas, guides);
  return (
    <svg
      className="guides"
      viewBox={`0 0 ${canvas.width} ${canvas.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="composition-guides"
    >
      {lines.map((l) => (
        <line key={`${l.x1}-${l.y1}-${l.x2}-${l.y2}`} {...l} vectorEffect="non-scaling-stroke" />
      ))}
      {safeArea && <rect {...safeArea} vectorEffect="non-scaling-stroke" data-guide="safe-area" />}
    </svg>
  );
}

/** Controles discretos da tela cheia (T19): somem parados e voltam com mouse ou teclado. */
function FullscreenControls({
  project,
  controller,
  sequenceUs,
  onExit,
}: {
  project: Project;
  controller: PlaybackController;
  sequenceUs: number;
  onExit(): void;
}) {
  const { timeUs, playing } = usePlayback(controller);
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), CONTROLS_IDLE_MS);
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);
  return (
    <div
      className={`fs-controls ${awake || !playing ? '' : 'idle'}`}
      role="group"
      aria-label="Controles da tela cheia"
      data-testid="fullscreen-controls"
    >
      <button
        className="play"
        onClick={() => controller.toggle()}
        aria-label={playing ? 'Pausar' : 'Reproduzir'}
        data-testid="fs-play-toggle"
      >
        {playing ? '⏸' : '▶'}
      </button>
      <span className="timecode" data-testid="fs-timecode">
        {formatTimecode(timeUs, project.fps)}
      </span>
      <input
        type="range"
        min={0}
        max={sequenceUs}
        value={Math.min(timeUs, sequenceUs)}
        aria-label="Posição na sequência"
        data-testid="fs-seek"
        onChange={(e) => {
          controller.pause();
          controller.seek(Number(e.currentTarget.value));
        }}
      />
      <span className="hint">{formatTimecode(sequenceUs, project.fps)}</span>
      <button onClick={onExit} data-testid="fullscreen-exit" title="Sair da tela cheia (Esc)">
        <FullscreenIcon exit />
        Sair
      </button>
    </div>
  );
}

export function Monitor({
  project,
  controller,
  sequenceUs,
  selectedClipId,
  onTransformActive,
  onTransformCommit,
  guides,
  onGuidesChange,
  fullscreen,
  onFullscreenChange,
  selectedCaptionId,
  onSelectCaption,
  onCaptionStyle,
  onCaptionText,
}: MonitorProps) {
  const { timeUs, playing, status, message, omittedLayers } = usePlayback(controller);
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [guidesMenu, setGuidesMenu] = useState<MenuAnchor | null>(null);
  const closeGuidesMenu = useCallback(() => setGuidesMenu(null), []);
  const nativeFullscreen = useRef(false);
  const [decoded, setDecoded] = useState<Readonly<Record<string, number>>>({});
  const overlay = message ?? OVERLAY[status] ?? null;
  const empty = sequenceUs === 0;
  const canvas: CanvasSize = { width: project.width, height: project.height };

  // Tela cheia do MONITOR, não da janela: o estado do App manda; a Fullscreen API é o
  // melhor caso. Se ela falhar, a classe `fullscreen` ainda cobre a janela (T18).
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (fullscreen && document.fullscreenElement !== el) {
      void el.requestFullscreen?.().catch(() => undefined);
    } else if (!fullscreen && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, [fullscreen]);
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) {
        nativeFullscreen.current = true;
      } else if (nativeFullscreen.current) {
        // Saída pelo próprio sistema (Esc nativo).
        nativeFullscreen.current = false;
        onFullscreenChange(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [onFullscreenChange]);

  // Controles só com a imagem parada: reproduzir nunca inicia uma transformação.
  // Vale para qualquer camada ativa, mesmo encoberta: o clipe é escolhido na timeline.
  const selectedLayer = resolveLayers(project, timeUs).find((l) => l.clip.id === selectedClipId);
  const editable =
    !playing && !fullscreen && status === 'clip' && !selectedLayer?.track.locked
      ? selectedLayer
      : undefined;
  // O elemento decodificado já resolve SAR e rotação; o FFprobe é a alternativa até lá.
  const measure = useCallback(
    (trackId: string, slot: 0 | 1, e: SyntheticEvent<HTMLVideoElement>) => {
      const { videoWidth, videoHeight } = e.currentTarget;
      const assetId = controller.assetOnSurface(trackId, slot);
      if (!assetId || videoWidth <= 0 || videoHeight <= 0) return;
      const aspect = videoWidth / videoHeight;
      setDecoded((d) => (d[assetId] === aspect ? d : { ...d, [assetId]: aspect }));
    },
    [controller],
  );
  const aspect =
    editable &&
    (decoded[editable.asset.id] ??
      (editable.asset.width ?? project.width) / (editable.asset.height ?? project.height));

  const toggleGuide = (key: 'thirds' | 'centerHorizontal' | 'centerVertical' | 'safeArea') => {
    const next = { ...guides, [key]: !guides[key] };
    onGuidesChange({ ...next, visible: anyGuide(next) });
  };
  const showGuides = guides.visible && !fullscreen && anyGuide(guides);

  return (
    <section
      ref={rootRef}
      className={`monitor ${fullscreen ? 'fullscreen' : ''}`}
      aria-label="Pré-visualização"
    >
      <div className="screen">
        <div
          className="canvas"
          ref={canvasRef}
          data-testid="monitor-canvas"
          data-width={project.width}
          data-height={project.height}
          style={{ '--canvas-w': project.width, '--canvas-h': project.height } as CSSProperties}
        >
          <div className="canvas-image">
            {project.tracks
              .filter((track) => track.kind === 'video')
              .map((track) => (
                <TrackLayer
                  key={track.id}
                  trackId={track.id}
                  controller={controller}
                  onMeasure={measure}
                />
              ))}
          </div>
          {showGuides && <CompositionGuides canvas={canvas} guides={guides} />}
          {editable && aspect && (
            <TransformGizmo
              clip={editable.clip}
              aspect={aspect}
              canvas={canvas}
              canvasRef={canvasRef}
              controller={controller}
              onActive={onTransformActive}
              onCommit={onTransformCommit}
            />
          )}
          <CaptionOverlay
            project={project}
            timeUs={timeUs}
            selectedId={selectedCaptionId}
            editable={!fullscreen && !playing}
            canvasRef={canvasRef}
            onSelect={onSelectCaption}
            onStyle={onCaptionStyle}
            onText={onCaptionText}
          />
        </div>
        {project.tracks.map((track) => (
          <AudioOutput
            key={track.id}
            trackId={track.id}
            name={track.name}
            controller={controller}
          />
        ))}
        {/* Segunda voz das faixas de vídeo: o lado que entra numa transição (D-101). */}
        {project.tracks
          .filter((track) => track.kind === 'video')
          .map((track) => (
            <AudioOutput
              key={`${track.id}${AUX_VOICE}`}
              trackId={`${track.id}${AUX_VOICE}`}
              name={`${track.name}-b`}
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
        {omittedLayers > 0 && (
          <span className="layer-limit" role="status" data-testid="layer-limit">
            Prévia com {MAX_PREVIEW_LAYERS} camadas; a exportação inclui todas.
          </span>
        )}
        {fullscreen && (
          <FullscreenControls
            project={project}
            controller={controller}
            sequenceUs={sequenceUs}
            onExit={() => onFullscreenChange(false)}
          />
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
        <button
          className={showGuides ? 'on' : ''}
          aria-haspopup="menu"
          aria-expanded={guidesMenu !== null}
          aria-label="Guias de composição"
          title="Guias de composição (G alterna). Não aparecem no vídeo exportado."
          data-testid="guides-open"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setGuidesMenu((open) => (open ? null : { left: r.left, top: r.top, bottom: r.bottom }));
          }}
        >
          <GridIcon />
        </button>
        <button
          onClick={() => onFullscreenChange(true)}
          disabled={empty}
          aria-label="Tela cheia"
          title="Tela cheia (F)"
          data-testid="fullscreen-open"
        >
          <FullscreenIcon exit={false} />
        </button>
        {guidesMenu && (
          <PopupMenu
            anchor={guidesMenu}
            label="Guias de composição"
            onClose={closeGuidesMenu}
            items={[
              {
                label: 'Mostrar guias',
                checked: guides.visible,
                testId: 'guides-visible',
                onSelect: () => onGuidesChange({ ...guides, visible: !guides.visible }),
              },
              {
                label: 'Grade de terços',
                checked: guides.thirds,
                separatorBefore: true,
                testId: 'guide-thirds',
                onSelect: () => toggleGuide('thirds'),
              },
              {
                label: 'Linha central horizontal',
                checked: guides.centerHorizontal,
                testId: 'guide-center-h',
                onSelect: () => toggleGuide('centerHorizontal'),
              },
              {
                label: 'Linha central vertical',
                checked: guides.centerVertical,
                testId: 'guide-center-v',
                onSelect: () => toggleGuide('centerVertical'),
              },
              {
                label: 'Margem segura',
                checked: guides.safeArea,
                testId: 'guide-safe',
                onSelect: () => toggleGuide('safeArea'),
              },
              {
                label: 'Nenhuma guia',
                separatorBefore: true,
                testId: 'guides-none',
                onSelect: () => onGuidesChange({ ...guides, ...NO_GUIDES, visible: false }),
              },
            ]}
          />
        )}
      </div>
    </section>
  );
}
