# Exportação e renderização

Motor de exportação MP4 Full HD (CARTA 005). Segue o contrato `docs/14-contrato-audiovisual.md`; este documento descreve **como** a exportação o implementa e o que foi medido.

## 1. Arquitetura

```
Renderer (React)                 Main (Electron)                                FFmpeg / FFprobe (processos)
ExportDialog ── exportStart ──▶ ipc-handlers (valida payload; destino do main)
                                  │
                                  ▼
                               ExportService (uma por vez)
                                 validating ─ buildRenderPlan(snapshot) ─ capacidades ─ mídias
                                 preparing  ─ buildRenderCommand → filtergraph em arquivo temporário
                                 rendering  ─ spawn ffmpeg (sem shell) ──────────────▶ -progress pipe:1
                                 finalizing ─ mídias inalteradas? ffprobe + decodificar amostras
                                 completed  ─ rename(temp → destino)
◀── EXPORT_STATUS_EVENT (estado, %, tempo) ──┘
```

| Módulo | Papel |
|---|---|
| `src/domain/render-plan.ts` | Plano de renderização puro (sem DOM, sem FFmpeg) |
| `src/adapters/ffmpeg/render-command.ts` | Plano → argumentos + filtergraph; leitura do progresso |
| `src/main/export/ffmpeg-tools.ts` | Capacidades da compilação, sonda e validação do resultado |
| `src/main/export/export-service.ts` | Estados, validação, execução, cancelamento, publicação |
| `src/shared/export.ts` | Estados, transições, cálculo de percentual |
| `src/renderer/components/ExportDialog.tsx` | Interface |

O renderer **não** monta comandos nem escolhe caminhos: envia o snapshot do projeto e a confirmação de substituição; o destino é escolhido no diálogo nativo do main e guardado lá.

## 2. Plano de renderização

Construído a partir de um **snapshot** do projeto (cópia validada por `projectFromUnknown`; edições posteriores não o afetam).

- **Imagem**: a timeline é fatiada em todas as bordas de clipes de vídeo; cada fatia é resolvida por `resolvePreview` (a mesma função do monitor) → clipe visível ou preto. Fatias contíguas do mesmo clipe são unidas.
- **Som**: cada clipe (de qualquer faixa) cuja mídia tem áudio e cuja faixa tem ganho efetivo > 0 é uma fonte durante todo o seu intervalo — o mesmo conjunto de `resolveAudioSources`. Vídeo encoberto continua fonte; faixa muda não gera fonte.
- **Quantização (D-044)**: instantes → quadro de saída mais próximo (`nearestFrame`); → amostra a 48 kHz mais próxima. Total de quadros = `nearestFrame(duração)`; total de amostras = `round(duração × 48 000 / 1e6)`. A soma dos segmentos é exatamente o total (testado); não há deriva acumulada.
- **Origem de cada fatia** = `sourceIn + round((início_do_quadro − início_do_clipe) × velocidade)`, limitada a `[sourceIn, sourceOut)`. A diferença entre o instante exato e o início do quadro é < ½ quadro de saída.
- **Validação**: projeto válido, sequência não vazia, mídias **usadas** prontas (mídia ausente que só está importada não bloqueia), cobertura completa de quadros.

## 3. Preset Full HD (D-046)

| Item | Valor | Justificativa |
|---|---|---|
| Contêiner | MP4 (`+faststart`) | Reprodução em players comuns e streaming progressivo |
| Vídeo | H.264 (`libx264`), `yuv420p`, `-preset medium`, `-crf 18` | 4:2:0 é o formato mais compatível; CRF 18 ≈ visualmente sem perdas no x264, qualidade constante sem chutar bitrate; `medium` equilibra tempo e tamanho |
| Resolução | A do projeto (padrão 1920 × 1080) | `outputFor`, D-069 |
| FPS | o do projeto (padrão 30/1), CFR | Conversão de fontes VFR/fps diferentes pelo filtro `fps` |
| Áudio | AAC (`aac` nativo), 48 kHz, estéreo, 192 kb/s | Padrão de vídeo; 192 kb/s é transparente para a maioria do material em AAC-LC |

