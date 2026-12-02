# Critérios de aceite
| ID | Verificação objetiva | Rastreio |
|---|---|---|
| CA-001 | Um arquivo de teste suportado retorna duração/dimensões; arquivo inválido mostra erro sem travar. | RF-001 |
| CA-002 | Um projeto possui duas faixas de vídeo e duas de áudio com IDs e ordens persistentes. | RF-002 |
| CA-003 | Mover clipe altera início temporal; seek para trás/à frente preserva posição esperada. | RF-003 |
| CA-004 | Dividir clipe de 10 s em 4 s cria partes 4 s e 6 s, sem alterar origem. | RF-004, RN-007 |
| CA-005 | Clipe de origem com 10 s a 2x ocupa 5 s; a 0,5x ocupa 20 s; inválidos rejeitados. | RF-005, RN-004 |
| CA-006 | Prévia de duas faixas seleciona a superior e reproduz áudio alinhado em amostra conhecida. | RF-006, RN-006 |
| CA-007 | Salvar/reabrir mantém IDs, ordem, recortes e velocidade; ausentes são sinalizados. | RF-007, RF-010 |
| CA-008 | Projeto-teste exporta MP4 1920x1080, duração tolerância de 1 quadro, áudio presente e progresso/cancelamento funcionais. | RF-008, RN-008 |
| CA-009 | Operação de move/split/speed pode ser desfeita e refeita, restaurando estado. | RF-009 |
| CA-010 | Religação de mídia preserva clipes se metadados compatíveis, senão exige correção. | RF-010 |
| CA-011 | Hash SHA-256 do arquivo fonte não muda após edições e exportação. | RNF-001 |
| CA-012 | App inicia sem conexão e não solicita login. | RNF-002 |
| CA-013 | Typecheck, lint, build e testes automatizados passam. | RNF-009 |
| CA-014 | Chamadas IPC desconhecidas/argumentos inválidos são rejeitados no main. | RNF-003 |
## CARTA 002 — verificação
| ID | Verificação | Estado / evidência |
|---|---|---|
| CA-002-01 | MP4 suportado visível no monitor | OK — E2E (`videoWidth` 640, URL `claro-media://`) |
| CA-002-02 | Play/pausa; playhead acompanha (tolerância < 100 ms) | OK — E2E |
| CA-002-03 | Clique/arraste na régua navega sem tempo negativo | OK — E2E + `timeline-scale` |
| CA-002-04 | Divisão contígua preservando duração | OK — `edit.test.ts` + E2E |
| CA-002-05 | Aparo sem ultrapassar mídia, original intacto | OK — `edit.test.ts` + E2E (SHA-256) |
| CA-002-06 | Mover; sobreposição não persistida | OK — `edit.test.ts` + E2E |
| CA-002-07 | Desfazer/refazer; 1 entrada por arraste | OK — `history`, `editor-state` + E2E |
| CA-002-08 | Salvar, fechar, reabrir | OK — E2E |
| CA-002-09 | Projeto da CARTA 001 legível sem perda | OK — fixture `projeto-carta-001.clarocut` |
| CA-002-10 | Sem acesso arbitrário; proteções mantidas | OK — `media-protocol.test.ts`, `ipc-handlers.test.ts`, E2E |
| CA-002-11 | Ausente/incompatível/inválido com mensagem clara | OK — E2E (AVI MPEG-4, arquivo removido) + testes de domínio |
| CA-002-12 | Build, lint, testes | OK — ver relatório da CARTA 002 |
| CA-002-13 | Fluxo importar→…→reabrir sem editar JSON | OK — E2E `editing-flow.e2e.ts` |
## CARTA 003 — verificação
| ID | Verificação | Estado / evidência |
|---|---|---|
| CA-003-01 | Arrastar vídeo para faixa/instante (±1 quadro) | OK — E2E `multitrack.e2e.ts` |
| CA-003-02 | Fantasma válido/inválido durante o arraste | OK — E2E (`data-valid`, mensagem) |
| CA-003-03 | Esc cancela sem alterar | OK — E2E |
| CA-003-04 | Miniaturas com quadros reais | OK — E2E (pixel vermelho) + integração FFmpeg (vermelho/azul) |
| CA-003-05 | Miniaturas respeitam aparo | OK — `thumbnailTiles` + E2E (`data-source-us` = entrada) |
| CA-003-06 | Geração não bloqueante e limitada | OK — `thumbnails.test.ts` (concorrência, cache, LRU, cancelamento) |
| CA-003-07 | 2 faixas de vídeo e 2 de áudio | OK — unitários + E2E |
| CA-003-08 | Mover entre faixas preservando duração/origem | OK — unitários + E2E |
| CA-003-09 | Faixa superior visível em sobreposição | OK — E2E com pixels do monitor |
| CA-003-10 | Lacuna superior mostra a inferior / preto | OK — E2E + unitários |
| CA-003-11 | Áudio inserido, editado e tocado | OK — sincronia < 150 ms no E2E; ver limitações D-028/P-018/P-019 |
| CA-003-12 | Histórico de inserção e troca de faixa | OK — E2E + unitários |
| CA-003-13 | Persistência de faixas e posições | OK — E2E (JSON salvo e reabertura) |
| CA-003-14 | Compatibilidade com projetos anteriores | OK — fixture CARTA 001 + `ensureDefaultTracks` |
| CA-003-15 | Sem acesso arbitrário / segurança mantida | OK — testes de protocolo e IPC; CSP verificada em dev e build |
| CA-003-16 | Qualidade | OK — ver relatório da CARTA 003 |
| CA-003-17 | Fluxo ponta a ponta no app real | OK — `multitrack.e2e.ts` |
## CARTA 004 — verificação
| ID | Verificação | Estado / evidência |
|---|---|---|
| CA-004-01 | 10 s a 2x = 5 s | OK — `speed-audio.test.ts`; E2E (4 s → 2 s) |
| CA-004-02 | 10 s a 0,5x = 20 s | OK — unitário; E2E (4 s → 8 s na religação) |
| CA-004-03 | Velocidade pela interface | OK — E2E (seletor, selo "2x", largura) |
| CA-004-04 | Desfazer/refazer velocidade | OK — E2E + unitário |
| CA-004-05 | Monitor respeita velocidade e limites | OK — E2E (mídia = 2 × tempo; voz para no fim do clipe) |
| CA-004-06 | Áudio de vídeo encoberto | OK — E2E com medidor real da faixa encoberta |
| CA-004-07 | Sem duplicação | OK — E2E (`<video>` mudo, uma voz por URL) + unitário |
| CA-004-08 | Duas+ fontes, volume e mute | OK — E2E (razão de pico 0,50 a 50%; mute < 0,002) |
| CA-004-09 | Proteção de pico | OK — E2E: soma ≈ 2,0–2,3 → saída ≈ 0,83–0,87, sem CLIP; 1 fonte inalterada |
| CA-004-10 | Sincronização documentada | OK — E2E: voz ≤ 115 ms de mídia a 2x; após seek ≤ 111 ms (D-039) |
| CA-004-11 | Religação | OK — E2E (substituto curto rejeitado; válido aceito; salvar/reabrir) |
| CA-004-12 | Persistência | OK — E2E (velocidade, volume, mute após reabrir) |
| CA-004-13 | Compatibilidade | OK — migração 1→2 testada com fixture da CARTA 001 |
| CA-004-14 | Erros de decodificação | OK — E2E (AC-3 → ⚠ "não suporta o áudio"); vídeo MPEG-4 Part 2 → mensagem no monitor |
| CA-004-15 | Segurança | OK — CORS restrito testado; canais rejeitam propósito/caminho inválidos (E2E + unitários) |
| CA-004-16 | Qualidade | OK — ver relatório da CARTA 004 |
| CA-004-17 | Contrato audiovisual | OK — `docs/14-contrato-audiovisual.md` |
| CA-004-18 | Fluxo ponta a ponta | OK — `audio-speed.e2e.ts` |
## CARTA 005 — verificação
| ID | Verificação | Estado / evidência |
|---|---|---|
| CA-005-01 | Exportar pela interface | OK — E2E `export.e2e.ts` |
| CA-005-02 | MP4 H.264/AAC | OK — FFprobe no E2E e na integração |
| CA-005-03 | 1920×1080 | OK — FFprobe |
| CA-005-04 | Proporção sem deformação/recorte | OK — integração (4:3, 16:9, vertical; barras medidas) |
| CA-005-05 | FPS do projeto | OK — `r_frame_rate` 30/1; fontes 24/25/60 fps |
| CA-005-06 | Prioridade de camadas | OK — quadros do MP4 + comparação com a prévia |
| CA-005-07 | Lacunas pretas | OK — integração e E2E |
| CA-005-08 | Cortes e aparos | OK — quadros e áudio após aparo |
| CA-005-09 | 0,5x/1x/2x | OK — conteúdo temporal = `resolvePreview` em 8 instantes; 240 quadros |
| CA-005-10 | Áudio de vídeo encoberto | OK — 330 Hz presente sob o azul (0,247) |
| CA-005-11 | Mixagem, ganho e mute | OK — 50% → 0,500; mudo → 0,000 |
| CA-005-12 | Proteção de pico | OK — soma 2,3 → pico 0,722; fonte única inalterada |
| CA-005-13 | Sincronização | OK — início do som ±10 ms do corte, inclusive a 2x |
| CA-005-14 | Progresso real | OK — percentual do `-progress`, monotônico (E2E) |
| CA-005-15 | Cancelamento | OK — renderização e finalização; nada publicado |
| CA-005-16 | Integridade | OK — anterior preservado; originais com SHA-256 igual |
| CA-005-17 | Mídia ausente bloqueia | OK — com nome e indicação de religar; não usada não bloqueia |
| CA-005-18 | Verificação com FFprobe | OK — D-049; testes de rejeição |
| CA-005-19 | Fidelidade visual | OK — vermelho/azul/vermelho/preto/verde em instantes definidos |
| CA-005-20 | Fidelidade sonora | OK — tons 330/440/550 Hz medidos no MP4 |
| CA-005-21 | Projeto preservado | OK — arquivo igual após exportar; reabre e edita |
| CA-005-22 | Segurança | OK — testes de IPC (destino do main, payload estrito) |
| CA-005-23 | Qualidade técnica | OK — ver relatório da CARTA 005; intermitência registrada em P-030 |
| CA-005-24 | Documentação | OK — `docs/14` e `docs/15` |
| CA-005-25 | Fluxo completo do MVP | OK — E2E `export.e2e.ts` |

