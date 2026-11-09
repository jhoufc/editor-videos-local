# Faixas, composição e espaço de trabalho

Gerenciamento de faixas, formato do projeto, guias e tela cheia (CARTA 005.3). Complementa o contrato audiovisual (`docs/14`), a exportação (`docs/15`) e as transformações (`docs/17`).

Implementação de referência: `src/domain/tracks.ts`, `src/domain/canvas.ts`, `src/domain/guides.ts`, `src/domain/preview.ts`, `src/renderer/workspace/`. Testes: `tests/unit/tracks-workspace.test.ts`, `tests/integration/format-export.test.ts`, `tests/e2e/workspace.e2e.ts`.

## 1. Tipos e propriedades das faixas

| Propriedade | Vídeo | Áudio | Onde fica |
|---|---|---|---|
| `name`, `order`, `muted`, `volume` | Sim | Sim | Projeto |
| `locked` | Sim | Sim | Projeto |
| `hidden` | Sim | Sempre `false` | Projeto |
| Altura, recolhida | Sim | Sim | Preferência local |

## 2. Regras de mute, ocultação e bloqueio

- **Mute** afeta só o som. A imagem da faixa continua.
- **Ocultar** afeta só a imagem. A regra está em `visibleVideoTracksTopDown`, usada por `resolvePreview`, logo prévia e exportação seguem a mesma definição. A faixa oculta continua sendo fonte de áudio, salvo se estiver muda.
- **Todas ocultas:** preto na duração da sequência, com o áudio preservado. Faixas ocultas continuam contando na duração.
- **Bloqueio** protege os clipes da faixa e a remoção da faixa. É verificado por uma única função, `lockedTrackError`, chamada por inserir, remover, dividir, aparar, mover (origem e destino), velocidade, transformação e fechar lacuna. Interface e teclado só chamam essas operações, então não há caminho paralelo.
- **Com a faixa bloqueada continuam disponíveis:** desbloquear, mute, volume, ocultar, renomear, reordenar, altura e recolher. Nada disso altera clipes.
- **Várias faixas:** "Fechar em todas as faixas" valida antes de mover. Se uma faixa bloqueada seria deslocada, nada muda e a mensagem cita a faixa. Faixa bloqueada que não seria deslocada não impede a operação.
- **Inserção inteligente:** nunca escolhe faixa bloqueada. Destino bloqueado é inválido, e sem outra livre uma nova faixa é criada.
- **Mudança de formato:** é permitida com faixas bloqueadas, porque não altera clipes.

## 3. Operações de gerenciamento

| Operação | Comportamento |
|---|---|
| Criar | Botões `+ Vídeo` e `+ Áudio`, ou "Criar faixa acima/abaixo" no menu. Na faixa de vídeo, a posição define a camada |
| Renomear | Duplo clique ou menu; nome único no projeto |
| Reordenar | Menu, só dentro do mesmo tipo |
| Excluir faixa vazia | Sem confirmação; a mídia fica na biblioteca |
| Remover faixa ocupada | Confirmação com a quantidade de clipes; Ctrl+Z desfaz |
| Remover faixas vazias | Uma entrada no histórico; mantém as ocupadas; informa quantas removeu |

Vazia significa **sem clipes no modelo**. Recolher, ocultar ou mutar não muda isso. Faixa vazia bloqueada não é removida em lote e aparece na mensagem. "Duplicar faixa" não foi implementado por ser opcional.

## 4. Altura e recolhimento

- Altura de 32 a 200 px, padrão 64. Arraste a alça na borda inferior do **cabeçalho**; duplo clique restaura; setas ↑/↓ com a alça em foco mudam 8 px; Esc cancela.
- Abaixo de 56 px o cabeçalho usa uma linha: ícones e menu, sem volume e medidor.
- Recolhida: 26 px, com os botões essenciais, sem miniaturas. O conteúdo continua sendo reproduzido e exportado.
- Comandos em lote: Recolher todas, Expandir todas e Restaurar alturas, no menu `⋯` da timeline.
- **Altura não é tempo.** A largura do clipe depende só da duração e do zoom. Mudar a largura continua sendo aparo.
- Durante o arraste só a linha da faixa renderiza; o projeto não muda.

## 5. Miniaturas e formas de onda

Ao aumentar a altura, os ladrilhos ficam mais largos em múltiplos inteiros da grade base (`stride`). Os tempos são um subconjunto dos já extraídos, então o cache é reaproveitado, e `object-fit: cover` evita distorção. Se a altura diminuir, podem ser pedidos tempos que ainda não existem, e só depois de soltar.

**Forma de onda real não foi implementada.** Hoje não há dados de amplitude; desenhá-la exigiria um serviço novo no processo principal (decodificar, reduzir picos, limitar, cancelar e guardar em cache). Nenhuma representação fictícia é exibida (P-040).

## 6. Modelo de proporção e resolução

`Project.width` e `Project.height` são dimensões lógicas. O monitor nunca as deriva do CSS.

| Preset | Resolução |
|---|---|
| Horizontal 16:9 | 1920×1080 |
| Vertical 9:16 | 1080×1920 |
| Quadrado 1:1 | 1080×1080 |
| Clássico 4:3 | 1440×1080 |
| Personalizado | Largura e altura informadas |

