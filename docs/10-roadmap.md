# Roadmap — O do CLARO
## Fase 0 — Fundação
Entregas: Electron + React + TS, API IPC restrita, domínio Project/Track/Clip, testes, lint e build. Dependência: stack validada. Pronto: app abre e testes passam.
## Fase 1 — Primeiro fluxo de valor
Entregas: escolher arquivo, FFprobe real, projeto JSON, uma faixa, timeline e preview simples. Dependência: F0. Pronto: importar e reabrir sem perda.
## Fase 2 — Edição multifaixa
Entregas: múltiplas faixas, drag, seek, trim, split, speed, desfazer/refazer, preview e áudio sincronizados. Dependência: F1. Pronto: testes RN-003 a RN-007.
## Fase 3 — Renderização Full HD
Entregas: composição FFmpeg, exportação 1080p, áudio, progresso, cancelamento e erro. Dependência: F2. Pronto: arquivo exportado reproduz timeline e CA-008.
## Fase 4 — Distribuição
Entregas: revisão licença/codecs, instalador, verificações offline, hardware e regressão. Dependência: F3. Pronto: instalação em máquina limpa sem dependência de rede.
## Estado atual (CARTA 001, 2026-11-03)
- F0 concluída: app Electron/React/TS abre em dev e build; IPC restrito; domínio; lint, typecheck, testes e build verdes.
- F1 parcial: FFprobe real, projeto `.clarocut` versionado com escrita atômica, uma faixa de vídeo, timeline estática. Faltam preview (P-006) e religação de mídia (P-007).
## Estado atual (CARTA 002, 2026-11-03)
- F1 concluída: prévia real por `claro-media://` (P-006 resolvida). Religação de mídia (P-007) segue pendente.
- F2 parcial: uma faixa de vídeo com monitor, play/pausa, playhead, régua, zoom, seleção, dividir, aparar, mover, remover e desfazer/refazer; salvar/reabrir preserva tudo (E2E real). Faltam multifaixa, áudio separado, velocidade na UI e mistura (P-014 a P-016).
## Estado atual (CARTA 003, 2026-11-03)
- F2 avançada: Vídeo 1/2 + Áudio 1/2, arrastar da biblioteca, miniaturas reais, mover entre faixas, composição da camada superior, áudio por faixa, histórico e persistência verificados por E2E real.
- Pendente para fechar F2: velocidade na UI (P-015), regra final de áudio de vídeo encoberto (P-018), limitador de soma (P-019), religar mídia (P-007).
## Estado atual (CARTA 004, 2026-11-04)
- F2 concluída para a prévia: velocidade, áudio multifaixa mixado com limitador, áudio encoberto, volume/mute, religação, contrato audiovisual (`docs/14`).
- Próximo: F3 — exportação MP4 1080p seguindo `docs/14` (CARTA 005).
## Estado atual (CARTA 005, 2026-11-04)
- F3 concluída: exportação MP4 1080p H.264/AAC com progresso, cancelamento, verificação e publicação segura; núcleo funcional do MVP completo (importar → editar → exportar).
- Próximo: F4 — distribuição (revisto pela D-068).
## Estado atual (CARTA 005.2, 2026-11-06)
- Ferramentas essenciais: lacunas, escala e posição (monitor, painel, persistência e exportação medida no MP4) e refino da interface. Conferência visual e E2E pendentes (P-035).
- Distribuição: código-fonte no GitHub, sem instalador obrigatório (D-068). Antes de publicar: P-034. Próximo sugerido: homologar a interface e preparar o repositório público.
## Regras de execução por IA
Ler CLAUDE.md e documentos antes de cada etapa; não avançar fase com falhas; registrar decisões no docs/13; executar testes e atualizar documentação.

## Estado atual (CARTA 005.3, 2026-11-06)
- Faixas, altura, formatos, guias e tela cheia implementados. Lógica e exportação medidas no MP4; interface não aberta pela IA (P-039). Forma de onda adiada (P-040).
- Próximo sugerido: homologar a interface das CARTAS 005.2 e 005.3 e preparar o repositório público (P-034).

## Estado atual (CARTA 005.4, 2026-11-06)
- Composição em camadas na prévia e na exportação, com guias e encaixe de centro. Exportação medida em pixels do MP4; monitor real e E2E pendentes (P-045).
- Próximo sugerido: homologar no app as CARTAS 005.2 a 005.4 e preparar o repositório público (P-034).

## Estado atual (CARTA 006, 2026-11-06)
- Remoção de fundo local, experimental: inferência e exportação verificadas com vídeo real; monitor real pendente (P-049), qualidade avaliada em um vídeo (P-050).
- Próximo sugerido: homologar no app as CARTAS 005.2 a 006; depois, CARTA 006.1 de qualidade.

## Estado atual (CARTA 007, 2026-11-08)
- Transcrição local e legendas: IA real e MP4 verificados; interface não aberta pela IA (P-054).
- Próximo sugerido: homologar no app as CARTAS 005.2 a 007 antes de novas funções.