## CARTA 005.2

Estado real: "Lógica OK" = testes automáticos aprovados; "Visual pendente" = depende de conferência no app, que a IA não abriu; E2E escrito e não executado (P-035).

| ID | Critério | Estado |
|---|---|---|
| CA-0052-01 | Detecção de lacunas | Lógica OK; visual pendente |
| CA-0052-02 | Fechar lacuna | Lógica OK; visual pendente |
| CA-0052-03 | Integridade entre faixas | OK — testes de domínio |
| CA-0052-04 | Histórico do fechamento | OK — testes de domínio |
| CA-0052-05 | Seleção visual | Lógica OK; visual pendente |
| CA-0052-06 | Redimensionar por alças | Geometria OK; interação pendente |
| CA-0052-07 | Proporção | OK no MP4 (4:3 e 16:9); monitor pendente |
| CA-0052-08 | Posicionamento | OK no MP4; interação pendente |
| CA-0052-09 | Propriedades numéricas | Domínio OK; visual pendente |
| CA-0052-10 | Reset | Domínio OK; visual pendente |
| CA-0052-11 | Persistência | OK — salvar, reabrir e exportar |
| CA-0052-12 | Compatibilidade | OK — migrações 1→3 e 2→3 |
| CA-0052-13 | Divisão e aparo | OK — domínio e MP4 |
| CA-0052-14 | Pré-visualização | Pendente de conferência visual |
| CA-0052-15 | Exportação | OK — quadros do MP4 |
| CA-0052-16 | Fidelidade | OK — `transform-export.test.ts`, tolerância ±4 px |
| CA-0052-17 | Interface | Pendente de conferência visual |
| CA-0052-18 | Histórico de transformação | Domínio OK; arraste pendente |
| CA-0052-19 | Segurança | OK — proteções sem alteração |
| CA-0052-20 | Regressão | Vitest OK; E2E não executado |
| CA-0052-21 | Qualidade técnica | Typecheck, lint, formatação, build, unitários e integração OK; E2E não executado |
| CA-0052-22 | Fluxo completo | Partes OK por testes; fluxo no app pendente |

