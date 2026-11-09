# Integrações
## FFprobe (local)
Objetivo: ler duração, faixas, codecs e dimensões de mídia. Direção: main -> subprocesso -> JSON local. Autenticação/webhook/endpoints: não aplicável. Falha: timeout/exit code -> mensagem e mídia inválida. Retentativa: manual. Não registrar conteúdo.
## FFmpeg (local)
Objetivo: gerar renderização e medir progresso. Direção: main -> subprocesso -> arquivo temporário. Sem autenticação, API remota ou webhook. Cancelamento mata processo; não presumir idempotência de job, mas usar IDs e nomes temporários exclusivos. Falha devolve código de erro e preserva destino. Limites: disco, CPU, codecs e licença da build; custos monetários não definidos. Implementado na CARTA 005 (`docs/15`): `libx264` + `aac`, progresso por `-progress pipe:1`, cancelamento, verificação com FFprobe. Ambiente verificado: 8.1.2 gyan.dev, GPL v3. [PENDÊNCIA BLOQUEANTE P-029] seleção e distribuição do binário.
## Web Audio (Chromium do Electron, local)
Mixagem da prévia (D-037). Sem rede. Exige CORS do esquema `claro-media` restrito à origem do app. Parâmetros de limitador e compensação em `src/renderer/playback/mix.ts`.
## Sistema de arquivos do SO
Diálogos para entrada, projeto e destino; permissões herdadas do usuário do SO. Expor apenas operações específicas via preload.
## Integrações futuras
Nenhuma rede, pagamentos, contas, IA remota, APIs ou uploads no MVP.

## ONNX Runtime (local)
Inferência do RVM em processo separado (`onnxruntime-node`, MIT), só CPU. Sem rede em execução. Pesos instalados pelo usuário e conferidos por SHA-256 (`docs/20`).

## Whisper via FFmpeg (local)
Filtro `whisper` do FFmpeg, modelo `ggml-small.bin` (MIT), só CPU, sem rede em execução. Requer a compilação full do FFmpeg (`docs/21`).