Sem H.264 ou AAC disponíveis, a exportação **falha** com a lista do que falta; nenhum formato alternativo é usado.

## 4. Composição e escala

- Cadeia por fatia: recorte da entrada (`-ss`/`-t`) → `setpts=(PTS−STARTPTS)/velocidade` → pixels quadrados (`scale=iw*sar`) → encaixe sem distorção (`force_original_aspect_ratio=decrease`) → `pad` preto centralizado → `fps` do projeto → N quadros exatos (`trim=end_frame`; `tpad` de até 2 quadros só cobre arredondamento) → `concat`.
- Lacunas: `color=black` com o número exato de quadros. O último quadro de um clipe **nunca** é estendido para cobrir lacunas.
- Clipe transformado (CARTA 005.2): `scale` proporcional à escala do clipe e `overlay` sobre canvas preto, com corte nas bordas. Detalhes e medições em `docs/17`.
- Horizontal, vertical, menor (ampliado, sem ganho de detalhe), maior (reduzido), mistos e SAR ≠ 1 seguem a mesma regra. Sem recorte automático.

## 5. Pipeline de áudio (D-045)

1. Cada fonte: recorte → `aresample=48000`, `aformat=fltp:stereo` → `atempo=velocidade` (0,5–2, preserva o tom) → N amostras exatas (`apad`+`atrim`) → `volume=ganho` → `adelay` até o início (em amostras).
2. Base de silêncio (`anullsrc`) com a duração total (garante a trilha de áudio mesmo sem fontes).
3. `amix=…:normalize=0:duration=first` — **sem** a normalização padrão do `amix` (que dividiria pelo número de entradas).
4. `alimiter=limit=0.708:attack=5:release=50:level=0:latency=1` — teto −3 dBFS, **sem** o auto-nível padrão (que normalizaria) e com a latência compensada (o padrão atrasaria o áudio em 5 ms).
5. `atrim` final no total de amostras.

## 6. Progresso, estados e cancelamento (D-048)

- Estados: `idle → validating → preparing → rendering → finalizing → completed | failed | canceled`; de um estado terminal só se volta a `validating`. Transições fora da tabela lançam erro (testado).
- Percentual = `out_time_us / duração` do `-progress` do FFmpeg, monotônico, limitado a 99,9% durante a renderização; `validating`, `preparing` e `finalizing` mostram progresso **indeterminado**; 100% só depois da verificação.
- Cancelar: marca a operação, encerra o processo **desta** exportação (`kill`; força após 3 s), nunca publica, remove temporário e filtergraph; uma nova exportação pode começar em seguida. Cancelar na finalização (antes de publicar) também não publica.

## 7. Integridade dos arquivos (D-050)

- Saída temporária `.<nome>.claro-export-<aleatório>.mp4` na **mesma pasta** do destino (criada com `wx` — também prova permissão de escrita).
- Antes de publicar: FFmpeg saiu com 0; mídias com mesmo tamanho e mtime da validação (senão `EXPORT_SOURCE_CHANGED`); FFprobe confere MP4, H.264 1920×1080, fps, quadros = total ± 1, AAC 48 kHz estéreo, duração ± max(1 quadro, 50 ms); decodificação de 0,5 s no início, meio e fim sem erros.
- Publicação: `rename` sobre o destino (atômico no mesmo volume). Destino existente exige confirmação explícita a cada exportação. Se o `rename` falhar (arquivo em uso, sem permissão, destino é pasta), o anterior permanece e o temporário é removido.
- O destino não pode ser uma mídia de origem nem o arquivo do projeto aberto.
- Espaço: estimativa conservadora de 20 Mb/s; falta de espaço bloqueia antes de renderizar.
- Mídia removida/alterada durante a exportação: detectada antes de publicar → falha sem publicar (no Windows o FFmpeg mantém o arquivo aberto e a exclusão costuma ser impedida).

## 8. Compatibilidade de codecs e ambiente (T2)

