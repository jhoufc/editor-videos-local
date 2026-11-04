# Decisões e pendências
## Decisões
| ID | Decisão | Motivo | Fase |
|---|---|---|---|
| D-001 | [DECISÃO] Editor instalado localmente | Pedido do usuário | Inicial |
| D-002 | [DECISÃO] Cortes, velocidade, navegação, multifaixa, Full HD | Pedido do usuário | Inicial |
| D-003 | [DECISÃO] Arquivo de projeto usa extensão `.clarocut` (conteúdo JSON, `schemaVersion` 1) | Evita sobrescrever JSONs arbitrários e identifica o formato nos diálogos | F0/F1 (CARTA 001) |
| D-004 | [DECISÃO] Build: Vite para o renderer e esbuild (CJS) para main/preload; sem electron-vite | Menos dependências; preload único que só requer `electron`, compatível com `sandbox: true` | F0 |
| D-005 | [DECISÃO] Importação aceita mp4, mov, m4v, mkv, webm, avi, mp3, wav, m4a, aac, ogg, flac; aceitação final depende do FFprobe | Lista inicial provisória até resolver P-002 | F1 |
| D-006 | [DECISÃO] `probeMedia` só aceita caminhos concedidos nesta sessão (escolhidos no diálogo nativo ou presentes em projeto aberto) | Menor privilégio: renderer não consegue inspecionar caminhos arbitrários | F1 |
| D-007 | [DECISÃO] CSP de produção sem `unsafe-inline`; em `npm run dev` a CSP permite script/estilo inline e WebSocket do Vite (HMR) | Necessário ao React Refresh; nunca aplicado ao build | F0 |
| D-008 | [DECISÃO] FFprobe localizado por `CLARO_FFPROBE_PATH` (absoluto) ou `ffprobe` no PATH; timeout 15 s; saída limitada a 4 MB | Configuração de desenvolvimento sem redistribuir binários (P-005) | F1 |
| D-009 | [DECISÃO] [SUBSTITUÍDA por D-018] "Inserir na faixa" coloca a mídia inteira a 1x no tempo 0; se já houver clipe no intervalo, a inserção é rejeitada (RN-005) | Escopo da CARTA 001; posicionamento livre fica para a F2 | F1 |
| D-010 | [DECISÃO] `MediaAsset.status` é gravado, mas sempre recalculado ao abrir (existência do arquivo); mídia ausente é mantida e sinalizada | RN-002/RN-010 | F1 |
| D-011 | [DECISÃO] Projeto novo usa 30/1 fps e nome "Novo projeto" | Doc 07 exige fps racional sem definir padrão | F1 |
| D-012 | [DECISÃO] Edições na timeline (posição, divisão, aparo, navegação por quadro) usam a grade de quadros do projeto; origem = sourceIn + round(Δt × speed); duração mínima de clipe = 1 quadro do projeto; a parte direita de uma divisão começa exatamente no fim da esquerda | R2: comportamento definido em limites de quadro, sem lacunas por arredondamento | CARTA 002 |
| D-013 | [DECISÃO] Sobreposição proibida na mesma faixa; lacunas permitidas; sem ripple. Mover com ímã de 8 px para bordas de clipes, playhead e zero; arraste inválido aparece em vermelho e não é aplicado; aparo é limitado durante o arraste ao intervalo válido (mídia, vizinhos, 1 quadro) | RN-005, T8; previsibilidade | CARTA 002 |
| D-014 | [DECISÃO] Desfazer/refazer por instantâneos imutáveis do Project, limite de 100 entradas, só em memória. Entram: importar mídia, inserir, dividir, aparar, mover, remover. Salvar não cria entrada. "Alterado" = presente ≠ último salvo (desfazer até o salvo limpa a marca). Cada arraste confirmado = 1 entrada; operação sem efeito (EDIT_NOOP) ou inválida não entra | T9 | CARTA 002 |
| D-015 | [DECISÃO] Conversão tempo↔pixel centralizada em `domain/timeline-scale.ts` (px/s entre 5 e 600, padrão 80); posições nunca são guardadas em pixels | T4: playhead correto com zoom e redimensionamento | CARTA 002 |
| D-016 | [DECISÃO] Ao abrir, campos desconhecidos do arquivo são PRESERVADOS e regravados ao salvar (antes eram descartados em silêncio — divergência da CARTA 001 corrigida). Campos conhecidos continuam validados; schema permanece 1, sem migração necessária | T10: sem perda silenciosa | CARTA 002 |
| D-017 | [DECISÃO] Prévia por protocolo `claro-media://media/<token>` (esquema privilegiado `standard/secure/stream`, sem `bypassCSP`; CSP com `media-src claro-media:`). Token aleatório de 128 bits por caminho concedido; só GET; Range/206/416; 403 para não autorizados; 404 se o arquivo sumiu; extensão validada; leitura somente. 5º canal IPC `resolveMediaUrl(path)` devolve a URL só para mídia concedida e existente | R4; amplia o contrato de 4 métodos da CARTA 001 de forma específica | CARTA 002 |
| D-018 | [DECISÃO] "Inserir na faixa" coloca a mídia inteira (1x) no fim da faixa de vídeo (0 se vazia), substituindo D-009 | Com edição, inserir sempre em 0 colidiria | CARTA 002 |
| D-019 | [DECISÃO] Monitor exibe só a faixa de vídeo superior com um único `<video>` (imagem + áudio original do arquivo); lacunas e mídia ausente ficam em preto e avançam pelo relógio de parede; `resolvePreview` (domínio) define o que mostrar | R5: sem motor multifaixa nesta etapa | CARTA 002 |
| D-020 | [DECISÃO] Precisão da prévia: o quadro exibido é o que o Chromium decodifica para o instante pedido (melhor esforço, NÃO garantido quadro-exato); parado, o seek mira o meio do quadro do projeto. Na reprodução, a saída do clipe é verificada a cada quadro apresentado (`requestVideoFrameCallback`) e a troca ocorre antes do ponto de saída (≤ 1 quadro da mídia). Tolerância medida no E2E: playhead vs. vídeo < 100 ms. Troca entre clipes exige seek: não é gapless | T3/T4 | CARTA 002 |
| D-021 | [DECISÃO] Comando "Remover clipe" (Delete) incluído: remove da timeline, mantém a mídia importada e o arquivo | Necessário para descartar a parte cortada; previsto no T9 | CARTA 002 |
| D-022 | [DECISÃO] Fechar a janela com alterações não salvas pede confirmação (beforeunload no renderer + diálogo nativo em `will-prevent-unload`); "Fechar projeto" e "Novo/Abrir" também confirmam | Evitar perda de edições | CARTA 002 |
| D-023 | [DECISÃO] E2E com `@playwright/test` (`_electron`) sobre o build; só os diálogos nativos do SO são substituídos no main por stubs que retornam caminhos fixos | Playwright não controla janelas nativas; todo o resto é real | CARTA 002 |
| D-024 | [DECISÃO] Atalhos: Espaço (reproduzir/pausar), ←/→ (1 quadro), Shift+←/→ (1 s), Home/End, S (dividir), Delete (remover), Ctrl+Z, Ctrl+Y/Ctrl+Shift+Z, Ctrl+S/Ctrl+Shift+S. Ignorados em campos de texto; Espaço não aciona o botão focado | T4/T9 | CARTA 002 |
| D-025 | [DECISÃO] Configuração inicial de faixas: Vídeo 1, Vídeo 2, Áudio 1, Áudio 2 (`DEFAULT_TRACK_COUNTS`, não é limite). Projetos abertos com menos faixas recebem as que faltam (`ensureDefaultTracks`), sem alterar IDs, ordens ou clipes existentes; o acréscimo de faixas vazias não marca o documento como alterado. Schema 1 já comportava N faixas: sem migração | T6, CA-003-07/14 | CARTA 003 |
| D-026 | [DECISÃO] `Track.order` é única no projeto. Entre faixas de vídeo, maior `order` = camada superior. Exibição: vídeos do topo para baixo, depois áudios em ordem crescente | T8: prioridade explícita | CARTA 003 |
| D-027 | [DECISÃO] Composição no monitor: a faixa de vídeo superior com clipe no instante decide o quadro; lacuna deixa ver a inferior; nenhuma → preto; mídia ausente na camada visível é opaca ("mídia ausente"). Um único `<video>` troca de fonte quando a camada visível muda (sem sincronizar vários vídeos, sem transparência/blending). Troca de camada custa um seek: não é quadro-exata | T8; evitar sincronização frágil de múltiplos `<video>` | CARTA 003 |
| D-028 | [DECISÃO] Áudio: o áudio embutido de um vídeo é tocado pelo próprio `<video>` e só do clipe VISÍVEL (vídeo encoberto fica mudo). Cada faixa de áudio tem um `<audio>` escravo do relógio da sequência, com correção de desvio acima de 120 ms; faixa sem clipe fica pausada; `Track.muted` é respeitado (sem controle na UI). A soma é feita pelo navegador, sem limitador. Web Audio API avaliada e não adotada nesta etapa: exigiria decodificar arquivos inteiros em memória e habilitar fetch no esquema | T9/R5: regra inequívoca, sem duplicação | CARTA 003 |
| D-029 | [DECISÃO] Distribuição das miniaturas (`domain/thumbnails.ts`): um ladrilho por largura (altura 34 px × proporção da mídia, entre 24 e 120 px); ladrilho i mostra sourceIn + i × duração_do_ladrilho × speed (o primeiro é o ponto de entrada, nenhum alcança a saída); só a janela visível ±300 px; até 60 por clipe | T4, CA-003-05 | CARTA 003 |
| D-030 | [DECISÃO] Geração de miniaturas no main com FFmpeg (`CLARO_FFMPEG_PATH` ou `ffmpeg` no PATH), `spawn` sem shell, concorrência 2, timeout 10 s, JPEG ≤ 256×72 e ≤ 256 KB. Cache por sessão em diretório temporário próprio, removido ao sair, LRU de 1500 itens; chave SHA-256 de caminho normalizado + tamanho + mtime + instante + altura (nome de arquivo não é chave; alterar a mídia invalida). Ticket crescente por lote descarta trabalhos obsoletos na fila. 6º canal IPC `requestThumbnails` (mídia concedida, ≤ 48 instantes inteiros); imagens servidas por `claro-media://thumb/<chave>` (CSP `img-src claro-media:`). Miniaturas nunca vão ao arquivo de projeto | T5, CA-003-06/15 | CARTA 003 |
| D-031 | [DECISÃO] Arraste da biblioteca por eventos de ponteiro (não DnD nativo do HTML): Esc confiável, mesmo sistema de coordenadas dos clipes (`TimelineApi.hitTest`), fantasma de destino válido/inválido, ímã de 8 px, soltar sobre o cabeçalho = instante 0 da faixa. Uma única inserção validada pelo domínio ao soltar; o botão "Inserir" permanece (primeira faixa compatível, no fim) | T3, CA-003-01/02/03 | CARTA 003 |
| D-032 | [DECISÃO] Mover clipe entre faixas: o original fica esmaecido no lugar e o destino aparece como fantasma; faixa definida pela posição vertical do ponteiro; o domínio valida tipo e colisão ao soltar (`moveClip` com `targetTrackId`) | T7, CA-003-08 | CARTA 003 |
| D-033 | [DECISÃO] Correção de defeito da CARTA 002: o soltar de arrastes lia um estado ainda não renderizado (ref atualizado em efeito); agora o ref é atualizado de forma síncrona nos handlers. O E2E de 002 falhava em ~50% das execuções e passou a 0 falhas em 8 execuções seguidas. Teardown dos E2E destrói as janelas antes de fechar | Auditoria T1 | CARTA 003 |
## Hipóteses
| ID | Hipótese | Impacto se incorreta |
|---|---|---|
| H-001 | [HIPÓTESE] Windows 10/11 primeiro | Alterar build e testes |
| H-002 | [HIPÓTESE] Electron, React, TS, FFmpeg | Rever arquitetura |
| H-003 | [HIPÓTESE] Offline, sem conta, único usuário | Rever persistência/segurança |
| H-004 | [HIPÓTESE] MP4 H.264/AAC e projeto JSON | Rever exportação e codecs |
| H-005 | [HIPÓTESE] Múltiplas faixas significam vídeos/áudios sobrepostos, não abas/multicâmera | Mudança de escopo |
| H-006 | [HIPÓTESE] Full HD significa 1920x1080 com preservação de proporção | Rever formatos |
## Pendências
| ID | Pendência | Impacto | Decidir |
|---|---|---|---|
| P-001 | Windows apenas ou macOS/Linux? | Distribuição | Antes da F4 |
| P-002 | Formatos de importação e codecs licenciáveis? | Compatibilidade | Antes da F3 |
| P-003 | 'guias/canais/cenas' significa faixas ou abas e multicâmera? | Modelo de timeline | Antes da F2 |
| P-004 | Hardware mínimo e meta de fluidez? | Estratégia de preview | Antes da F2 |
| P-005 | Build/distribuição de FFmpeg adequada à licença? | Legal e exportação | Antes da F4 |
| P-006 | [RESOLVIDA na CARTA 002 — D-017] Prévia de arquivo individual não implementada: exige protocolo customizado restrito a mídias concedidas (CSP atual bloqueia `file://`) | Fase 1 incompleta quanto à "preview simples" | Antes da F2 |
| P-007 | Religar mídia ausente (RF-010/CA-010) ainda não existe; ausentes só são sinalizadas | Projetos com mídia movida ficam bloqueados para esses clipes | F2 |
| P-008 | [RESOLVIDA na CARTA 003 — faixas de áudio] Mídia somente-áudio pode ser importada, mas não inserida (projeto só tem faixa de vídeo nesta etapa) | CA-002 pendente | F2 |
| P-009 | [PARCIAL na CARTA 002 — D-023: E2E existe; diálogos nativos usam stub] E2E com Playwright Electron não configurado; diálogos nativos validados só via testes de handlers + FFprobe real | Cobertura de UI | F2 |
| P-010 | `npm audit` aponta vulnerabilidade moderada em `minimatch` via ESLint (dependência só de desenvolvimento) | Baixo; não vai ao app | Revisar ao atualizar ESLint |
| P-011 | Testes de caminhos usam semântica Windows; CI multiplataforma exigiria parametrização | Portabilidade dos testes | Antes de P-001 |
| P-012 | Troca entre clipes não é gapless (seek no mesmo `<video>`); avaliar dois elementos alternados ou MSE | Pequena pausa audível/visível em cortes | Antes da exportação (F3) |
| P-013 | Seek quadro-exato não garantido; sem teste comparando pixels do quadro exibido com o esperado; mídia VFR/GOP longo não testada | Divergência prévia × exportação (R-004) | F2/F3 |
| P-014 | [PARCIAL na CARTA 003 — 2V+2A, composição por camada e áudio por faixa; ver P-018/P-019] Múltiplas faixas (CA-002), composição visual e mistura de áudio (CA-006) não implementadas; o modelo já suporta várias faixas | MVP incompleto | Próxima CARTA |
| P-015 | Velocidade existe só no domínio (CA-005); sem controle na UI e sem prévia com velocidade ≠ 1 | MVP incompleto | Próxima CARTA |
| P-016 | [PARCIAL na CARTA 003 — mover entre faixas e rolagem vertical feitos] Timeline: sem mover entre faixas, sem rolagem vertical, zoom só por botões; seleção única | Usabilidade | Próxima CARTA |
| P-017 | Arquivos com vídeo não decodificável pela prévia (ex.: MPEG-4 Part 2 em AVI) são importados e editáveis, mas o monitor só exibe erro; não há proxy/transcodificação | Compatibilidade de prévia | Decidir com P-002 |
| P-018 | Áudio embutido de vídeo encoberto por outra camada não é ouvido (D-028); definir regra final (mixar todos?) antes da exportação | Expectativa do usuário e paridade prévia × exportação | Antes da F3 |
| P-019 | Soma de áudio sem limitador/normalização (RN-006 pede limitação para evitar clipping) | Distorção possível com várias faixas | Antes da F3 |
| P-020 | Troca de camada/clipe exige seek do `<video>` e do `<audio>`: pequena interrupção; desvio de áudio tolerado até 120 ms (medido < 150 ms no E2E) | Fluidez | Junto com P-012 |
| P-021 | Sem adicionar/remover/renomear faixas na UI; sem auto-rolagem ao arrastar perto das bordas; zoom só por botões; seleção única | Usabilidade | Próxima CARTA |
| P-022 | Falha de decodificação do `<audio>` de faixa resulta em silêncio sem mensagem dedicada | Diagnóstico | Próxima CARTA |
| P-023 | Cache de miniaturas não persiste entre sessões; clipe muito longo em zoom baixo é limitado a 60 ladrilhos (distribuição continua coerente) | Desempenho na reabertura | Avaliar com P-004 |
## Futuro
[FUTURO] Legendas, transições, proxies, GPU, macOS/Linux, trilhas com efeitos, 4K.
## Não escopo
[NÃO ESCOPO] Login, cloud, cobrança, colaboração e IA no MVP.
