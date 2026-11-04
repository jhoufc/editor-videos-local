/**
 * Arrastar arquivos do Explorador do Windows (CARTA 005.1, D-059). Só reage a arrastes
 * com arquivos (`dataTransfer.types` contém "Files"); sempre impede a navegação padrão
 * do Chromium para o arquivo; o caminho real é obtido no preload e validado no main.
 */
import { useEffect, useRef, useState } from 'react';

export interface ExternalDropTarget {
  clientX: number;
  clientY: number;
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

export function useExternalDrop(onDrop: (files: File[], at: ExternalDropTarget) => void) {
  const [active, setActive] = useState(false);
  const [pos, setPos] = useState<ExternalDropTarget | null>(null);
  const latest = useRef(onDrop);
  useEffect(() => {
    latest.current = onDrop;
  });

  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setActive(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // necessário para permitir soltar e impedir navegação
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setPos({ clientX: e.clientX, clientY: e.clientY });
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setActive(false);
        setPos(null);
      }
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setActive(false);
      setPos(null);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) latest.current(files, { clientX: e.clientX, clientY: e.clientY });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return { active, pos };
}