Ambiente verificado: FFmpeg **8.1.2-full_build (gyan.dev)**, instalado via WinGet e encontrado no PATH (ou `CLARO_FFMPEG_PATH`/`CLARO_FFPROBE_PATH`). Configuração inclui `--enable-gpl --enable-version3 --enable-libx264`. Disponíveis e exigidos: codificadores `libx264` e `aac`; 21 filtros (`color, setsar, format, trim, setpts, scale, pad, fps, tpad, concat, anullsrc, atrim, aresample, aformat, asetpts, atempo, apad, volume, adelay, amix, alimiter`). O serviço lê `-encoders/-decoders/-filters` a cada sessão e bloqueia com mensagem clara se faltar algo; cada mídia usada é sondada e o codec dela precisa constar dos decodificadores.

Requisitos mínimos de desenvolvimento: FFmpeg ≥ 6 com `libx264`, `aac` e os filtros acima (o `-/filter_complex` exige FFmpeg 7+); FFprobe da mesma compilação.

## 9. Licenças e distribuição (P-029)

Política atual (D-068): o CLARO Cut é publicado como código-fonte em repositório público no GitHub, sem obrigação de instalador, executáveis hospedados ou autoatualização. O usuário instala o FFmpeg por conta própria. Isso evita redistribuir o binário, mas **não resolve** o licenciamento: as obrigações sobre o código, as dependências e qualquer redistribuição futura continuam a revisar (P-029, P-034). As notas abaixo valem para o caso de embutir o FFmpeg.


- A compilação usada é **GPL v3** (`--enable-gpl --enable-version3`); `libx264` é GPL v2+. Distribuir este executável junto do app exige cumprir a GPL v3 (texto da licença, oferta do código-fonte correspondente da compilação e das bibliotecas, sem restrições adicionais).
- O CLARO Cut invoca o FFmpeg como processo separado; isso não dispensa as obrigações ao **redistribuir** o binário. Funcionar localmente não prova que a compilação é redistribuível.
- H.264/AAC podem envolver licenciamento de patentes conforme o país e o modelo de distribuição.
- Hoje o app **não** embute FFmpeg: usa o instalado pelo usuário. Antes de qualquer instalador: escolher a compilação (ex.: LGPL + codificador alternativo, ou GPL com conformidade completa), revisão jurídica, e registrar a decisão.

## 10. Estratégia de testes e medições

| Camada | Arquivo | O que comprova |
|---|---|---|
| Unitário | `tests/unit/render-plan.test.ts` | Cobertura exata de quadros/amostras; equivalência **semântica** com a prévia em todos os quadros e instantes; mute/volume; mídia usada × não usada; filtergraph sem caminhos, `normalize=0`, `level=0:latency=1`; validação do resultado; estados e percentual |
| Integração (FFmpeg real) | `tests/integration/export.test.ts` | Quadros e áudio decodificados do MP4: camadas, lacunas, aparo, proporção, fps diferentes, 0,5x/1x/2x, áudio encoberto, mute, 50%, tom a 2x, alinhamento, pico; erros, cancelamento, publicação, mídia alterada |
| E2E (app real) | `tests/e2e/export.e2e.ts` | Fluxo completo do MVP, progresso real, prévia × exportação nas mesmas cenas, cancelamento preservando o anterior |

Medições (máquina de desenvolvimento, Windows):

| Medição | Resultado |
|---|---|
| Quadros | 150/150 (5 s) e 240/240 (8 s com 0,5x/1x/2x, fontes 24/25/60 fps) |
| Início do áudio após corte | 440 Hz em 0,990 s (esperado 1,000); 550 Hz a 2x em 1,990 s (2,000) — resolução da análise: 10 ms |
| Volume 50% | razão 0,500 |
| Fonte única 0,25 | 0,249 (sem normalização) |
| 3 fontes (soma 2,3) | pico decodificado 0,722 (teto 0,708 + sobra do AAC), sem clipping |
| E2E: áudio no MP4 (1,2–1,8 s) | encoberto 0,247; faixa muda 0,000; trilha a 50% 0,125 |
| E2E: progresso observado | 0 → 36,7 → 98,3 → verificação → concluído |
| Tempo de exportação | ~1–4 s para sequências de 4–8 s em 1080p |

