# Transformações e edição essencial

Lacunas e enquadramento do clipe (CARTA 005.2). Complementa o contrato audiovisual (`docs/14`) e a exportação (`docs/15`).

Implementação de referência: `src/domain/transform.ts`, `src/domain/gaps.ts`, `setClipTransform` em `src/domain/edit.ts`. Testes: `tests/unit/gaps-transform.test.ts`, `tests/integration/transform-export.test.ts`, `tests/e2e/essentials.e2e.ts`.

## 1. Modelo de escala

- `Clip.transform.scale`: número uniforme, sem eixos independentes; não existe esticamento.
- **Escala 1 (100%) é o enquadramento padrão**: a imagem inteira encaixada no canvas, sem distorção e com barras pretas. Projetos antigos mantêm o enquadramento.
- 0,5 = metade da largura e da altura do encaixe; 2 = o dobro, com corte nas bordas do canvas.
- Faixa aceita: 10% a 400% (hipótese de produto, T8). NaN, infinito, zero, negativos e valores fora da faixa são rejeitados.
- A escala é arredondada a 0,01% nos arrastes. Não altera duração, velocidade nem posição temporal.

## 2. Modelo de posição

- `Clip.transform.x` e `.y`: deslocamento do **centro da imagem** em relação ao **centro do canvas**, em pixels lógicos do projeto, inteiros. X cresce para a direita e Y para baixo. (0, 0) = centralizado.
- Limites: ±9600 nos dois eixos (D-070), fixos para que mudar o formato nunca invalide uma transformação.
- A imagem pode ficar parcial ou totalmente fora do canvas. A parte de fora é cortada; totalmente fora, o quadro fica preto.

## 3. Coordenadas canônicas

O canvas lógico é o formato do projeto (padrão 1920×1080; `docs/18`), independente da janela. Geometria única em `transformedBox`:

```
encaixe = maior retângulo com a proporção da mídia dentro do canvas
largura = encaixe.largura × escala       altura = encaixe.altura × escala
canto X = (1920 − largura) / 2 + x       canto Y = (1080 − altura) / 2 + y
```

Pixels CSS nunca são persistidos: o arraste converte o movimento na tela pela largura atual do canvas (`screenDeltaToCanvas`). O zoom da timeline não tem relação com a escala do clipe; o monitor não tem zoom próprio.

## 4. Comportamento do monitor

- `.canvas` é um retângulo real na proporção do projeto, centralizado na área do monitor, com recorte igual ao da exportação.
- O `<video>` tem o tamanho do canvas com `object-fit: contain` (= escala 1) e recebe `translate(x%, y%) scale(s)`. Percentuais são relativos ao próprio elemento, logo o enquadramento não depende do tamanho da janela (`previewCss`).
- A transformação é aplicada à imagem real pelo controlador de reprodução, com ou sem controles visíveis.
- A caixa de transformação aparece com o clipe **selecionado**, **visível no playhead** e o vídeo **pausado**. Durante a reprodução ela não existe, então nenhuma interação começa por acidente.
- Arrastar a imagem posiciona; arrastar um canto escala pela distância ao centro da imagem, mantendo a proporção. Esc ou perda de foco cancelam.
- As alças ficam na quina real da imagem, mesmo fora do formato, e só param na borda visível do monitor, para continuarem alcançáveis (D-099).
- Durante o arraste só muda o estilo do `<video>`: sem histórico, seek, grafo de áudio ou processo FFmpeg.

## 5. Comportamento da exportação

Por fatia de vídeo do plano (`VideoSegment.transform`):

| Enquadramento | Cadeia |
|---|---|
| Padrão | Velocidade → pixels quadrados → `scale` (encaixe) → `pad` preto → `fps` → N quadros (cadeia anterior) |
| Transformado | Velocidade → pixels quadrados → `scale` (caixa 1920·s × 1080·s, proporcional) → `fps` → `overlay` sobre `color=black` em `(W−w)/2+x`, `(H−h)/2+y` → N quadros |

`overlay` aceita coordenadas negativas e recorta nas bordas. O filtro entrou na lista de filtros exigidos. A proporção vem das dimensões reais da entrada, com SAR resolvido pelo FFmpeg.

## 6. Composição de camadas

A regra D-064 foi substituída na CARTA 005.4: um clipe superior reduzido revela as faixas de baixo, na prévia e na exportação. Ver `docs/19`.

## 7. Limites

