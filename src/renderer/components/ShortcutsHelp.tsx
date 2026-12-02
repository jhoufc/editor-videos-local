import { useEffect } from 'react';

/** Atalhos do editor (D-056). Ctrl+S salva; Ctrl+B divide (sem conflito). */
export const SHORTCUTS: [string, string][] = [
  ['Espaço', 'Reproduzir / pausar'],
  ['← / →', 'Um quadro para trás / frente'],
  ['Shift + ← / →', 'Um segundo para trás / frente'],
  ['Home / End', 'Início / fim da sequência'],
  ['Ctrl + B (ou S)', 'Dividir o clipe selecionado no playhead'],
  [
    'Delete',
    'Remover o clipe, a legenda ou a transição selecionada, ou fechar a lacuna selecionada',
  ],
  ['Ctrl + Z', 'Desfazer'],
  ['Ctrl + Y / Ctrl + Shift + Z', 'Refazer'],
  ['Ctrl + S', 'Salvar'],
  ['Ctrl + Shift + S', 'Salvar como'],
  ['Alt + roda do mouse', 'Zoom da timeline mantendo o instante sob o cursor'],
  ['G', 'Mostrar ou ocultar as guias de composição'],
  ['F', 'Tela cheia do monitor (Esc sai)'],
  ['Esc', 'Cancelar arraste ou limpar a seleção'],
  ['F1 / ?', 'Mostrar esta ajuda'],
];

export function ShortcutsHelp({ onClose }: { onClose(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'F1' || e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="shortcuts-help"
      >
        <h2 id="help-title">Atalhos de teclado</h2>
        <dl className="export-spec">
          {SHORTCUTS.flatMap(([keys, what]) => [
            <dt key={`k-${keys}`}>{keys}</dt>,
            <dd key={`d-${keys}`}>{what}</dd>,
          ])}
        </dl>
        <p className="hint small">
          Atalhos não agem enquanto você digita num campo ou com um diálogo aberto. Na tela cheia,
          só funcionam reprodução e navegação.
        </p>
        <div className="modal-actions">
          <button onClick={onClose} autoFocus>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
