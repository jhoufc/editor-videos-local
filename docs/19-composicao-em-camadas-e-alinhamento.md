# Composição em camadas e alinhamento

Vários vídeos ao mesmo tempo no canvas e guias inteligentes de centralização (CARTA 005.4). Substitui a regra D-064 e complementa `docs/14`, `docs/15`, `docs/17` e `docs/18`.

Implementação de referência: `resolveLayers` em `src/domain/preview.ts`, `buildRenderPlan` em `src/domain/render-plan.ts`, `buildRenderCommand` em `src/adapters/ffmpeg/render-command.ts`, `PlaybackController` e `snapToCenter` em `src/domain/transform.ts`. Testes: `tests/unit/preview-layers.test.ts`, `tests/integration/layers-export.test.ts`, `tests/e2e/layers.e2e.ts`.

## 1. Causa do fundo preto

O preto não vinha de um único filtro. A regra estava de ponta a ponta:

| Ponto | Comportamento antigo |
|---|---|
| Domínio | `resolvePreview` parava na primeira faixa com clipe e devolvia uma camada |
| Monitor | Um único `<video>` sobre fundo preto |
| Exportação | Cada fatia usava um clipe, com `pad` ou `overlay` sobre `color=black`; as faixas de baixo nem entravam no comando |

## 2. Composição de várias camadas

`resolveLayers(project, t)` devolve as camadas ativas **de baixo para cima**. Cada uma traz clipe, mídia, faixa, instante de origem, fim e área nominal no canvas. É a mesma função para prévia e exportação, sem regras próprias de velocidade ou aparo na interface.

`resolvePreview` continua existindo e é a camada superior: define o relógio e o estado do monitor.

## 3. Ordem visual

Segue `Track.order`, nunca o nome. Faixa sem clipe no instante não contribui. Faixa oculta também não, mas segue no áudio.

## 4. Regiões transparentes e fundo do canvas

Um clipe só cobre os pixels da própria imagem. A área fora dela, inclusive as barras de encaixe de um vídeo 4:3 em canvas 16:9, mostra a camada de baixo. Barras pretas gravadas na própria mídia são pixels da mídia e cobrem normalmente.

O preto existe uma vez, abaixo de todas as camadas, e aparece só onde nenhuma camada tem conteúdo.

**Efeito em projetos antigos:** valores salvos não mudam, mas um clipe superior com barras de encaixe agora mostra a faixa de baixo nessas barras. É o comportamento pedido (R2).

## 5. Escala e posição

Sem mudança no modelo nem no schema: `Clip.transform` continua igual (`docs/17`). Opacidade é sempre 100%, sem controle ajustável.

**Canal alfa da mídia:** a exportação usa yuv420p e descarta o alfa, então a imagem fica opaca. O Chromium pode respeitar alfa em WebM VP9, e nesse caso prévia e exportação divergem (P-046).

## 6. Prévia

- Um `<video>` por faixa de vídeo, sempre mudo, empilhado por `z-index` dentro de `.canvas-image`.
- O React só monta os elementos. Fonte, tempo, seek, visibilidade e empilhamento pertencem ao `PlaybackController`.
- Área vazia do `<video>` é transparente, inclusive as barras do `object-fit: contain`.
- Trocar de camada não recarrega a mídia que já está no elemento.
- Limite prático de **4 camadas simultâneas** na prévia: as superiores são mantidas e o monitor avisa. A exportação inclui todas. O número é hipótese, não medição (P-047).
- A caixa de transformação vale para qualquer camada ativa selecionada na timeline, mesmo encoberta.
- Clipe com mídia ausente não vira camada. Se for o superior, o monitor mostra o aviso sobre as camadas de baixo; a exportação continua bloqueada.

## 7. Sincronização

O relógio vem do `<video>` da camada superior. Camadas inferiores seguem a mesma política das vozes de áudio: desvio acima de 40 ms → ajuste de taxa de até ±4%; acima de 200 ms → seek, no máximo um a cada 800 ms por elemento. A prévia não é quadro-exata (`docs/14`). Quando a camada superior termina, só ela é trocada: as demais seguem sem seek.

O som não mudou: continua nas vozes do mixer, então adicionar superfícies de imagem não duplica áudio.

## 8. Exportação