- Sem rotação, perspectiva, keyframes, máscaras ou opacidade.
- Prévia e exportação diferem em filtros de reamostragem e em até ±4 px medidos no MP4. A prévia não foi medida por pixels nesta etapa: a equivalência vem da mesma geometria, e a conferência visual é manual.
- Na troca de clipe, o novo enquadramento é aplicado no início do seek; por alguns milissegundos pode aparecer o quadro anterior com o novo enquadramento.
- Alterar valores no painel durante a reprodução confirma a edição, e `setProject` reposiciona o vídeo: é uma pequena interrupção, sem efeito no resultado.
- A 400% cada quadro é escalado a 7680×4320 antes do recorte: exportação ~2,4 vezes mais lenta (seção 12).

## 8. Detecção de lacunas

Lacunas **não** são persistidas: são derivadas das posições e durações (`trackGaps`, `emptyRegionAt`).

| Região | Fechável | Observação |
|---|---|---|
| `leading`: antes do primeiro clipe | Sim | O primeiro clipe vai ao instante 0 |
| `between`: entre dois clipes | Sim | Informa clipes anterior e seguinte |
| `trailing`: depois do último clipe | Não | Nada a deslocar; não aparece como lacuna |
| `empty-track`: faixa sem clipes | Não | Idem |

`coveredElsewhere` indica conteúdo de outra faixa no intervalo. Isso não impede fechar na faixa, mas bloqueia o fechamento global. A duração da sequência continua sendo o maior fim de clipe: o espaço de rolagem depois dele não conta.

Interface: feedback tracejado com a duração só sob o cursor; clicar seleciona. A seleção de lacuna exclui a de clipe e guarda apenas um ponto: a lacuna é recalculada do projeto atual.

## 9. Fechamento de lacunas

- **Nesta faixa** (`closeGap`): desloca os clipes posteriores da faixa pela duração da lacuna. Só `timelineStartUs` muda; duração, origem, velocidade e transformação são preservadas; outras faixas não mudam.
- **Em todas as faixas** (`closeGapAllTracks`): só com o intervalo livre em **todas** as faixas. Nenhum clipe é cortado; deslocados mantêm o sincronismo relativo. Move outras faixas? Pede confirmação com o impacto. Bloqueado? A ação fica desabilitada com a explicação.
- **Grade de quadros**: o novo início é o fim exato do clipe anterior, que pode não estar na grade (`docs/14`, seção 1). É a mesma regra do ímã (D-013). Arredondar deixaria um resíduo impossível de fechar. A exportação quantiza por quadro mais próximo.
- **Ações**: botão na lacuna selecionada, "Fechar lacuna" na barra de edição, painel de propriedades e Delete. Delete segue a seleção, que é exclusiva: lacuna fecha, clipe sai.

## 10. Histórico e persistência

- Cada fechamento e cada transformação confirmada é **uma** entrada do histórico. Arrastes e o controle deslizante só confirmam ao soltar.
- Schema 3: `Clip.transform` em todos os clipes (sem efeito nos de áudio; `setClipTransform` os recusa).
- Dividir: os dois lados herdam a transformação. Aparar, mover e mudar velocidade a preservam.
- A mídia original nunca é escrita: tudo é metadado do projeto.

## 11. Compatibilidade

- Migração 2 → 3: `transform = { scale: 1, x: 0, y: 0 }` em cada clipe sem o campo. Campos desconhecidos são preservados (D-016).
- Enquadramento padrão usa a mesma cadeia FFmpeg anterior.
- Versões antigas recusam schema 3 com a mensagem de versão mais nova.

## 12. Critérios de teste e medições

| Camada | Comprova |
|---|---|
| Unitário | Detecção por tipo de região, fechamento, integridade, histórico, seleção exclusiva, validação, limites, geometria, migração, persistência, divisão, aparo, movimento, velocidade, filtergraph |
| Integração (FFmpeg real) | Quadros decodificados do MP4: 50%, 4:3, 200%, 400%, deslocamentos, fora do canvas, salvar/reabrir, camadas, divisão, áudio e mídia intacta |
| E2E (`essentials.e2e.ts`) | **Escrito e não executado**, por decisão do usuário de não abrir o app nos testes da IA |

Medições (quadros exportados, tolerância ±4 px): todos os cenários dentro da tolerância.

Custo de codificação, 10 s de 1080p30, `medium`/CRF 18, um processo por exportação:

| Enquadramento | Tempo |
|---|---|
| Padrão | 2,3 s |
| 50% | 1,8 s |
| 400% | 5,5 s |

Desempenho interativo (arrastes longos, muitos clipes, troca de seleção) não foi medido no app.
