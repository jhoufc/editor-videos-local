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
