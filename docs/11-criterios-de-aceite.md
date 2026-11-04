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
