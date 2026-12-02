# PROMPT CARTA 008 — TRANSIÇÕES ENTRE CLIPES COM FIDELIDADE ENTRE PRÉVIA E EXPORTAÇÃO

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, editor desktop de vídeo, local e não destrutivo, construído com Electron, React, TypeScript, FFmpeg e FFprobe.

O projeto evoluiu pelas CARTAS 001 a 007: timeline multifaixa, velocidade, mixagem, exportação Full HD, transformações, gerenciamento de faixas e formatos, composição em camadas, remoção de fundo com IA local, transcrição, legendas e textos livres (D-098). O schema atual é a **versão 7**. As últimas entradas registradas são **D-099** e **P-060**.

Antes de implementar, inspecione o estado real do repositório. Não presuma o relatado.

### Problema

Hoje a passagem de um clipe para o seguinte é sempre um corte seco. O usuário iniciante quer suavizar essas passagens com efeitos simples e reconhecíveis — dissolver, escurecer, deslizar — e ver na prévia exatamente o que sairá no MP4.

Transições são, tecnicamente, a primeira funcionalidade em que **dois trechos de uma mesma faixa aparecem ao mesmo tempo**. Isso toca invariantes antigas do projeto e é a principal fonte de risco desta CARTA.

### Fatos do código que condicionam o desenho

Confirme cada item antes de planejar:

1. **Sem sobreposição na mesma faixa.** `insertClip`, `moveClip`, `commitClips` e `rangeIsFree` (`src/domain/edit.ts`) garantem que clipes de uma faixa não se sobrepõem.
2. **Um `<video>` por faixa de vídeo na prévia** (D-080, `src/renderer/playback/playback-controller.ts`), sempre mudo; o relógio vem da camada superior.
3. **Uma voz de áudio por faixa** (`src/renderer/playback/audio-engine.ts`): um elemento e um `GainNode` por `trackId`.
4. **Limite de 4 camadas na prévia** e desempenho com vários vídeos simultâneos não medido (P-047).
5. **Plano de renderização fatiado** (`src/domain/render-plan.ts`): a timeline é cortada nas bordas dos clipes; cada fatia é `black`, `clip` ou `layers`, resolvida por `resolveLayers` — a mesma função do monitor.
6. **Quantização ao quadro mais próximo** (D-044) e tempo canônico em microssegundos inteiros.
7. **Reconciliação no reducer** (`reconcileCaptions`, D-092, `src/renderer/editor/editor-state.ts`): o padrão aprovado para manter entidades dependentes coerentes após qualquer edição.
8. **Remoção de fundo** produz clipes com alfa (VP9) lidos por `libvpx-vp9`; a saída é `yuv420p` (P-046).
9. **Escopo declarado:** `docs/00-visao-geral.md` e `docs/02-escopo-mvp.md` colocam transições fora do MVP. Esta CARTA amplia o escopo **a pedido do usuário** e isso precisa ser registrado.

### Objetivo

Permitir que o usuário aplique, ajuste e remova transições entre dois clipes adjacentes de uma mesma faixa de vídeo, e transições de entrada/saída nas bordas de um clipe, com:

- Catálogo pequeno e bem executado.
- Duração editável.
- Prévia fiel em tempo real.
- Exportação equivalente.
- Áudio coerente com a imagem.
- Desfazer/refazer, persistência e migração de projetos antigos.

### Princípios

1. Edição não destrutiva: a transição é metadado, nunca altera mídia.
2. **A duração da sequência não muda** ao aplicar ou remover uma transição.
3. Uma única fonte de verdade da geometria/opacidade da transição, compartilhada entre prévia e exportação.
4. Poucos efeitos, todos com equivalência demonstrável prévia × MP4.
5. Falhar de forma explícita: se uma transição não puder ser aplicada, dizer por quê.
6. Nenhuma mudança silenciosa no posicionamento dos clipes.
7. Offline; nada baixado pelo app.

### Fontes de verdade