## CARTA 005.3
Status honesto: testes lógicos e MP4 foram executados; a interface não foi aberta pela IA.

| ID | Critério | Estado |
|---|---|---|
| CA-0053-01 | Remover faixa vazia | Domínio OK; visual pendente |
| CA-0053-02 | Remoção em lote | Domínio OK; visual pendente |
| CA-0053-03 | Mute individual | OK no MP4; visual pendente |
| CA-0053-04 | Visibilidade individual | OK no MP4 e na regra de prévia; monitor pendente |
| CA-0053-05 | Bloqueio | Domínio OK; teclado usa as mesmas funções; uso real pendente |
| CA-0053-06 | Redimensionamento vertical | Lógica OK; arraste pendente |
| CA-0053-07 | Integridade temporal | OK — preferências não tocam no projeto |
| CA-0053-08 | Recolhimento | Lógica OK; visual pendente |
| CA-0053-09 | Formato horizontal | OK no MP4; monitor pendente |
| CA-0053-10 | Formato vertical | OK no MP4; monitor pendente |
| CA-0053-11 | Formato quadrado | OK no MP4; monitor pendente |
| CA-0053-12 | Formato personalizado | OK — validação e MP4; diálogo pendente |
| CA-0053-13 | Alteração de projeto | OK — domínio e MP4 |
| CA-0053-14 | Guias | Geometria OK; visual pendente |
| CA-0053-15 | Guias fora da exportação | OK por separação de código; medição no MP4 só no E2E não executado |
| CA-0053-16 | Tela cheia | Pendente de conferência no app (P-041) |
| CA-0053-17 | Reprodução | Teclado OK; uso real pendente |
| CA-0053-18 | Persistência | OK — salvar e reabrir; preferências testadas só na lógica |
| CA-0053-19 | Histórico | OK — domínio |
| CA-0053-20 | Compatibilidade | OK — migração 3→4 e testes anteriores |
| CA-0053-21 | Interface | Pendente de conferência visual |
| CA-0053-22 | Exportação | OK — quadros, sonda e áudio do MP4 |
| CA-0053-23 | Segurança | OK — só `fullscreen` concedida; proteções mantidas |
| CA-0053-24 | Qualidade | Typecheck, lint, formatação, build, unitários e integração OK; E2E não executado |
| CA-0053-25 | Fluxo completo | OK sem interface, verificado no MP4; fluxo no app pendente |

