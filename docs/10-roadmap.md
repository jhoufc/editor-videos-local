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
- Próximo: F4 — distribuição, bloqueada por P-029 (licença do FFmpeg).
## Regras de execução por IA
Ler CLAUDE.md e documentos antes de cada etapa; não avançar fase com falhas; registrar decisões no docs/13; executar testes e atualizar documentação.
