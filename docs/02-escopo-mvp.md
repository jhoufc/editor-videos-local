# Escopo MVP
## Núcleo
Transformar clipes locais em uma composição editável e arquivo de vídeo final.
## Obrigatório
- Importar vídeos/áudios suportados, extrair metadados e indicar incompatibilidades.
- Timeline com ao menos 2 faixas de vídeo e 2 de áudio; clipes posicionáveis, arrastáveis e com lacunas.
- Cortar nas bordas e dividir no cursor sem alterar originais.
- Ajustar velocidade em faixa inicial de 0,5x a 2x; áudio acompanha duração e mantém sincronismo, aceitando alteração de tom apenas se registrada como limitação.
- Reproduzir/pausar, posicionar playhead e navegar para frente/trás.
- Prévia com representação coerente da sobreposição: faixa de vídeo superior visível sobre a inferior; áudio das faixas audíveis somado com limitação para evitar clipping.
- Salvar e abrir projeto versionado referenciando mídias por caminho, com aviso de itens ausentes.
- Desfazer/refazer edições da sessão; exportar MP4 1920x1080 com progresso, cancelamento e tratamento de falhas.
## Estado (CARTA 003)
- Feito: 2 faixas de vídeo e 2 de áudio, clipes arrastáveis da biblioteca e entre faixas, lacunas, dividir/aparar sem alterar originais, composição da faixa superior no monitor, áudio de faixas tocado em sincronia básica.
- Pendente: velocidade (UI), mistura com limitação (P-019), exportação.
- Miniaturas (antes "desejável") foram antecipadas por pedido explícito da CARTA 003; waveforms continuam desejáveis.
## Estado (CARTA 004)
- Feito: velocidade 0,5x–2x (domínio, interface, prévia com tom preservado), áudio de vídeos encobertos, volume/mute por faixa, mixagem com limitador medido, religação de mídia ausente, erros de decodificação diferenciados, contrato audiovisual (`docs/14`).
- Pendente: exportação (CARTA 005), troca gapless entre cortes (P-012).
## Estado (CARTA 005)
- Núcleo funcional do MVP concluído: exportar MP4 1920×1080 H.264/AAC com progresso, cancelamento, verificação e publicação segura, seguindo o contrato (`docs/14`, `docs/15`).
- Fora deste núcleo: instalador e distribuição (bloqueados por licença, P-029).
## Desejável após fluxo completo
Atalhos adicionais, thumbnails, waveforms, zoom de timeline e ajuste básico de volume.
## Pós-MVP [FUTURO]
Transições, títulos, legendas, filtros, keyframes, chroma key, proxies, GPU export e múltiplas abas de projetos.
## Possibilidades futuras
Suporte macOS/Linux, exportações 4K, plugins e formatos adicionais.
## Não escopo
Conta, cloud, upload remoto, colaboração, pagamentos, banco remoto, IA, captura ao vivo, edição multicâmera sincronizada.
## Antiescopo
Não começar efeitos nem multiplataforma antes da prova end-to-end de importar-editar-salvar-exportar.
## Acréscimos da CARTA 005.2
Incluídos: fechar lacunas por faixa e em todas as faixas (com intervalo livre), escala e posição do clipe por alças e por campos numéricos, painel de propriedades recolhível. Fora de escopo: rotação, keyframes, máscaras, efeitos, transições, 4K, instalador e autoatualização.

## Acréscimos da CARTA 005.3
Incluídos: gerenciamento completo de faixas (criar, renomear, reordenar, excluir, remover vazias, mute, ocultar, bloquear), altura e recolhimento, formato do projeto (16:9, 9:16, 1:1, 4:3 e personalizado), guias e tela cheia do monitor. Fora do escopo: efeitos, keyframes, transições avançadas, cor, 3D, máscaras, exportação em lote, 4K obrigatório, instalador, autoatualização e nuvem. Forma de onda real ficou adiada (P-040).

## Acréscimos da CARTA 006
Incluída a remoção automática de fundo de pessoas, local, em trechos de até 60 s, experimental. Fora do escopo: remoção genérica, seleção manual, pintura de máscaras, rastreamento, fundos gerados, nuvem, modelos pagos, exportação com alfa e lote.

## Acréscimos da CARTA 007
Incluídas transcrição local de fala por clipe, exportação JSON e legendas editáveis embutidas no MP4. Fora do escopo: tradução, dublagem, clonagem de voz, locutores, karaokê, efeitos 3D, emoções, transcrição remota, publicação automática, SRT e VTT.

## Acréscimos da CARTA 008
Incluídas transições simples entre clipes encostados da mesma faixa de vídeo (Dissolver, Escurecer, Clarear, Cortina ←/→, Deslizar ←/→) e nas bordas dos clipes (Surgir, Sumir), com o som acompanhando, a pedido do usuário (D-100 a D-105). Fora do escopo: zoom, giro, 3D, desfoque, brilho, shaders, transições em faixas de áudio, legendas ou títulos, curvas de aceleração, alinhamento da transição, presets importados e keyframes.
