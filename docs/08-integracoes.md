# Integrações
## FFprobe (local)
Objetivo: ler duração, faixas, codecs e dimensões de mídia. Direção: main -> subprocesso -> JSON local. Autenticação/webhook/endpoints: não aplicável. Falha: timeout/exit code -> mensagem e mídia inválida. Retentativa: manual. Não registrar conteúdo.
## FFmpeg (local)
Objetivo: gerar renderização e medir progresso. Direção: main -> subprocesso -> arquivo temporário. Sem autenticação, API remota ou webhook. Cancelamento mata processo; não presumir idempotência de job, mas usar IDs e nomes temporários exclusivos. Falha devolve código de erro e preserva destino. Limites: disco, CPU, codecs e licença da build; custos monetários não definidos. [PENDÊNCIA] seleção e distribuição do binário/codificadores.
## Sistema de arquivos do SO
Diálogos para entrada, projeto e destino; permissões herdadas do usuário do SO. Expor apenas operações específicas via preload.
## Integrações futuras
Nenhuma rede, pagamentos, contas, IA, APIs ou uploads no MVP.