| Fatia | Cadeia |
|---|---|
| Sem camada | `color=black` |
| Uma camada | Cadeia anterior (`pad`, ou `overlay` se transformada) |
| Duas ou mais | `color=black` com N quadros exatos, depois um `overlay` por camada, de baixo para cima |

Na fatia composta, cada clipe é escalado para a própria imagem, sem `pad`. O preto define a duração; camada mais curta segura o último quadro (`eof_action=repeat`). A origem de cada camada é calculada por fatia, com aparo e velocidade próprios. `overlay` recorta nas bordas e aceita posição negativa.

**Sem omissão de camadas cobertas (D-082):** o projeto guarda dimensões codificadas, sem rotação nem SAR. Omitir uma camada "totalmente coberta" faria um vídeo de celular em pé esconder o fundo por engano. Por isso, clipes totalmente cobertos também são decodificados, com custo extra (P-048).

## 9. Guias inteligentes

Duas linhas temporárias, separadas das guias fixas da CARTA 005.3:

- Linha **vertical**: centro horizontal da imagem alinhado ao do canvas.
- Linha **horizontal**: centro vertical alinhado.

Como `x` e `y` são o deslocamento do centro da imagem ao centro do canvas, alinhado significa valer 0, em qualquer escala ou proporção. As linhas ficam no monitor, sem capturar o ponteiro, e só existem durante o arraste de posição. Não aparecem em tela cheia nem no vídeo.

## 10. Encaixe

- Tolerância de 8 px de tela (`CENTER_SNAP_SCREEN_PX`), convertida para pixels lógicos pelo tamanho atual do canvas. Hipótese de UX.
- Sem estado: cada movimento parte da posição bruta do ponteiro, então afastar além da tolerância solta o encaixe, sem salto acumulado.
- **Alt** desliga o encaixe durante o arraste; só o centro exato acende a guia.
- Só no arraste de posição. Redimensionar pelas alças não encaixa.
- O resultado é `x = 0` ou `y = 0`, o mesmo estado lógico de Centralizar.

## 11. Histórico e persistência

Arrastar atualiza só o rascunho visual. Soltar confirma uma entrada; Esc ou perda de foco restauram. Não há novo dado persistente: schema 4 sem alteração, nenhuma migração.

## 12. Testes

| Camada | Comprova |
|---|---|
| Unitário, domínio | Camadas ativas, ordem, lacuna, oculta, velocidade, geometria, encaixe, conversão de coordenadas, histórico, compatibilidade |
| Unitário, controlador | `PlaybackController` real sobre elementos simulados: empilhamento, mudo, relógio, correção de desvio, sem recarregar mídia, erro em camada inferior |
| Integração (FFmpeg real) | Cenários A a E, 3 camadas, barras de encaixe, fundo preto, aparo, velocidade, camada parcial, vertical, salvar/reabrir, mídia intacta, por pixels e áudio decodificados |
| E2E (`layers.e2e.ts`) | **Escrito e não executado**, por decisão do usuário de não abrir o app nos testes da IA. Inclui captura de pixels do monitor |

O controlador simulado **não prova pixels do Chromium**: a composição no monitor real está pendente de conferência (P-045).

Custo medido: 10 s de 1080p30, `medium`/CRF 18, camadas reduzidas a 40%:

| Camadas | Tempo |
|---|---|
| 1 | 3,3 s |
| 2 | 4,3 s |
| 3 | 4,9 s |

Desempenho interativo com vídeos simultâneos não foi medido.

## 13. Limitações

- A prévia de vários vídeos depende do decodificador da máquina; pode haver queda de quadros e desvio perceptível em mídia pesada.
- A primeira aparição de uma camada espera a URL e o carregamento da mídia; nesse intervalo, a de baixo fica à vista.
- A prévia na régua mostra só a camada superior.
- Cada fatia reabre as entradas, então muitos cortes em muitas camadas pesam (P-031).
- Clique no monitor não seleciona camada: a seleção é pela timeline.

## 14. Remoção de fundo

Camadas com alfa real vêm da CARTA 006 (`docs/20`): o resultado é composto com a mesma ordem e geometria. P-046 continua valendo para mídia importada com alfa próprio.

## 15. Legendas

Legendas ficam acima de todas as camadas e reutilizam o encaixe de centro desta CARTA (`docs/21`).
