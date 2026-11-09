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
## Fechar lacuna e enquadrar (CARTA 005.2)
1. Passar o mouse entre dois clipes mostra a lacuna e sua duração; clicar seleciona.
2. "Fechar lacuna" (na lacuna, na barra ou no painel) ou Delete aproxima os clipes seguintes da faixa. "Fechar em todas as faixas" exige intervalo livre e confirma quando move outras faixas.
3. Selecionar um clipe de vídeo, pausar com o playhead sobre ele e arrastar a imagem ou um canto no monitor; ou digitar escala e posição no painel.
4. "Centralizar" e "Restaurar" voltam ao padrão. Ctrl+Z desfaz cada ação. Salvar, reabrir e exportar mantêm o enquadramento.

## Organizar faixas e formato (CARTA 005.3)
1. Usuário escolhe o formato em "Formato" na barra superior; com clipes na timeline, confirma o aviso de enquadramento.
2. Ajusta altura pela alça do cabeçalho ou recolhe faixas; o tempo dos clipes não muda.
3. Usa mute, ocultar e bloquear no cabeçalho, e o menu `⋯` ou o botão direito para as demais ações.
4. Remove faixas vazias pelo menu; Ctrl+Z desfaz a operação inteira.
5. Liga guias no monitor ou com G; elas não vão para o vídeo.
6. Assiste em tela cheia com o botão ou F; Esc volta ao editor no mesmo ponto.
7. Exporta no formato do projeto.

## Compor vídeos e centralizar (CARTA 005.4)
1. Usuário coloca dois vídeos em faixas diferentes, sobrepostos no tempo.
2. Seleciona o superior na timeline e reduz a escala: o inferior aparece ao redor.
3. Com o vídeo pausado, arrasta a imagem; perto dos centros, a linha aparece e a imagem encaixa. Alt move livremente; Esc cancela.
4. Solta: uma entrada no histórico.
5. Salva, reabre e exporta: o MP4 traz a mesma composição.

## Remover fundo (CARTA 006)
1. Usuário corta um trecho de até 60 s e seleciona o clipe.
2. No painel de propriedades, aciona "Remover fundo…".
3. Se preciso, instala o modelo por "Localizar modelo…".
4. Processa, acompanha o progresso e pode cancelar.
5. Vê a pessoa sobre a faixa de baixo; "Fundo removido" liga e desliga.
6. Salva e exporta; se o resultado sumiu, reprocessa ou desliga o efeito.

## Transcrever e legendar (CARTA 007)
1. Usuário seleciona um clipe e abre a aba Transcrição.
2. Escolhe o idioma e transcreve; pode cancelar.
3. Clica nos horários para navegar e corrige o texto.
4. Exporta JSON e gera legendas.
5. Clica na legenda no monitor, arrasta, redimensiona ou edita com duplo clique.
6. Ajusta tempos na faixa de legendas e o visual em Propriedades.
7. Salva e exporta o MP4 com as legendas embutidas.
