import { memo, useEffect, useRef, useState } from 'react';
import { MAX_VOLUME, MIN_VOLUME, type Track, type TrackKind } from '../../domain/project';
import { TrackMeter } from '../components/Meters';
import type { PlaybackController } from '../playback/playback-controller';

export interface TrackAudioHandlers {
  onToggleMute(trackId: string): void;
  /** Valor provisório durante o arraste (null = encerrar a prévia). */
  onVolumePreview(trackId: string, volume: number | null): void;
  /** Confirma o volume no projeto (uma entrada no histórico). */
  onVolumeCommit(trackId: string, volume: number): void;
}

/** Gestão de faixas (CARTA 005.1, D-053). Cada ação é uma operação desfazível. */
export interface TrackHandlers {
  onAdd(kind: TrackKind): void;
  /** Devolve a mensagem de erro (ou null se aplicado) para mostrar junto do campo. */
  onRename(trackId: string, name: string): string | null;
  onMove(trackId: string, direction: 'up' | 'down'): void;
  onRemove(trackId: string): void;
}

interface TrackHeaderProps {
  track: Track;
  layerHint: string | null;
  audioIssue: string | null;
  controller: PlaybackController;
  handlers: TrackAudioHandlers;
  trackHandlers: TrackHandlers;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

/** Cabeçalho da faixa: tipo, nome, mute, volume e medidor reais (D-036/D-037). */
export const TrackHeader = memo(function TrackHeader({
  track,
  layerHint,
  audioIssue,
  controller,
  handlers,
  trackHandlers,
  canMoveUp,
  canMoveDown,
}: TrackHeaderProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menuOpen]);

  const finishRename = (apply: boolean) => {
    if (apply && renaming !== null) {
      const error = trackHandlers.onRename(track.id, renaming);
      if (error) return setRenameError(error);
    }
    setRenaming(null);
    setRenameError(null);
  };
  const shown = draft ?? track.volume;
  // Desfazer/refazer muda o volume de fora: descarta rascunho antigo.
  useEffect(() => setDraft(null), [track.volume]);

  const commit = () => {
    if (draft === null) return;
    handlers.onVolumePreview(track.id, null);
    handlers.onVolumeCommit(track.id, draft);
    setDraft(null);
  };

  return (
    <div className="track-header" title={track.name}>
      <div className="track-title">
        <span className={`track-kind ${track.kind}`}>
          {track.kind === 'video' ? 'VÍDEO' : 'ÁUDIO'}
        </span>
        {renaming !== null ? (
          <input
            className="track-rename"
            value={renaming}
            maxLength={40}
            autoFocus
            aria-label={`Novo nome para ${track.name}`}
            aria-invalid={renameError !== null}
            title={renameError ?? 'Enter confirma, Esc cancela'}
            data-testid={`rename-input-${track.name}`}
            onChange={(e) => {
              setRenaming(e.currentTarget.value);
              setRenameError(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') finishRename(true);
              if (e.key === 'Escape') finishRename(false);
            }}
            onBlur={() => finishRename(false)}
          />
        ) : (
          <span className="track-name" onDoubleClick={() => setRenaming(track.name)}>
            {track.name}
          </span>
        )}
        <div className="track-menu" ref={menuRef}>
          <button
            className="track-menu-button"
            aria-label={`Ações da faixa ${track.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid={`track-menu-${track.name}`}
            onClick={() => setMenuOpen((o) => !o)}
          >
            ⋯
          </button>
          {menuOpen && (
            <div className="track-menu-list" role="menu">
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setRenaming(track.name);
                }}
              >
                Renomear
              </button>
              <button
                role="menuitem"
                disabled={!canMoveUp}
                onClick={() => {
                  setMenuOpen(false);
                  trackHandlers.onMove(track.id, 'up');
                }}
              >
                Mover para cima
              </button>
              <button
                role="menuitem"
                disabled={!canMoveDown}
                onClick={() => {
                  setMenuOpen(false);
                  trackHandlers.onMove(track.id, 'down');
                }}
              >
                Mover para baixo
              </button>
              <button
                role="menuitem"
                className="danger-item"
                onClick={() => {
                  setMenuOpen(false);
                  trackHandlers.onRemove(track.id);
                }}
              >
                Remover faixa…
              </button>
            </div>
          )}
        </div>
        {audioIssue && (
          <span
            className="track-issue"
            title={audioIssue}
            role="img"
            aria-label={audioIssue}
            data-testid={`audio-issue-${track.name}`}
          >
            ⚠
          </span>
        )}
      </div>
      {renameError && (
        <span className="track-hint error" role="alert">
          {renameError}
        </span>
      )}
      {layerHint && !renameError && <span className="track-hint">{layerHint}</span>}
      <div className="track-audio">
        <button
          className={`mute ${track.muted ? 'on' : ''}`}
          aria-pressed={track.muted}
          aria-label={`${track.muted ? 'Reativar' : 'Silenciar'} áudio de ${track.name}`}
          title={
            track.muted ? 'Áudio silenciado (clique para reativar)' : 'Silenciar áudio da faixa'
          }
          data-testid={`mute-${track.name}`}
          onClick={() => handlers.onToggleMute(track.id)}
        >
          M
        </button>
        <input
          type="range"
          min={MIN_VOLUME}
          max={MAX_VOLUME}
          step={0.05}
          value={shown}
          aria-label={`Volume de ${track.name}`}
          aria-valuetext={`${Math.round(shown * 100)}%`}
          data-testid={`volume-${track.name}`}
          onChange={(e) => {
            const v = Number(e.currentTarget.value);
            setDraft(v);
            handlers.onVolumePreview(track.id, v);
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
        <span className="track-volume" data-testid={`volume-value-${track.name}`}>
          {Math.round(shown * 100)}%
        </span>
      </div>
      <TrackMeter controller={controller} trackId={track.id} name={track.name} />
    </div>
  );
});
