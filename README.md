# CLARO Cut

Editor de vídeo desktop offline e não destrutivo para Windows (hipótese), com timeline multifaixa, cortes, velocidade e exportação no formato do projeto.

- Público: pessoas que desejam editar vídeos comuns sem ferramentas avançadas.
- Status: CARTA 008 implementada (transições entre clipes; transcrição local e legendas; remoção de fundo experimental): importar, editar em várias faixas (cortes, aparos, velocidade, volume/mute), gerenciar faixas (ocultar, bloquear, altura, recolher), escolher o formato (16:9, 9:16, 1:1, 4:3 ou personalizado), compor vídeos em camadas, usar guias e tela cheia, fechar lacunas, ajustar escala e posição do clipe, pré-visualizar e **exportar MP4 H.264/AAC no formato do projeto** com progresso, cancelamento e verificação. Distribuição: código-fonte neste repositório, sem instalador obrigatório; o FFmpeg é instalado por você.
- Stack: Electron + React + TypeScript (Vite/esbuild), FFprobe local, projetos JSON `.clarocut`.
- Documentos: `docs/00` a `docs/17`, fontes de verdade do projeto (`docs/16` ainda não existe). Comece por `CLAUDE.md`.

## Requisitos

- Node.js 22+ e npm.
- FFmpeg/FFprobe instalados localmente (ex.: `winget install Gyan.FFmpeg`). O app procura `ffprobe` (metadados) e `ffmpeg` (miniaturas) no PATH; para outro local, defina `CLARO_FFPROBE_PATH` e `CLARO_FFMPEG_PATH` com caminhos absolutos (veja `.env.example`). Sem FFmpeg, as miniaturas não aparecem e a exportação fica indisponível (com mensagem). A exportação exige FFmpeg 7+ com `libx264`, `aac` e os filtros listados em `docs/15`. Sem FFprobe, a importação mostra o erro `FFprobe não encontrado` — nada é simulado.

## Remover fundo com IA

Recorta pessoas em trechos de até 60 s, neste computador, sem nuvem nem conta. O `npm install` já prepara o modelo gratuito (RVM, 15 MB) em `models/`, com hash conferido. Depois disso, o processamento funciona offline.

- Referência medida: Ryzen 5 5600G com 16 GB de RAM, só CPU, cerca de 8 quadros/s em vídeo 576×1024.
- O FFmpeg precisa ter `libvpx-vp9` (a compilação do `winget install Gyan.FFmpeg` tem).
- Sem internet na instalação: rode `npm run setup:model` depois.

Resultado varia conforme a cena; veja `docs/20-remocao-automatica-background-ia.md`.

## Transcrição e legendas

Transcreve a fala de um clipe no seu computador, exporta JSON e gera legendas editáveis no monitor, embutidas no MP4. O `npm install` prepara o modelo Whisper small (MIT, 488 MB) em `models/`.

- Precisa do FFmpeg _full_ (`winget install Gyan.FFmpeg`), que traz o filtro `whisper`.
- Referência medida: Ryzen 5 5600G, só CPU, cerca de 4× o tempo real e 836 MB de RAM.
- O texto é uma sugestão da IA: revise antes de publicar. Veja `docs/21-transcricao-e-legendas-automaticas.md`.

## Transições

Aba **Transições** no painel lateral: Dissolver, Escurecer, Clarear, Cortina ←/→, Deslizar ←/→ entre clipes encostados da mesma faixa de vídeo, e Surgir/Sumir nas bordas de um clipe. Arraste o efeito até a junção na timeline, ou selecione um clipe e clique. Ajuste a duração pelas bordas da marca ou pelo campo. A duração do vídeo não muda; se a mídia não tiver material além do corte, o quadro da borda fica parado (o painel avisa). O som acompanha, com volume constante. Veja `docs/22-transicoes.md`.

## Textos e títulos

Botão **+ Texto**: 7 modelos (título, destaque, caixa, faixa, vazado, serifado, máquina de escrever), com fonte, cor, contorno, só contorno, fundo e sombra, editáveis no monitor e embutidos no MP4. Veja `docs/21`.

## Licença

GPL-3.0-only. O FFmpeg e os pesos do modelo não são distribuídos neste repositório.

## Atalhos

Espaço reproduz/pausa · ←/→ um quadro · Shift+←/→ um segundo · Home/End · Ctrl+B (ou S) divide no playhead · Delete remove o clipe ou fecha a lacuna selecionada · Esc limpa a seleção · Ctrl+Z / Ctrl+Y desfaz/refaz · Ctrl+S salva · Alt + roda: zoom · F1 ajuda.

Velocidade, escala e posição ficam no painel Propriedades. Com o vídeo pausado e o playhead sobre o clipe selecionado, arraste a imagem ou os cantos no monitor. "M" e o controle de volume da faixa ajustam o áudio.

## Comandos

| Comando                                                       | Função                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm install`                                                 | Instala dependências (versões fixadas)                                                                |
| `npm run dev`                                                 | Vite + Electron em desenvolvimento (`npm run dev -- --remote-debugging-port=9222` repassa argumentos) |
| `npm run build`                                               | Gera `dist/renderer`, `dist/main`, `dist/preload`                                                     |
| `npm start`                                                   | Abre o build local                                                                                    |
| `npm run typecheck` / `npm run lint` / `npm run format:check` | Verificações estáticas                                                                                |
| `npm test`                                                    | Vitest (unitários + integração com FFprobe/FFmpeg reais, pulada se ausentes)                          |