Leia obrigatoriamente:

- `CLAUDE.md`, `README.md`
- `docs/00-visao-geral.md`, `docs/02-escopo-mvp.md`
- `docs/03-requisitos.md`, `docs/04-regras-de-negocio.md`, `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`, `docs/07-modelo-de-dados.md`
- `docs/09-seguranca-e-riscos.md`, `docs/11-criterios-de-aceite.md`
- `docs/13-decisoes-e-pendencias.md`
- `docs/14-contrato-audiovisual.md`, `docs/15-exportacao-e-renderizacao.md`
- `docs/17-transformacoes-e-edicao-essencial.md`, `docs/18-faixas-composicao-e-workspace.md`, `docs/19-composicao-em-camadas-e-alinhamento.md`
- `docs/20-remocao-automatica-background-ia.md`, `docs/21-transcricao-e-legendas-automaticas.md`

Inspecione também: `src/domain/edit.ts`, `gaps.ts`, `preview.ts`, `render-plan.ts`, `serialization.ts`, `history.ts`, `speech-ops.ts`; `src/adapters/ffmpeg/render-command.ts`; `src/renderer/playback/*`; `src/renderer/components/Monitor.tsx`, `PropertiesPanel.tsx`; `src/renderer/timeline/*`; `src/renderer/editor/editor-state.ts`.

Não reescreva recursos existentes só para acomodar transições.

---

## A — AÇÃO ESPERADA

Implementar cinco capacidades integradas.

### A1 — Modelo de domínio de transições

Entidade persistida, validada e versionada (schema 8), com reconciliação após qualquer edição de timeline.

### A2 — Interação na timeline

Aplicar, selecionar, ajustar duração e remover transições diretamente na junção entre clipes, com indicação visual clara.

### A3 — Prévia fiel

O monitor exibe a transição em reprodução e ao posicionar o cursor (scrub) dentro dela, inclusive com camadas, transformações e faixas ocultas.

### A4 — Áudio da transição

O som das faixas de vídeo acompanha a transição de imagem segundo regra documentada, na prévia e na exportação.

### A5 — Exportação

O MP4 contém as transições com a mesma temporização (ao quadro) e a mesma aparência da prévia.

Entrega funcional no app real. Protótipo visual sem exportação não conta como concluído.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Catálogo fechado (v1)

Implementar somente:

| Id | Nome na interface | Tipo | Equivalente FFmpeg sugerido |
|----|-------------------|------|-----------------------------|
| `dissolve` | Dissolver | entre clipes | `xfade=transition=fade` |
| `dip-black` | Escurecer | entre clipes | `xfade=transition=fadeblack` |
| `dip-white` | Clarear | entre clipes | `xfade=transition=fadewhite` |
| `wipe-left` / `wipe-right` | Cortina ← / → | entre clipes | `xfade=transition=wipeleft/wiperight` |
| `slide-left` / `slide-right` | Deslizar ← / → | entre clipes | `xfade=transition=slideleft/slideright` |
| `fade-in` | Surgir do preto | borda inicial do clipe | `fade=t=in` |
| `fade-out` | Sumir no preto | borda final do clipe | `fade=t=out` |

O equivalente FFmpeg é hipótese: confirme na versão de FFmpeg do projeto que cada `xfade` existe e que sua fórmula (curva de opacidade, direção, preenchimento) pode ser reproduzida exatamente na prévia. **Um efeito cuja prévia não puder ser reproduzida fielmente sai do catálogo** e é registrado como pendência — não entra "aproximado".

Fora do catálogo: zoom, giro, 3D, desfoque, glitch, luz, shaders customizados, transições em áudio isolado, transições em legendas/títulos, curvas de aceleração editáveis, presets importados, keyframes.

### R2 — Tempo da sequência imutável (decisão a confirmar com o usuário)

Abordagem recomendada: **transição centrada no corte, usando material extra (“alças”) das mídias**:

- Uma transição de duração `D` entre A e B ocupa `[corte − D/2, corte + D/2]`.
- Durante esse intervalo, A continua além de `sourceOutUs` e B começa antes de `sourceInUs`, lendo material existente da mídia original, convertido pela velocidade de cada clipe.
- **Quando faltar material** (clipe usado inteiro, caso comum em iniciantes), o quadro da borda é **congelado** pelo tempo restante. A interface informa “sem material extra: o quadro será congelado” — nunca silenciosamente.
- A posição e a duração de todos os clipes permanecem as mesmas. Nenhum ripple.

Alternativa rejeitada nesta CARTA, salvo decisão do usuário: transição por sobreposição que encurta a sequência (B recua `D`), porque desloca todos os clipes seguintes e dessincroniza outras faixas, legendas (D-092) e textos.

Registrar a escolha em `docs/13-decisoes-e-pendencias.md` como D-100 (ou o próximo número livre).

### R3 — Elegibilidade

Uma transição entre clipes só existe quando:

1. Ambos estão na **mesma faixa de vídeo**.
2. São **adjacentes**: fim de A e início de B coincidem no mesmo quadro de saída (defina e teste a tolerância; não use tolerância em µs arbitrária).
3. `D` cabe nos dois clipes: `D/2 ≤ duração de A` e `D/2 ≤ duração de B` na timeline, e transições vizinhas no mesmo clipe não se sobrepõem.
4. `D ≥ 2 quadros` e `D ≤ limite máximo` (sugestão: 3 s; confirmar).
5. A faixa não está bloqueada para a operação de aplicar/editar.

Transição de borda (`fade-in`/`fade-out`) não exige vizinho, mas sua duração cabe no clipe e não se sobrepõe a uma transição entre clipes na mesma borda (uma borda tem no máximo uma transição).

Faixas de áudio, faixa de legendas e textos livres não recebem transições nesta CARTA.

### R4 — Reconciliação obrigatória

Toda edição que altera clipes (mover, aparar, dividir, remover, velocidade, fechar lacunas, trocar faixa, remover faixa, mudar FPS/formato, reconectar mídia, desfazer/refazer) passa por **uma única função pura** `reconcileTransitions`, aplicada no reducer junto de `reconcileCaptions`.

Regras:

- Clipes deixaram de ser adjacentes → a transição é removida.
- Duração deixou de caber → é reduzida ao máximo válido; se o máximo ficar abaixo de 2 quadros, é removida.
- Dividir um clipe que possui transição mantém cada transição na borda correspondente do pedaço certo.
- Remoções/reduções automáticas geram aviso discreto ao usuário (sem bloquear) e entram no mesmo passo de histórico da edição que as causou.

A reconciliação deve ser idempotente e testada com propriedades (aplicar duas vezes = aplicar uma).

### R5 — Fonte única de verdade visual

Crie em `src/domain/` uma função pura que, dados tipo, progresso `p ∈ [0,1]`, dimensões do canvas, devolve os parâmetros visuais (opacidades, recortes, deslocamentos) de A, B e da cor de fundo.

- A prévia usa essa função (CSS `opacity`, `clip-path`, `transform`).
- O construtor de comando FFmpeg usa a mesma especificação (ou testes comprovam que `xfade` produz a mesma curva).
- O progresso é calculado **por quadro de saída**, não por tempo de relógio.

Prévia e exportação não podem ter fórmulas divergentes escritas à mão em dois lugares sem teste que as amarre.

### R6 — Composição com camadas e transformações

- A transição ocorre **dentro da faixa**; o resultado da faixa é composto com as demais camadas como hoje (D-079).
- Cada clipe mantém seu próprio `transform` durante a transição; `slide` e `wipe` operam sobre o canvas lógico, não sobre a caixa do clipe (confirmar e documentar).
- Clipes com remoção de fundo (alfa) participam respeitando o alfa; se `xfade` não preservar alfa no pipeline atual, registre a limitação e defina comportamento explícito (bloquear tipo ou documentar diferença) — não esconda.
- Faixa oculta: transições dela não aparecem; o áudio segue as regras de mute existentes.

