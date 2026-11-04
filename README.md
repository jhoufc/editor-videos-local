# CLARO Cut

Editor de vídeo desktop offline e não destrutivo para Windows (hipótese), com timeline multifaixa, cortes, velocidade e exportação Full HD.

- Público: pessoas que desejam editar vídeos comuns sem ferramentas avançadas.
- Status: CARTA 005 concluída — núcleo funcional do MVP completo: importar, editar em várias faixas (cortes, aparos, velocidade, volume/mute), pré-visualizar e **exportar MP4 1920×1080 H.264/AAC** com progresso, cancelamento e verificação. Instalador/distribuição ainda **não** existem (licença do FFmpeg pendente, P-029).
- Stack: Electron + React + TypeScript (Vite/esbuild), FFprobe local, projetos JSON `.clarocut`.
- Documentos: `docs/00` a `docs/15`, fontes de verdade do projeto. Comece por `CLAUDE.md`.

## Requisitos

- Node.js 22+ e npm.
- FFmpeg/FFprobe instalados localmente (ex.: `winget install Gyan.FFmpeg`). O app procura `ffprobe` (metadados) e `ffmpeg` (miniaturas) no PATH; para outro local, defina `CLARO_FFPROBE_PATH` e `CLARO_FFMPEG_PATH` com caminhos absolutos (veja `.env.example`). Sem FFmpeg, as miniaturas não aparecem e a exportação fica indisponível (com mensagem). A exportação exige FFmpeg 7+ com `libx264`, `aac` e os filtros listados em `docs/15`. Sem FFprobe, a importação mostra o erro `FFprobe não encontrado` — nada é simulado.

## Atalhos

Espaço reproduz/pausa · ←/→ um quadro · Shift+←/→ um segundo · Home/End · S divide no playhead · Delete remove o clipe · Ctrl+Z / Ctrl+Y desfaz/refaz · Ctrl+S salva. Velocidade no seletor da barra de edição; "M" e o controle de volume em cada faixa. Arraste mídias da biblioteca para uma faixa; arraste o clipe para mover (inclusive para outra faixa compatível) e as bordas para aparar (Esc cancela).

## Comandos

| Comando                                                       | Função                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm install`                                                 | Instala dependências (versões fixadas)                                                                |
| `npm run dev`                                                 | Vite + Electron em desenvolvimento (`npm run dev -- --remote-debugging-port=9222` repassa argumentos) |
| `npm run build`                                               | Gera `dist/renderer`, `dist/main`, `dist/preload`                                                     |
| `npm start`                                                   | Abre o build local                                                                                    |
| `npm run typecheck` / `npm run lint` / `npm run format:check` | Verificações estáticas                                                                                |
| `npm test`                                                    | Vitest (unitários + integração com FFprobe/FFmpeg reais, pulada se ausentes)                          |