## CARTA 005.4
Status honesto: exportação medida em MP4 real; controlador testado com elementos simulados; o app não foi aberto pela IA.

| ID | Critério | Estado |
|---|---|---|
| CA-0054-01 | Camadas simultâneas | Lógica OK; monitor real pendente |
| CA-0054-02 | Vídeo inferior visível | OK no MP4; monitor real pendente |
| CA-0054-03 | Ausência de preto indevido | OK no MP4; monitor real pendente |
| CA-0054-04 | Ordem das faixas | OK — domínio e MP4 |
| CA-0054-05 | Visibilidade | OK — domínio e MP4 |
| CA-0054-06 | Transformação | OK no MP4 (±4 px) |
| CA-0054-07 | Proporção | OK no MP4 |
| CA-0054-08 | Guia vertical | Lógica OK; visual pendente |
| CA-0054-09 | Guia horizontal | Lógica OK; visual pendente |
| CA-0054-10 | Snap | Lógica OK; arraste pendente |
| CA-0054-11 | Guias temporárias | Por código, só no rascunho do arraste; visual pendente |
| CA-0054-12 | Histórico | OK — domínio; arraste pendente |
| CA-0054-13 | Persistência | OK — salvar, reabrir e exportar |
| CA-0054-14 | Exportação | OK — quadros do MP4 |
| CA-0054-15 | Fidelidade | OK — `layers-export.test.ts` |
| CA-0054-16 | Áudio | OK — tons medidos no MP4 |
| CA-0054-17 | Compatibilidade | OK — sem mudança de schema; barras de encaixe agora revelam a faixa de baixo |
| CA-0054-18 | Segurança | OK — sem novas permissões ou canais |
| CA-0054-19 | Qualidade | Typecheck, lint, formatação, build, unitários e integração OK; E2E não executado |
| CA-0054-20 | Fluxo completo | Partes OK por testes; fluxo no app pendente |

