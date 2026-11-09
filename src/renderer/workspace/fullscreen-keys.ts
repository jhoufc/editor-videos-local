/**
 * Teclado da tela cheia (CARTA 005.3, T19). Lista FECHADA: só reprodução e navegação.
 * Todo o resto é ignorado, para que dividir, remover ou desfazer nunca dispare
 * enquanto a edição está sendo assistida.
 */
export type FullscreenAction =
  | 'toggle-play'
  | 'step-back'
  | 'step-forward'
  | 'second-back'
  | 'second-forward'
  | 'go-start'
  | 'go-end'
  | 'exit'
  | 'ignore';

export interface KeyInput {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export function fullscreenKeyAction(e: KeyInput): FullscreenAction {
  if (e.key === 'Escape') return 'exit';
  if (e.ctrlKey || e.metaKey || e.altKey) return 'ignore';
  switch (e.key) {
    case ' ':
      return 'toggle-play';
    case 'ArrowLeft':
      return e.shiftKey ? 'second-back' : 'step-back';
    case 'ArrowRight':
      return e.shiftKey ? 'second-forward' : 'step-forward';
    case 'Home':
      return 'go-start';
    case 'End':
      return 'go-end';
    case 'f':
    case 'F':
      return 'exit';
    default:
      return 'ignore';
  }
}