## 11. Prévia × exportação

| Tipo | Situação |
|---|---|
| Semântica | Mesmas regras (mesmas funções `resolvePreview`/fontes de áudio) — testado em todos os quadros do cenário de teste |
| Temporal | Exportação determinística por quadro/amostra (início do áudio ±10 ms medido); a prévia tolera desvio de até ~115 ms de mídia a 2x (D-039) |
| Perceptual — imagem | Mesmas cores do monitor e do MP4 em 5 instantes (vermelho, azul, azul, vermelho, preto) no E2E |
| Perceptual — volume | 50% → 0,50 nas duas; fonte única inalterada nas duas |
| Perceptual — pico | Diferente por desenho: prévia usa compressor do Chromium (limiar −3 dB, 20:1, não brickwall; 4 fontes → 0,83–0,87); exportação usa `alimiter` com teto 0,708 (3 fontes → 0,72). Ambas sem clipping nos cenários |

## 12. Limitações conhecidas

- Um único preset (Full HD, H.264/AAC, CRF 18); sem fila, lote, 4K ou aceleração por GPU (fora do escopo).
- Cada fatia de vídeo e cada fonte de áudio vira uma entrada do FFmpeg: projetos com centenas de cortes abrem muitas entradas (não medido acima de ~10).
- Estimativa de espaço é heurística (20 Mb/s).
- No Windows, um FFmpeg encerrado externamente sai com código 1, indistinguível de outra falha: a mensagem é genérica.
- Intermitência observada uma vez no E2E multifaixa da CARTA 003 durante esta etapa e não reproduzida em 13 execuções seguintes (P-030).

## Formatos (CARTA 005.3)
Dimensões e FPS vêm do projeto validado no processo principal, e a verificação final compara o arquivo com eles. Medido no MP4: 1920×1080, 1080×1920, 1080×1080, 1440×1080, 1620×1080 e 640×480. 2 s de 30 fps exportaram em cerca de 1 s em todos, com pouca diferença entre eles. 4K não foi testado (P-042).

## Camadas (CARTA 005.4)
Fatia com duas ou mais camadas: `color=black` com N quadros exatos e um `overlay` por camada, de baixo para cima, cada clipe no tamanho da própria imagem. Aparo e velocidade são por camada. Cada camada é uma entrada do FFmpeg em cada fatia, inclusive as totalmente cobertas (D-082). Medido em 10 s de 1080p30: 3,3 s com 1 camada, 4,3 s com 2 e 4,9 s com 3. Detalhes em `docs/19`.

## Remoção de fundo (CARTA 006)
Fragmento com efeito sempre passa pela composição com `overlay`, lendo o resultado com `-c:v libvpx-vp9`. Efeito ligado sem resultado válido bloqueia antes de renderizar. A inferência nunca roda na exportação.

## Legendas (CARTA 007)
Depois da composição, um `drawtext` por linha, com fonte do sistema, linha de base e texto em arquivo. Exportar 100 s custou 38,2 s sem legendas, 39,1 s com 43 e 41,1 s com 400. Fonte ausente bloqueia antes de renderizar.

## Transições (CARTA 008)
As fatias são cortadas também nas bordas das janelas de transição. A faixa em transição vira uma camada: cada lado é lido para a janela inteira num canvas transparente do projeto (com `tpad` para congelar onde falta material), os lados se somam com alfa pré-multiplicado (`premultiply` + `xfade` + `unpremultiply`; deslizar por `overlay` com posição pelo tempo do quadro; mergulhos em dois estágios com base de tempo de meio quadro), e o resultado é recortado à fatia e composto como qualquer camada. O áudio do clipe é estendido pelas alças, com `afade curve=qsin`. Custo medido: sequência de 10 s em 1080p, 2,64 s sem transição e 4,20 s com um dissolver de 1 s. Detalhes em `docs/22`.
