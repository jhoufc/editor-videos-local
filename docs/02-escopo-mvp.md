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