## CARTA 006
Status honesto: inferência real e MP4 verificados em um vídeo; o app não foi aberto pela IA.

| ID | Critério | Estado |
|---|---|---|
| CA-006-01 | Elegibilidade | OK — domínio e serviço |
| CA-006-02 | Limite | OK — antes do worker; diálogo pendente |
| CA-006-03 | Vídeo longo aparado | OK — trecho de 6 s de vídeo de 47 s; 20 min só por regra de domínio |
| CA-006-04 | Processamento real | OK — RVM em ONNX Runtime |
| CA-006-05 | Recorte | Parcial — pessoa preservada; defeitos em ombro e cabelo sobre fundo escuro |
| CA-006-06 | Alfa suave | OK — alfa graduado medido |
| CA-006-07 | Estabilidade temporal | OK no vídeo testado (variação máxima 0,7%/quadro no resultado do teste) |
| CA-006-08 | Execução local | OK — sem código de rede; não testado com rede desligada |
| CA-006-09 | Responsividade | Por arquitetura; não observado no app |
| CA-006-10 | Progresso | Lógica OK; visual pendente |
| CA-006-11 | Cancelamento | OK com worker simulado; visual pendente |
| CA-006-12 | Cache | OK — 0,22 s no modelo real |
| CA-006-13 | Invalidação | OK |
| CA-006-14 | Ativação | OK — domínio e controlador; visual pendente |
| CA-006-15 | Composição | OK no MP4 sobre vídeo; monitor pendente |
| CA-006-16 | Reprodução | Pendente de app real (P-049) |
| CA-006-17 | Áudio | OK — domínio e áudio presente no MP4 |
| CA-006-18 | Persistência | OK — salvar e reabrir; cache reconhecido |
| CA-006-19 | Exportação | OK — quadro real extraído |
| CA-006-20 | Fidelidade | OK — pixels do MP4; comparação com monitor pendente |
| CA-006-21 | Qualidade visual | Parcial — um vídeo, sem referência; cenários faltando (P-050) |
| CA-006-22 | Recursos | OK — limites e falhas testados |
| CA-006-23 | Segurança | OK |
| CA-006-24 | Licenciamento | Documentado; parecer pendente (P-052) |
| CA-006-25 | Compatibilidade | OK — migração 4→5 |
| CA-006-26 | Qualidade técnica | Typecheck, lint, formatação, build, unitários, integração e inferência real OK; E2E não executado |
| CA-006-27 | Fluxo completo | Pendente: exige app real |

## CARTA 007
Status honesto: IA real e MP4 verificados; o app não foi aberto pela IA.

