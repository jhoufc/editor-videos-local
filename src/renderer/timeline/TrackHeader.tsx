import { memo, useCallback, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { MAX_VOLUME, MIN_VOLUME, type Track, type TrackKind } from '../../domain/project';
import { ChevronIcon, EyeIcon, LockIcon, MoreIcon, SpeakerIcon } from '../components/Icons';
import { TrackMeter } from '../components/Meters';
import { PopupMenu, type MenuAnchor, type MenuItem } from '../components/PopupMenu';
import type { PlaybackController } from '../playback/playback-controller';
import {
  COMPACT_HEADER_BELOW,
  DEFAULT_TRACK_HEIGHT,
  type TrackView,
} from '../workspace/workspace-prefs';

export interface TrackAudioHandlers {
  onToggleMute(trackId: string): void;
  /** Valor provisório durante o arraste (null = encerrar a prévia). */
  onVolumePreview(trackId: string, volume: number | null): void;
  /** Confirma o volume no projeto (uma entrada no histórico). */
  onVolumeCommit(trackId: string, volume: number): void;
}

/** Gestão de faixas (CARTAS 005.1 e 005.3). Tudo passa pelas operações do domínio. */
export interface TrackHandlers {
  onAdd(kind: TrackKind): void;
  onAddBeside(trackId: string, side: 'above' | 'below'): void;
  /** Devolve a mensagem de erro (ou null se aplicado) para mostrar junto do campo. */
  onRename(trackId: string, name: string): string | null;
  onMove(trackId: string, direction: 'up' | 'down'): void;
  onRemove(trackId: string): void;
  onRemoveEmpty(): void;
  onToggleHidden(trackId: string): void;
  onToggleLocked(trackId: string): void;
  /** Aparência local: não entra no histórico nem no projeto. */
  onViewChange(trackId: string, change: Partial<TrackView>): void;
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
  empty: boolean;
  /** Faixas que "Remover faixas vazias" alcançaria. */
  emptyCount: number;
  height: number;
  collapsed: boolean;
  /** Alça de altura e rótulo do arraste. */
  children?: ReactNode;
}

/** Cabeçalho da faixa: identificação, mute, visibilidade, bloqueio, volume e medidor. */
export const TrackHeader = memo(function TrackHeader({
  track,
  layerHint,
  audioIssue,
  controller,
  handlers,
  trackHandlers,
  canMoveUp,
  canMoveDown,
  empty,
  emptyCount,
  height,
  collapsed,
  children,
}: TrackHeaderProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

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

  const openMenuAtButton = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu((open) => (open ? null : { left: r.left, top: r.top, bottom: r.bottom }));
  };
  const openContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (renaming !== null) return;
    e.preventDefault();
    setMenu({ left: e.clientX, top: e.clientY, bottom: e.clientY });
  };

  const menuItems: MenuItem[] = [
    { label: 'Renomear', onSelect: () => setRenaming(track.name) },
    {
      label: 'Criar faixa acima',
      separatorBefore: true,
      onSelect: () => trackHandlers.onAddBeside(track.id, 'above'),
    },
    {
      label: 'Criar faixa abaixo',
      onSelect: () => trackHandlers.onAddBeside(track.id, 'below'),
    },
    {
      label: 'Mover para cima',
      disabled: !canMoveUp,
      onSelect: () => trackHandlers.onMove(track.id, 'up'),
    },
    {
      label: 'Mover para baixo',
      disabled: !canMoveDown,
      onSelect: () => trackHandlers.onMove(track.id, 'down'),
    },
    {
      label: collapsed ? 'Expandir' : 'Recolher',
      separatorBefore: true,
      onSelect: () => trackHandlers.onViewChange(track.id, { collapsed: !collapsed }),
    },
    {
      label: 'Restaurar altura',
      disabled: height === DEFAULT_TRACK_HEIGHT,
      onSelect: () => trackHandlers.onViewChange(track.id, { height: DEFAULT_TRACK_HEIGHT }),
    },
    {
      label: empty ? 'Excluir faixa vazia' : 'Remover faixa…',
      danger: true,
      separatorBefore: true,
      disabled: track.locked,
      title: track.locked ? 'Desbloqueie a faixa para removê-la.' : undefined,
      testId: `track-remove-${track.name}`,
      onSelect: () => trackHandlers.onRemove(track.id),
    },
    {
      label: `Remover faixas vazias (${emptyCount})`,
      disabled: emptyCount === 0,
      title: emptyCount === 0 ? 'Não há faixas vazias para remover.' : undefined,
      onSelect: () => trackHandlers.onRemoveEmpty(),
    },
  ];

  const compact = collapsed || height < COMPACT_HEADER_BELOW;
  const toggles = (
    <>
      <button
        className={`track-toggle mute ${track.muted ? 'on' : ''}`}
        aria-pressed={track.muted}
        aria-label={`${track.muted ? 'Reativar' : 'Silenciar'} áudio de ${track.name}`}
        title={track.muted ? 'Áudio silenciado (clique para reativar)' : 'Silenciar áudio da faixa'}
        data-testid={`mute-${track.name}`}
        onClick={() => handlers.onToggleMute(track.id)}
      >
        <SpeakerIcon off={track.muted} />
      </button>
      {track.kind === 'video' && (
        <button
          className={`track-toggle ${track.hidden ? 'on' : ''}`}
          aria-pressed={track.hidden}
          aria-label={`${track.hidden ? 'Mostrar' : 'Ocultar'} imagem de ${track.name}`}
          title={
            track.hidden
              ? 'Imagem oculta na prévia e na exportação (clique para mostrar). O áudio continua.'
              : 'Ocultar a imagem da faixa. O áudio continua.'
          }
          data-testid={`hide-${track.name}`}
          onClick={() => trackHandlers.onToggleHidden(track.id)}
        >
          <EyeIcon off={track.hidden} />
        </button>
      )}
      <button
        className={`track-toggle ${track.locked ? 'on' : ''}`}
        aria-pressed={track.locked}
        aria-label={`${track.locked ? 'Desbloquear' : 'Bloquear'} ${track.name}`}
        title={track.locked ? 'Faixa bloqueada (clique para desbloquear)' : 'Bloquear a faixa'}
        data-testid={`lock-${track.name}`}
        onClick={() => trackHandlers.onToggleLocked(track.id)}
      >
        <LockIcon open={!track.locked} />
      </button>
    </>
  );

  return (
    <div
      className={`track-header ${compact ? 'compact' : ''}`}
      title={layerHint ? `${track.name} — ${layerHint}` : track.name}
      onContextMenu={openContextMenu}
    >
      <div className="track-title">
        <button
          className="track-toggle bare"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? 'Expandir' : 'Recolher'} ${track.name}`}
          title={collapsed ? 'Expandir faixa' : 'Recolher faixa'}
          data-testid={`collapse-${track.name}`}
          onClick={() => trackHandlers.onViewChange(track.id, { collapsed: !collapsed })}
        >
          <ChevronIcon open={!collapsed} />
        </button>
        <span
          className={`track-kind ${track.kind}`}
          title={track.kind === 'video' ? 'Faixa de vídeo' : 'Faixa de áudio'}
        >
          {track.kind === 'video' ? 'V' : 'A'}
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
        {compact && toggles}
        <button
          className="track-toggle bare"
          aria-label={`Ações da faixa ${track.name}`}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          title="Mais opções"
          data-testid={`track-menu-${track.name}`}
          onClick={openMenuAtButton}
        >
          <MoreIcon />
        </button>
      </div>
      {renameError && (
        <span className="track-hint error" role="alert">
          {renameError}
        </span>
      )}
      {!compact && (
        <div className="track-audio">
          {toggles}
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
      )}
      {!compact && <TrackMeter controller={controller} trackId={track.id} name={track.name} />}
      {children}
      {menu && (
        <PopupMenu
          anchor={menu}
          items={menuItems}
          label={`Ações da faixa ${track.name}`}
          onClose={closeMenu}
        />
      )}
    </div>
  );
});