### R7 — Áudio

Regra recomendada (confirmar):

- Entre clipes de uma faixa de vídeo com áudio: **crossfade de potência constante** no mesmo intervalo da imagem, usando o mesmo material extra/congelamento de R2 (no áudio, falta de material vira silêncio, não repetição).
- `fade-in`/`fade-out`: rampa de ganho de 0 a 1 / 1 a 0 no mesmo intervalo.
- O ganho da faixa (volume, mute) continua multiplicando por cima.
- Limitador de pico (D-045) e mixagem permanecem inalterados.

Na prévia isso exige **duas vozes por faixa** durante a transição. Na exportação, `afade`/`acrossfade` ou envelope de `volume` com expressão — escolha a que garanta a mesma curva amostra a amostra que a prévia, e teste.

### R8 — Prévia: decodificação dupla

A prévia precisará de um segundo `<video>` (e segunda voz de áudio) por faixa durante transições.

- Pré-carregar e posicionar o elemento de B **antes** de a transição começar (janela sugerida: ≥ 1 s), para evitar quadro preto ou travamento.
- Liberar o elemento extra fora das transições.
- Respeitar o limite de camadas (P-047): uma faixa em transição conta como duas decodificações. Definir comportamento quando o total exceder o limite (ex.: degradar a prévia para quadro estático da transição e avisar), sem afetar a exportação.
- O relógio de reprodução (D-080) continua vindo de uma fonte única e estável; documentar qual elemento manda durante a transição.
- Scrub dentro da transição mostra o quadro correto da mistura, não apenas A ou B.

### R9 — Segurança e arquitetura

- Renderer sem acesso a Node/FS; nenhum canal IPC genérico novo. Se a exportação precisar de dados novos, passam pelo plano já validado no processo principal.
- FFmpeg por `spawn` com argumentos separados. **Nenhum parâmetro de filtro montado a partir de texto livre**: tipo vem de enum fechado, duração/offset são números validados e formatados pelo adaptador.
- Validar transições ao abrir projeto (tipo, ids, duração, elegibilidade); projeto com transição inválida carrega com a transição descartada e aviso, nunca falha inteiro.
- Não registrar caminhos completos nem conteúdo em logs.
- Mídias originais intactas.

### R10 — Schema e compatibilidade

- `CURRENT_SCHEMA_VERSION = 8`; `Project.transitions` (lista, padrão vazio).
- Migração 7 → 8 em `serialization.ts`, testada com o fixture existente e com projetos de cada versão anterior que os testes já cobrem.
- Salvamento atômico mantido.
- Projeto salvo na v8 aberto por build antiga: comportamento existente de versão desconhecida, sem corromper (verificar e documentar).

### R11 — Escopo e processo

- Não fazer commits nem pushes automaticamente.
- Não executar E2E nem abrir o app sem autorização do usuário: a IA executa testes lógicos (unitários e de integração com FFmpeg); a conferência visual no app é do usuário. Declarar no relatório o que não foi visto.
- Atualizar `docs/00` e `docs/02` para refletir a ampliação de escopo, com referência à decisão.

---

## T — TAREFA DETALHADA

### T1 — Auditoria

1. `git status`, branch, arquivos não versionados.
2. Executar typecheck, lint e testes atuais; registrar a linha de base (falhas pré-existentes são reportadas, não “consertadas” silenciosamente).
3. Confirmar os nove fatos listados em CONTEXTO, com arquivo e linha.
4. Verificar versão do FFmpeg configurado e a lista real de `xfade` disponíveis (`ffmpeg -h filter=xfade`).
5. Apresentar plano curto com riscos antes de codificar.

### T2 — Prova técnica de exportação (antes de qualquer interface)

Com mídias de teste geradas localmente (`testsrc2`, cores sólidas, tom senoidal), sem baixar nada:

1. Renderizar A→B com cada tipo do catálogo, com e sem material extra (congelamento).
2. Medir: quadro de início e fim da transição, ausência de quadros perdidos/duplicados, duração total inalterada, sincronia áudio/vídeo.
3. Amostrar pixels em quadros conhecidos (início, 25%, 50%, 75%, fim) e comparar com a função de R5 — tolerância numérica documentada (YUV/arredondamento).
4. Medir custo de exportação com e sem transições em 1080p.

Se algum tipo falhar na equivalência, removê-lo do catálogo e registrar.

### T3 — Modelo de domínio

Criar `src/domain/transitions.ts` com tipos sugeridos:

```ts
type BetweenKind = 'dissolve' | 'dip-black' | 'dip-white' | 'wipe-left' | 'wipe-right' | 'slide-left' | 'slide-right';
type EdgeKind = 'fade-in' | 'fade-out';

interface Transition {
  id: string;              // uuid
  trackId: string;
  kind: BetweenKind | EdgeKind;
  durationUs: Microseconds;
  /** Entre clipes: fromClipId = A, toClipId = B. Borda: só o clipe da borda. */
  fromClipId: string | null;
  toClipId: string | null;
}
```

Ajuste os nomes ao estilo do código existente. Funções puras: `isValidTransition`, `transitionWindow` (intervalo na timeline e por quadro), `maxTransitionDurationUs`, `handleAvailability` (material real × congelado, por lado), `applyTransition`, `setTransitionDuration`, `setTransitionKind`, `removeTransition`, `reconcileTransitions`. Todas retornam `Result` com códigos e mensagens em português.

### T4 — Integração com edições

- Aplicar `reconcileTransitions` no reducer, no mesmo commit de histórico (padrão D-092).
- Cobrir com testes cada operação listada em R4.
- `trimLimits`, `moveClip` e afins **não mudam** de comportamento: a transição se adapta à edição, não o contrário.

### T5 — Resolução da prévia

Estender `resolveLayers`/`resolvePreview` (ou função vizinha) para devolver, em um instante `t`, por faixa: clipe único **ou** par em transição com progresso e tempos de mídia de A e B (incluindo congelamento). Esta resolução é a mesma usada pelo plano de renderização (R5).

### T6 — Plano de renderização

- Novo tipo de fatia (ex.: `kind: 'transition'`) ou camada em transição dentro de `layers`, com fragmentos A e B, tipo, quadro inicial e número de quadros.
- Quantizar a janela ao quadro (D-044); a soma das fatias continua igual ao total.
- Fragmentos com material insuficiente indicam o trecho a congelar.
- Segmentos de áudio recebem envelope (ganho inicial/final e curva) em vez de cortes secos.

### T7 — Comando FFmpeg

- Em `render-command.ts`, gerar as cadeias com `xfade`/`fade`, `tpad` para congelamento, `afade`/envelope para áudio.
- Garantir mesmas dimensões, `fps`, `timebase`, `format` e `setsar` nas duas entradas do `xfade` (falha clássica).
- Valores numéricos formatados pela função existente (`num`/`sec`), sem interpolar strings vindas da interface.
- Testes de unidade do comando gerado + testes de integração com FFmpeg real (padrão de `tests/integration/export.test.ts`).

### T8 — Reprodução na prévia

- Pool de elementos por faixa (principal + auxiliar), pré-carregamento e liberação (R8).
- Aplicação dos parâmetros visuais da função de R5 no `Monitor`.
- Segunda voz de áudio com envelope pela mesma curva (R7).
- Comportamento definido para: pausa, scrub, salto de cursor para dentro da transição, mudança de velocidade, mídia ausente em A ou B (mostrar o estado de mídia ausente existente para o lado afetado).
- Testes lógicos do controlador com elementos simulados (padrão existente).

### T9 — Interface

