# Arquitetura — A do CLARO
## Visão
[HIPÓTESE] Monólito desktop: React/TypeScript no renderer, Electron main para acesso ao SO e execução FFmpeg; domínio puro e adaptadores separados.
## Justificativa
Stack web favorece UI da timeline e testes; Electron entrega instalador local; FFmpeg permite exportação e investigação de metadados, sem implementar codecs próprios.
## Módulos
- `project`: criar, validar, serializar e migrar JSON.
- `media`: seleção local, FFprobe, catálogo e paths.
- `timeline`: tracks, clips, split, trim, move, speed, undo/redo.
- `preview`: sincronizar playhead, composição visual e áudio; validar fidelidade com exportação.
- `export`: transformar edição em grafo de filtros, progresso, cancelamento e saída segura.
- `desktop`: diálogos, IPC, logging e processos filhos.
## Organização sugerida
`src/main/`, `src/preload/`, `src/renderer/`, `src/domain/`, `src/adapters/ffmpeg/`, `src/shared/`, `tests/`.
## Implementação atual (CARTA 002)
- `src/domain/`: `project.ts` (tipos, criação, inserção, invariantes), `edit.ts` (dividir, aparar, mover, remover, limites), `history.ts` (desfazer/refazer), `preview.ts` (o que o monitor mostra em cada instante), `timeline-scale.ts` (tempo↔pixel), `time.ts` (µs inteiros, grade de quadros, timecode), `serialization.ts` (JSON, migrações, preservação de campos desconhecidos).
- `src/adapters/ffmpeg/ffprobe.ts`: `spawn` sem shell, timeout, limite de saída, parser puro.
- `src/main/`: `main.ts` (janela, sandbox, navegação/permissões negadas, esquema `claro-media`, confirmação ao fechar), `ipc-handlers.ts` (5 canais validados), `media-access.ts` (concessões e tokens), `media-protocol.ts` (Range/206, 403/404/416), `files.ts` (escrita atômica), `logger.ts` (sem caminhos).
- `src/preload/preload.ts`: `window.claro` com `openMedia`, `probeMedia`, `resolveMediaUrl`, `openProject`, `saveProject`.
- `src/renderer/`: `editor/editor-state.ts` (reducer: histórico, último salvo, seleção por ID), `playback/playback-controller.ts` (única fonte do tempo atual; dirige um `<video>`), `components/Monitor.tsx`, `components/Timeline.tsx` (régua, playhead, arrastes com prévia local e um commit por arraste), `App.tsx` (comandos e atalhos).
## Implementação adicional (CARTA 003)
- `src/domain/`: `ensureDefaultTracks`/`tracksForDisplay` (`project.ts`), `moveClip` com faixa de destino, `rangeIsFree` e `magnetStart` (`edit.ts`), composição top-down e `resolveAudio` (`preview.ts`), `thumbnails.ts` (instantes das miniaturas).
- `src/main/thumbnail-service.ts` (fila FFmpeg, cache, cancelamento) e host `thumb` em `media-protocol.ts`; 6º canal IPC `requestThumbnails`.
- `src/renderer/timeline/`: `Timeline` (rolagem, coordenadas, arrastes), `TrackRow`, `ClipView` (memo), `ThumbnailStrip`, `TimelineRuler`, `Playhead`; `library/` (`MediaPanel`, `useLibraryDrag`); `thumbnails/thumbnail-store.ts`.
- `PlaybackController`: troca de camada visível durante a reprodução e um `<audio>` por faixa de áudio (D-027, D-028).
## Implementação adicional (CARTA 004)
- Contrato audiovisual em `src/domain/preview.ts` (`resolveAudioSources`, `describeInstant`, `trackGain`), documentado em `docs/14-contrato-audiovisual.md`.
- `src/domain/edit.ts`: `setClipSpeed`, `setTrackVolume`, `setTrackMuted`; `src/domain/relink.ts`: `checkRelink`, `relinkAsset`.
- `src/renderer/playback/audio-engine.ts` (grafo Web Audio), `mix.ts` (parâmetros e funções puras), `playback-controller.ts` (vídeo mudo, vozes por faixa, desvio, erros, medidores).
- UI: `TrackHeader.tsx` (mute, volume, medidor), `components/Meters.tsx` (saída), seletor de velocidade e "Localizar…" na biblioteca.
- Main: `corsEnabled` no esquema e `Access-Control-Allow-Origin` só para a origem do app; `checkFileAccess` (ausente × sem permissão); `openMedia` com propósito `relink`.
## Implementação adicional (CARTA 005)
- Exportação: `src/domain/render-plan.ts` (plano puro), `src/adapters/ffmpeg/render-command.ts` (filtergraph/argumentos), `src/main/export/` (`export-service.ts`, `ffmpeg-tools.ts`), `src/shared/export.ts` (estados), `src/renderer/components/ExportDialog.tsx`. Arquitetura e medições em `docs/15-exportacao-e-renderizacao.md`.
## Prévia (estado real)
Um `<video>` para a faixa de vídeo superior; o controlador consulta `resolvePreview` do domínio a cada seek e, na reprodução, usa o tempo do vídeo dentro de clipes e o relógio de parede em lacunas. Saída de clipe verificada por `requestVideoFrameCallback`. Limitações em D-020 e P-012/P-013.
## Comunicação
Renderer -> preload com API tipada de métodos específicos -> handlers validados no main -> domínio/adaptadores; eventos de progresso por assinatura com descarte.
## Dados
JSON com schemaVersion no disco; mídia permanece no local de origem. Sem banco, SQL, migrações SQL ou API externa.
## Auth e autorização
Sem login; autorização local é controle de escopo das capacidades IPC, sem privilégios adicionais.
## Prévia
Planejar engine capaz de montar faixas com tempos e velocidades; avaliar limites de `<video>` e `AudioContext` em protótipo. Se não houver sincronismo aceitável, registrar pendência arquitetural antes de prometer edição multifaixa concluída.
## Exportação
FFmpeg/FFprobe locais; subprocesso com `spawn(..., args, {shell:false})`, sem interpolação de shell. Gerar segmentos normalizados e concat/composição incluindo gaps, mixagem e vídeos empilhados. Codificadores e licenças requerem validação em build real.
## Segurança
CSP local restrita, contextIsolation e sandbox compatível, Node off no renderer, validação do sender IPC, paths sanitizados e escrita atômica.
## Cache e jobs
Cache temporário limitado para prévias/metadados, sob diretório de dados da aplicação. Exportação executada em processo filho; sem broker/fila distribuída.
## Logs
Logs locais estruturados de operação/erro com IDs e códigos, sem conteúdo e caminhos completos.
## Testes
Vitest para operações temporais e serialização; integração FFprobe/FFmpeg com mídias sintéticas; e2e básico de projeto e exportação.
## Deploy
Publicação do código-fonte em repositório público no GitHub (D-068): usuário instala Node e FFmpeg; instalador não é obrigatório. Embutir FFmpeg ou publicar executáveis exige revisar a redistribuição (P-029). Desenvolvimento com executáveis locais configuráveis; `.env.example` apenas para opções não secretas; caminhos resolvidos no main.
## Evolução
Aprimorar preview e desempenho antes de GPU, proxies ou novas plataformas.
## Transformações e lacunas (CARTA 005.2)
`src/domain/transform.ts` (geometria pura) e `src/domain/gaps.ts` (derivação e fechamento) são usados pela interface, pelo controlador de reprodução e pelo plano de renderização. O monitor aplica `previewCss` ao `<video>`; a exportação aplica a mesma geometria com `scale` + `overlay`. Nenhum novo canal IPC. Ver `docs/17`.

