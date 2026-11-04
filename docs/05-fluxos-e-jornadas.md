# Fluxos e jornadas
## Atores e permissões
Um único ator: editor local. Pode criar, editar, salvar e exportar projetos; sem níveis de usuário, login ou acesso remoto.
## Jornada principal
1. Iniciar aplicativo e escolher Novo projeto.
2. Selecionar mídia local; FFprobe valida metadados.
3. Criar faixas e inserir clipes nos tempos desejados.
4. Arrastar, cortar, dividir, ajustar velocidade.
5. Pré-visualizar com play/pause, seek e áudio.
6. Salvar projeto `.clarocut` (JSON; D-003).
7. Escolher exportação MP4 1080p, acompanhar andamento, abrir arquivo final.
## Jornada de edição implementada (CARTA 002)
Importar → "Inserir na faixa" (fim da faixa) → clipe aparece no monitor → Espaço/▶ reproduz e pausa → clicar/arrastar na régua posiciona o playhead (←/→ por quadro) → clicar no clipe seleciona (clique no vazio desmarca) → "Dividir no playhead" (S) → arrastar o clipe move; arrastar as bordas apara (Esc cancela) → Ctrl+Z/Ctrl+Y → Salvar → Fechar → Abrir. Operação inválida mostra mensagem e não altera o projeto.
## Jornada multifaixa (CARTA 003)
Importar → arrastar o cartão da mídia até a faixa e o instante desejados (fantasma azul = válido, vermelho = inválido; Esc cancela) → miniaturas aparecem no clipe → arrastar outro vídeo para "Vídeo 2" (camada superior) → o monitor mostra a camada de cima e, nas lacunas dela, a de baixo → arrastar áudio para "Áudio 1/2" → arrastar clipes para outra faixa compatível → Ctrl+Z/Ctrl+Y → Salvar → Fechar → Abrir.
## Jornada de áudio e velocidade (CARTA 004)
Selecionar clipe → "Velocidade" (0,5x…2x; "1x" volta ao normal) → o clipe muda de duração e mostra o selo da velocidade → sobrepor vídeos: a imagem é da camada de cima e o som de todas as faixas → em cada faixa, "M" silencia e o controle ajusta o volume (0–200%) → o medidor "Saída" mostra o pico e quando o limitador atua → mídia ausente: "Localizar…" → escolher o arquivo → validação → clipes preservados.
## Jornada de exportação (CARTA 005)
"Exportar vídeo" → conferir formato, resolução, fps e duração → "Escolher destino…" (diálogo nativo) → se o arquivo existir, marcar "Substituir" → "Iniciar exportação" → validando → renderizando (percentual real) → verificando → concluída → "Mostrar na pasta". "Cancelar exportação" a qualquer momento antes de publicar não deixa arquivo novo nem altera o anterior.
## Fluxos alternativos
- Mídia inválida: erro específico; não inserir item.
- Mídia movida: projeto abre com aviso; localizar novo caminho; nenhuma exclusão automática.
- Projeto alterado: confirmação antes de descartar (Novo, Abrir, Fechar e fechar a janela).
- Exportação com mídia usada ausente: bloqueada com o nome da mídia e a indicação de religar.
- Codec não decodificável pela prévia: mensagem no monitor; edição continua possível.
- Velocidade que faria o clipe sobrepor o próximo: aviso e nada muda.
- Substituto incompatível na religação: "Não religado: …" e nada muda.
- Áudio não decodificável: ⚠ no cabeçalho da faixa.
- Soltar mídia em faixa incompatível ou sobre outro clipe: aviso "Não inserido: …" e nada muda.
- Destino existente: cancelar ou autorizar substituição.
- Cancelamento de exportação: interromper processo filho e limpar temporário.
## Estados
Projeto: novo -> modificado -> salvo; projeto inválido requer recuperação.
Mídia: importando -> pronta / inválida / ausente.
Exportação: ociosa -> preparando -> processando -> concluída / falha / cancelada.
## Exceções
Caminho inacessível, arquivo corrompido, mídia sem trilha de vídeo, FFmpeg ausente, espaço insuficiente e timestamps inconsistentes geram mensagens claras.
