# CLARO Cut

Editor de vídeo desktop offline e não destrutivo para Windows (hipótese), com timeline multifaixa, cortes, velocidade e exportação Full HD.

- Público: pessoas que desejam editar vídeos comuns sem ferramentas avançadas.
- Status: CARTA 003 concluída — timeline multifaixa (Vídeo 1/2, Áudio 1/2) com arrastar e soltar da biblioteca, miniaturas reais, mover entre faixas, composição da camada superior no monitor e áudio por faixa, além de dividir, aparar, desfazer/refazer, salvar e reabrir. Velocidade na UI, mistura com limitador e exportação ainda **não** existem. Veja `docs/10-roadmap.md` e `docs/13-decisoes-e-pendencias.md`.
- Stack: Electron + React + TypeScript (Vite/esbuild), FFprobe local, projetos JSON `.clarocut`.
- Documentos: `docs/00` a `docs/13`, fontes de verdade do projeto. Comece por `CLAUDE.md`.

## Requisitos

- Node.js 22+ e npm.
- FFmpeg/FFprobe instalados localmente (ex.: `winget install Gyan.FFmpeg`). O app procura `ffprobe` (metadados) e `ffmpeg` (miniaturas) no PATH; para outro local, defina `CLARO_FFPROBE_PATH` e `CLARO_FFMPEG_PATH` com caminhos absolutos (veja `.env.example`). Sem FFmpeg, as miniaturas não aparecem e o restante funciona. Sem FFprobe, a importação mostra o erro `FFprobe não encontrado` — nada é simulado.

## Atalhos

Espaço reproduz/pausa · ←/→ um quadro · Shift+←/→ um segundo · Home/End · S divide no playhead · Delete remove o clipe · Ctrl+Z / Ctrl+Y desfaz/refaz · Ctrl+S salva. Arraste mídias da biblioteca para uma faixa; arraste o clipe para mover (inclusive para outra faixa compatível) e as bordas para aparar (Esc cancela).

## Comandos

| Comando                                                       | Função                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm install`                                                 | Instala dependências (versões fixadas)                                                                |
| `npm run dev`                                                 | Vite + Electron em desenvolvimento (`npm run dev -- --remote-debugging-port=9222` repassa argumentos) |
| `npm run build`                                               | Gera `dist/renderer`, `dist/main`, `dist/preload`                                                     |
| `npm start`                                                   | Abre o build local                                                                                    |
| `npm run typecheck` / `npm run lint` / `npm run format:check` | Verificações estáticas                                                                                |
| `npm test`                                                    | Vitest (unitários + integração com FFprobe/FFmpeg reais, pulada se ausentes)                          |