- **Painel “Transições”** (ou seção no painel de mídia/propriedades) com o catálogo; miniaturas estáticas desenhadas localmente (CSS/SVG), sem assets externos.
- Aplicar por: (a) arrastar o item até uma junção; (b) selecionar junção e clicar; (c) menu de contexto do clipe (“Transição de entrada/saída”).
- Na timeline: marcador sobre a junção com a largura real da transição; selecionável; arrastar as bordas do marcador ajusta duração (com limites de T3); `Delete` remove.
- Painel de propriedades da transição: tipo, duração (campo em segundos e quadros), aviso de congelamento quando houver, botão remover.
- Junções inelegíveis mostram o motivo ao tentar aplicar (não adjacentes, clipe curto, faixa bloqueada, faixa de áudio).
- Atalho opcional para “dissolver padrão na junção sob o cursor” — só se não conflitar com atalhos existentes (verificar `ShortcutsHelp`).
- Textos em português, claros para iniciantes. Acessibilidade: elementos focáveis e com rótulo.

### T10 — Persistência e migração

Schema 8, migração 7→8, validação na abertura, fixture atualizado, teste de ida e volta (salvar → abrir → igual).

### T11 — Testes

Mínimo esperado:

- Unidade: validação, elegibilidade, máxima duração, disponibilidade de material, reconciliação por operação, idempotência, divisão, desfazer/refazer, migração.
- Função visual (R5): valores em 0, 0,5 e 1 para cada tipo; monotonicidade de opacidade onde aplicável.
- Plano: quadros e amostras exatos; soma das fatias = total; janela com velocidade 0,5× e 2×.
- Comando: cadeias esperadas para cada tipo, com e sem congelamento, com camadas e com alfa.
- Integração FFmpeg: duração do MP4, contagem de quadros, pixels amostrados × função de R5, nível de áudio no meio do crossfade (potência constante).
- E2E (`tests/e2e/transitions.e2e.ts`): escrever, mas **não executar sem autorização**.

### T12 — Documentação

- Criar `docs/22-transicoes.md`: modelo, regras, fórmulas, catálogo, limitações, equivalência medida.
- Atualizar `docs/04`, `docs/07`, `docs/11` (critérios CA-008-xx), `docs/14` (seção “Transições”), `docs/15`, `docs/00`, `docs/02`, `README.md`.
- Registrar decisões (D-100 em diante) e pendências (P-061 em diante) em `docs/13`.

---

## A — ACEITE E AVALIAÇÃO

### CA-008-01 — Aplicação
Arrastar “Dissolver” até a junção de dois clipes adjacentes cria a transição com duração padrão, visível na timeline.

### CA-008-02 — Inelegibilidade explicada
Tentar aplicar em clipes não adjacentes, em faixa de áudio ou faixa bloqueada exibe o motivo; o projeto não muda.

### CA-008-03 — Duração da sequência
Aplicar, ajustar e remover transições não altera `sequenceDurationUs` nem a posição de nenhum clipe.

### CA-008-04 — Material insuficiente
Com clipes usados inteiros, a transição funciona com congelamento e a interface informa isso.

### CA-008-05 — Duração editável
Ajuste por campo e por arraste das bordas respeita mínimo (2 quadros) e máximo calculado.

### CA-008-06 — Reconciliação
Mover, aparar, dividir, remover, mudar velocidade e fechar lacunas mantêm, reduzem ou removem a transição conforme R4, com aviso; desfazer restaura tudo em um passo.

### CA-008-07 — Prévia em reprodução
A reprodução atravessa a transição sem quadro preto espúrio nem travamento perceptível (conferência do usuário).

### CA-008-08 — Scrub
Posicionar o cursor em 50% de um “Dissolver” mostra a mistura das duas imagens.

### CA-008-09 — Camadas e transformações
Transição em faixa inferior com camada superior por cima é composta corretamente; transforms de A e B são respeitados.