## Faixas, composição e espaço de trabalho (CARTA 005.3)
- Domínio: `canvas.ts` (limites e presets), `guides.ts` (geometria), `tracks.ts` (faixas vazias e criação relativa), `lockedTrackError` em `project.ts` como verificação única de bloqueio, e `visibleVideoTracksTopDown` em `preview.ts`.
- Renderer: `workspace/` guarda preferências locais validadas e o teclado da tela cheia; `PopupMenu` é o menu único; `ProjectFormatDialog` chama `setProjectFormat`.
- Exportação: `outputFor(project)` substitui o preset fixo; `buildRenderCommand` já recebia largura e altura do plano.
- Main: `permissions.ts` concede só `fullscreen`. Nenhum canal IPC novo. Detalhes em `docs/18`.

## Composição em camadas (CARTA 005.4)
- Domínio: `resolveLayers` é a fonte única; `resolvePreview` é a camada superior; `snapToCenter` em `transform.ts`.
- Renderer: `Monitor` monta uma `VideoSurface` por faixa de vídeo; o `PlaybackController` é o único dono de fonte, tempo, seek e empilhamento. Substitui o `<video>` único de D-027.
- Exportação: `VideoSegment` ganha o tipo `layers`; `buildRenderCommand` compõe com `overlay` em ordem.
- Sem canal IPC, permissão, schema ou dependência novos. Detalhes em `docs/19`.

## Remoção de fundo (CARTA 006)
- Domínio: `matte.ts` e `background-removal.ts`, sem conhecer o modelo.
- Main: `matting/matte-service.ts` (tarefa única), `matte-cache.ts` (identidade e publicação atômica) e 5 canais IPC específicos com validação.
- Worker: `matte-worker.ts`, processo separado com ONNX Runtime e FFmpeg sem shell.
- Prévia e exportação usam o mesmo arquivo derivado. Detalhes em `docs/20`.

## Transcrição e legendas (CARTA 007)
- Domínio: `speech.ts` e `speech-ops.ts`, sem conhecer o motor; `reconcileCaptions` aplicado no reducer.
- Adaptador: `adapters/asr/whisper-ffmpeg.ts` monta argumentos e interpreta a saída.
- Main: `transcription/transcription-service.ts`, tarefa única, e 4 canais IPC específicos.
- Renderer: painéis, `CaptionOverlay` em SVG lógico e `CaptionLane`. Detalhes em `docs/21`.

## Transições (CARTA 008)
- Domínio: `transitions.ts` (modelo, elegibilidade, reconciliação, `transitionVisual`/`transitionGain`), `preview.ts` (`resolveVisualTracks`, `resolveAudioVoices`) e `render-plan.ts` (camadas `transition`).
- Adaptador: `render-command.ts` monta os filtros a partir de uma lista fechada de efeitos e números validados.
- Renderer: `PlaybackController` com dois `<video>` e duas vozes por faixa; `TransitionMarks` na timeline e `TransitionsPanel` na lateral. Nenhum canal IPC novo; a abertura do projeto informa `droppedTransitions`. Detalhes em `docs/22`.