Limites (`canvasSizeProblem`): inteiros pares, lados de 144 a 3840 px, área de até 3840×2160 e proporção de 1:4 a 4:1. Lados pares são exigência do yuv420p. 9:6 não é 9:16: use Personalizado, por exemplo 1620×1080, que aparece reduzido como 3:2. O FPS atual é mantido por padrão; a lista oferece 24, 25, 30, 50 e 60.

## 7. Mudança de formato

O diálogo mostra formato atual, novo, resolução e o aviso de enquadramento. Ao confirmar, só `width`, `height` e `fps` mudam, em uma entrada do histórico.

**Política (D-070):** `scale`, `x` e `y` mantêm os valores. Escala 100% passa a significar o encaixe no novo canvas, e a posição continua sendo a distância em pixels lógicos até o centro. Exemplo: 16:9 em 1080×1920 ocupa 1080×607, centralizado, com preto acima e abaixo. Se algo ficar cortado, o ajuste é manual. Vídeos nunca são deformados.

Mudar o FPS não realinha clipes à nova grade: a exportação quantiza pelo quadro mais próximo (`docs/14`).

## 8. Guias

Grade de terços, linhas centrais e margem segura de 5% por borda. O botão no monitor abre o menu; a tecla G alterna. A geometria usa as dimensões lógicas do canvas, em SVG sobre o monitor, sem capturar o ponteiro. Na tela cheia ficam ocultas.

Guias existem só na interface. O plano de renderização recebe apenas o `Project`, que não tem esse dado; um teste confirma que o exportador não importa esses módulos, e o E2E escrito procura as linhas no MP4.

## 9. Tela cheia

- Botão no monitor ou tecla F. Usa a Fullscreen API no elemento do monitor, não a janela inteira; sem ela, o monitor cobre a janela por CSS.
- O `<video>` não é recriado: playhead, reprodução e projeto continuam iguais.
- Controles: reproduzir/pausar, tempo, posição, duração e sair. Somem após 2,5 s reproduzindo e voltam com mouse ou teclado.
- Teclado com lista fechada (`fullscreen-keys.ts`): Espaço, setas, Home, End, Esc e F. Divisão, remoção, desfazer e salvar são ignorados. Tab e Enter continuam navegando pelos controles.
- O processo principal concede só a permissão `fullscreen`. As demais continuam negadas (`src/main/permissions.ts`).

## 10. Preferências locais

| Dado | Local | Histórico | Marca alterado |
|---|---|---|---|
| Faixas, ordem, nomes, mute, ocultar, bloqueio | Arquivo de projeto | Sim | Sim |
| Largura, altura, FPS, transformações | Arquivo de projeto | Sim | Sim |
| Altura e recolhimento das faixas | `localStorage`, por projeto e faixa | Não | Não |
| Guias, painel de propriedades | `localStorage`, globais | Não | Não |
| Zoom da timeline | Só na sessão | Não | Não |

Chave `claro-cut.workspace.v1`. Ao ler, só booleanos e números validados de chaves em UUID são aceitos; o resto cai no padrão. Guarda até 40 projetos. Essas preferências ficam no computador e não acompanham o arquivo do projeto.

## 11. Exportação

`outputFor(project)` deriva dimensões e FPS do projeto validado no processo principal. Dimensões ou tipos inválidos enviados pelo renderer são rejeitados por `validateProject`. A verificação final compara o MP4 com esses valores. Ocultar, mute, velocidade, lacunas, escala e posição seguem as regras existentes.

Projeto com mídia ausente em faixa oculta continua bloqueando a exportação, como qualquer mídia em uso (P-043).

## 12. Compatibilidade

Migração 3 → 4: `hidden` e `locked` falsos em cada faixa, sem sobrescrever valores existentes. Largura, altura e FPS antigos são mantidos. Campos desconhecidos são preservados. O arquivo só muda quando o usuário salva. Versões antigas recusam schema 4 com a mensagem de versão mais nova.

## 13. Testes

| Camada | Comprova |
|---|---|
| Unitário | Faixas vazias, remoção, mute, ocultar, bloqueio, reordenação, altura, formatos, validação, migração, histórico, camadas, áudio de faixa oculta, coordenadas, guias, teclado da tela cheia, permissões |
| Integração (FFmpeg real) | 16:9, 9:16, 1:1, 4:3, 1620×1080 e 640×480 com resolução sondada e enquadramento medido (±4 px); transformações após mudar o formato; FPS; faixa oculta; mute; todas ocultas; fluxo CA-0053-25 sem interface |
| E2E (`workspace.e2e.ts`) | **Escrito e não executado**, por decisão do usuário de não abrir o app nos testes da IA |

## 14. Limitações

- A interface não foi aberta: layout, arrastes, menus, monitor vertical e tela cheia não foram conferidos pela IA.
- A alça de altura fica só no cabeçalho, para não disputar o ponteiro com clipes.
- Faixa recolhida com lacuna selecionada pode não mostrar o botão inline; o painel de propriedades continua disponível.
- 4K é aceito pelo validador, mas não foi exportado nos testes. Com 400% em canvas grande, o custo de CPU e memória é alto (P-036).
- Sem controle de altura por toque e sem arrastar para reordenar: a ordem muda pelo menu.

## 15. Guias inteligentes

As guias desta página são fixas e escolhidas pelo usuário. As guias temporárias de centralização da CARTA 005.4 são separadas e estão em `docs/19`.
