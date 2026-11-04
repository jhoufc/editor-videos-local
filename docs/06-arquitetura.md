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
Instalador Windows [HIPÓTESE] após revisar redistribuição de FFmpeg e codecs. Desenvolvimento com executáveis locais configuráveis; `.env.example` apenas para opções não secretas; caminhos resolvidos no main.
## Evolução
Aprimorar preview e desempenho antes de GPU, proxies ou novas plataformas.