| ID | Critério | Estado |
|---|---|---|
| CA-007-01 | Transcrição real | OK — serviço com vídeo real |
| CA-007-02 | Português brasileiro | OK em voz sintética conhecida; fala humana sem referência |
| CA-007-03 | Timestamps | OK |
| CA-007-04 | Execução local | Sem código de rede; não testado com rede desligada |
| CA-007-05 | Responsividade | Por arquitetura; não observado no app |
| CA-007-06 | Cancelamento | OK no serviço; visual pendente |
| CA-007-07 | Painel | Lógica OK; visual pendente |
| CA-007-08 | Correção textual | OK — domínio e persistência |
| CA-007-09 | JSON | OK — construção; diálogo pendente |
| CA-007-10 | Unicode | OK |
| CA-007-11 | Legendas automáticas | OK — domínio e vídeo real |
| CA-007-12 | Timeline | Lógica OK; visual pendente |
| CA-007-13 | Edição no canvas | Pendente de app real |
| CA-007-14 | Transformação | Lógica OK; arraste pendente |
| CA-007-15 | Estilo | OK no MP4; painel pendente |
| CA-007-16 | Sincronização | OK — domínio e quadros do MP4 |
| CA-007-17 | Histórico | OK — domínio |
| CA-007-18 | Persistência | OK |
| CA-007-19 | Formatos de canvas | OK no MP4; monitor pendente |
| CA-007-20 | Exportação MP4 | OK |
| CA-007-21 | Fidelidade | OK — presença e ausência por quadro |
| CA-007-22 | Áudio preservado | OK |
| CA-007-23 | Segurança | OK |
| CA-007-24 | Compatibilidade | OK — migração 5→6 |
| CA-007-25 | Qualidade técnica | Typecheck, lint, formatação, build, unitários, integração e transcrição real OK; E2E não executado |
| CA-007-26 | Fluxo completo | Parcial: sem interface, em vídeo real; app pendente |

## Textos livres (D-098) e alças (D-099)

| Item | Estado |
|---|---|
| Adicionar texto por modelo | Lógica OK; interface pendente |
| Só contorno, caixa e sombra no MP4 | OK — pixels medidos |
| 7 modelos exportam | OK |
| Prévia igual ao MP4 | Pela mesma geometria; não vista no app |
| Alças acompanham a imagem fora do formato | Implementado; não visto no app |

## CARTA 008
Status honesto: domínio, exportação (pixels e som medidos no MP4) e controlador da prévia (elementos simulados) verificados; o app não foi aberto pela IA.

| ID | Critério | Estado |
|---|---|---|
| CA-008-01 | Aplicação | Lógica OK (domínio e alvo); arraste no app pendente |
| CA-008-02 | Inelegibilidade explicada | OK — mensagens do domínio testadas |
| CA-008-03 | Duração da sequência | OK — domínio e contagem de quadros do MP4 |
| CA-008-04 | Material insuficiente | OK — congelamento medido no MP4; aviso no painel não visto no app |
| CA-008-05 | Duração editável | Lógica OK (limites e campo); arraste das bordas não visto no app |
| CA-008-06 | Reconciliação | OK — mover, aparar, dividir, remover, velocidade, FPS e desfazer |
| CA-008-07 | Prévia em reprodução | Pré-carregamento sem seek provado com elementos simulados; fluidez pendente de app real |
| CA-008-08 | Scrub | Estilos a 50% provados com elementos simulados; pixels do Chromium pendentes |
| CA-008-09 | Camadas e transformações | OK no MP4; monitor pendente |
| CA-008-10 | Áudio | OK — amplitudes ±0,02 e potência ±1 dB |
| CA-008-11 | Exportação fiel | OK — 7 efeitos, ±14 por canal |
| CA-008-12 | Bordas | OK no MP4, com som |
| CA-008-13 | Persistência e migração | OK — 7→8 e ida e volta |
| CA-008-14 | Projeto corrompido | OK — descartadas e contadas |
| CA-008-15 | Segurança | OK — sem IPC novo; efeito de lista fechada; hash da mídia igual |
| CA-008-16 | Qualidade técnica | Typecheck, lint, formatação, build, unitários e integração OK; E2E escrito e não executado |
| CA-008-17 | Fluxo completo | Parcial: exportação e domínio OK; app pendente (P-061) |