### CA-008-10 — Áudio
No meio de um crossfade entre dois tons de mesmo nível, o nível exportado fica dentro da tolerância de potência constante documentada; sem estalo nas bordas.

### CA-008-11 — Exportação fiel
Para cada tipo do catálogo, os pixels amostrados no MP4 batem com a função de R5 dentro da tolerância documentada, nos quadros esperados.

### CA-008-12 — Bordas
`fade-in` no primeiro clipe e `fade-out` no último funcionam na prévia e no MP4, com áudio acompanhando.

### CA-008-13 — Persistência e migração
Projetos v1–v7 abrem e são migrados para v8 sem perda; transições sobrevivem a salvar e reabrir.

### CA-008-14 — Projeto corrompido
Transição inválida no arquivo é descartada com aviso; o restante do projeto abre.

### CA-008-15 — Segurança
Nenhum IPC genérico novo; nenhum valor de interface interpolado em filtro FFmpeg; mídias originais com hash inalterado.

### CA-008-16 — Qualidade técnica
Typecheck, lint, testes unitários e de integração verdes; build concluído.

### CA-008-17 — Fluxo completo
**Importar dois vídeos → colocá-los lado a lado → aplicar Dissolver → ajustar duração → aplicar Surgir do preto no início → reproduzir → salvar → reabrir → exportar MP4 → conferir transições e áudio.**

CA-008-07, 08, 09 e 17 dependem de conferência visual do usuário no app real; o relatório deve dizer isso explicitamente.

---

## ORQUESTRAÇÃO

### P0 — Viabilidade (bloqueante)

1. Auditoria (T1).
2. Confirmar com o usuário as decisões de R2 (alças + congelamento), R7 (crossfade de potência constante) e duração padrão/máxima.
3. Prova técnica FFmpeg (T2) e definição final do catálogo.

Não construir interface antes de comprovar a equivalência na exportação.

### P1 — Domínio

4. `transitions.ts`, validação, elegibilidade, material extra.
5. Reconciliação + integração no reducer + histórico.
6. Schema 8 e migração.

Entrega testável sem interface.

### P2 — Exportação

7. Resolução por instante (T5) e plano (T6).
8. Comando FFmpeg (T7) e áudio.
9. Testes de integração com pixels e níveis.

### P3 — Prévia e interface

10. Pool de `<video>`/vozes, pré-carregamento, scrub (T8).
11. Painel, marcador na timeline, propriedades, avisos (T9).

### P4 — Homologação

12. Bateria completa de testes lógicos; E2E escrito e não executado sem autorização.
13. Medições de custo de exportação.
14. Revisão de segurança.
15. Documentação e decisões.
16. Relatório final.

Se a exportação funcionar mas a prévia não estiver fiel (ou vice-versa), declarar a CARTA **parcialmente concluída**; não apresentar o recurso como pronto.

---

## RELATÓRIO FINAL OBRIGATÓRIO

1. Decisões confirmadas pelo usuário (R2, R7, durações) e números D-/P- registrados.
2. Catálogo final e tipos removidos, com motivo.
3. Modelo de dados e migração.
4. Regras de elegibilidade e reconciliação, por operação.
5. Como o material extra e o congelamento são calculados (com velocidade).
6. Função visual única e como prévia e FFmpeg a usam.
7. Estrutura do plano e do comando FFmpeg gerado (exemplo real).
8. Regra de áudio e medição do crossfade.
9. Estratégia de dupla decodificação na prévia e limite de camadas.
10. Resultados de testes (quantidade, falhas, linha de base anterior).
11. Equivalência prévia × MP4 medida (tolerâncias e números).
12. Custo de exportação com e sem transições.
13. O que **não** foi visto no app pela IA.
14. Limitações, pendências e riscos.
15. Compatibilidade com projetos antigos.
16. Arquivos modificados e estado do Git (sem commit).
17. Recomendação fundamentada para a CARTA 009.

Não alegue fluidez, fidelidade ou sincronia sem medida. Não apresente efeito aproximado como equivalente.
