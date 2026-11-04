# PROMPT CARTA 002 — PRÉ-VISUALIZAÇÃO E EDIÇÃO FUNCIONAL DA TIMELINE

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, um editor de vídeos desktop local, construído com Electron, React, TypeScript e integração com FFprobe.

O projeto já passou pela CARTA 001, que criou sua fundação técnica.

### Estado atual informado

A aplicação possui:

- Janela desktop funcional.
- Interface escura com barra de ferramentas.
- Criação, abertura e salvamento de projetos.
- Importação de vídeos e leitura de metadados via FFprobe.
- Lista de mídias importadas.
- Inserção de clipes na primeira faixa de vídeo.
- Persistência em JSON versionado.
- Modelo de tempo usando microssegundos inteiros.
- Escrita atômica dos projetos.
- Comunicação IPC validada.
- Configuração de segurança com sandbox e CSP.
- Testes unitários e de integração.

A interface atual exibe os arquivos importados e os clipes na timeline, mas ainda não oferece uma experiência completa de edição.

### Problema desta fase

O usuário consegue importar e inserir um vídeo, porém não consegue trabalhar de maneira natural com o conteúdo.

Faltam um monitor de pré-visualização, navegação temporal, seleção visual, corte, ajuste de duração, movimentação dos clipes e histórico de edição.

### Objetivo

Transformar a fundação existente em um **editor básico de vídeo realmente utilizável**, estabelecendo uma arquitetura de timeline que possa evoluir para múltiplas faixas, velocidade variável e exportação fiel ao projeto.

### Fontes de verdade

Antes de modificar código, leia:

1. `CLAUDE.md`
2. `README.md`
3. `docs/00-visao-geral.md`
4. `docs/02-escopo-mvp.md`
5. `docs/03-requisitos.md`
6. `docs/04-regras-de-negocio.md`
7. `docs/05-fluxos-e-jornadas.md`
8. `docs/06-arquitetura.md`
9. `docs/07-modelo-de-dados.md`
10. `docs/09-seguranca-e-riscos.md`
11. `docs/10-roadmap.md`
12. `docs/11-criterios-de-aceite.md`
13. `docs/13-decisoes-e-pendencias.md`

Inspecione também os arquivos reais da aplicação, especialmente o domínio, a serialização, os componentes React, o preload e os handlers IPC.

**Não considere este prompt uma descrição infalível da implementação existente.** O código é a fonte para determinar o que realmente funciona. A documentação define as intenções e regras do produto. Quando houver divergências, identifique-as, avalie o impacto e registre a decisão.

---

## A — AÇÃO ESPERADA

Implementar a segunda etapa do CLARO Cut, focada na experiência central de edição.

Ao final, o usuário deverá conseguir:

1. Importar um vídeo local.
2. Inserir o vídeo na timeline.
3. Visualizar seu conteúdo em um monitor integrado.
4. Reproduzir e pausar o vídeo.
5. Navegar pelo tempo usando um playhead.
6. Selecionar clipes na timeline.
7. Dividir um clipe em dois.
8. Aparar o início e o fim de um clipe.
9. Mover clipes horizontalmente na faixa.
10. Desfazer e refazer operações.
11. Salvar, fechar e reabrir o projeto sem perder as edições.

**Resultado esperado:** uma primeira experiência de edição não destrutiva, com comportamento confiável, mesmo que limitada a uma faixa de vídeo efetivamente reproduzível.

A implementação deve priorizar correção funcional, sincronização e manutenção do estado, não quantidade de recursos.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Preservação da arquitetura

- Respeite a stack existente.
- Não reescreva o projeto do zero.
- Não substitua bibliotecas apenas por preferência.
- Evite dependências grandes quando soluções simples resolverem o problema.
- Preserve funcionalidades e testes já existentes.
- Não introduza backend remoto, serviços em nuvem ou banco de dados sem necessidade.
- Mantenha a lógica de edição no domínio, independente dos componentes React.

### R2 — Modelo de tempo

- Preserve a representação canônica de tempo em microssegundos inteiros.
- Evite acumular erros com operações repetidas de ponto flutuante.
- Centralize conversões entre tempo, frames e pixels.
- Não confunda tempo da mídia original com tempo do clipe na timeline.
- Estabeleça comportamento definido para divisão e aparo em limites de frames.
- Evite intervalos negativos, vazios ou fora da duração da mídia.

### R3 — Edição não destrutiva

Nunca modifique o arquivo original durante:

- Cortes.
- Divisões.
- Aparos.
- Movimentação.
- Reprodução.
- Salvamento do projeto.

As operações devem modificar apenas as referências, os intervalos e as propriedades dos clipes no projeto.

### R4 — Segurança da pré-visualização

A CSP atual restringe o carregamento direto de recursos locais.

Investigue e implemente uma estratégia segura de acesso à mídia, preferencialmente com protocolo personalizado do Electron caso seja compatível com a arquitetura existente.

Requisitos:

- Não desabilitar a segurança do Electron para reproduzir arquivos.
- Não ativar Node.js no renderer.
- Não permitir leitura arbitrária de arquivos.
- Liberar apenas mídias autorizadas pelo fluxo do projeto.
- Validar as requisições do protocolo.
- Não expor caminhos absolutos desnecessariamente à interface.
- Preservar o isolamento de contexto.
- Tratar arquivos inexistentes e inválidos.
- Considerar leitura parcial, seeking e suporte a requisições de intervalo quando necessário.
- Verificar o comportamento real do protocolo no desenvolvimento e no build empacotado.

A escolha específica deve ser documentada e testada.

### R5 — Escopo controlado

Nesta CARTA, priorize uma faixa de vídeo com reprodução real e áudio original integrado, quando suportado pelo arquivo.

O modelo pode ser preparado para múltiplas faixas, mas **não é obrigatório implementar composição visual simultânea de várias faixas**.

Não implemente nesta execução:

- Renderização final Full HD.
- Motor completo de composição multifaixa.
- Efeitos visuais.
- Transições.
- Legendas.
- Inteligência artificial.
- Correção de cor.
- Mixagem de áudio complexa.
- Keyframes.
- Ajuste de velocidade.
- Sistema de plugins.

Esses recursos deverão ser trabalhados em etapas posteriores.

### R6 — Qualidade das interações

- Toda operação deve ter comportamento previsível.
- Nenhum erro deve deixar o projeto parcialmente alterado.
- A seleção deve ser visualmente identificável.
- Operações inválidas devem ser bloqueadas ou explicadas.
- Não crie controles que pareçam funcionais sem possuírem comportamento real.
- Defina claramente a política de sobreposição de clipes e preserve a compatibilidade com projetos anteriores.
- O indicador de alterações não salvas deve refletir corretamente o estado do documento.
- Evite adicionar múltiplas fontes independentes de verdade para o tempo atual e os clipes.

---

## T — TAREFA DETALHADA

### T1 — Auditoria técnica inicial

Antes de implementar:

1. Inspecione a estrutura real do repositório.
2. Identifique os modelos de projeto, faixa, clipe e mídia.
3. Verifique os tipos e regras existentes.
4. Confirme os contratos IPC.
5. Inspecione a configuração de CSP.
6. Execute os testes disponíveis.
7. Verifique a implementação atual de serialização.
8. Identifique os pontos que necessitam de migração.

Apresente um plano curto com a ordem das alterações.

Não reconstrua funcionalidades já implementadas e adequadas.

### T2 — Reorganizar a interface para edição

Evolua a interface atual para conter:

- Painel de mídias.
- Monitor de pré-visualização.
- Controles de reprodução.
- Timeline na parte inferior.
- Cabeçalho da timeline com régua temporal.
- Identificação visual das faixas.
- Playhead.
- Área de propriedades do clipe selecionado, somente se necessária.

Sugestão de organização:

```text
┌───────────────────────────────────────────────┐
│ CLARO Cut       Projeto | Salvar | Abrir       │
├──────────────────┬────────────────────────────┤
│                  │                            │
│  Biblioteca      │     PRÉ-VISUALIZAÇÃO       │
│  de mídias       │                            │
│                  │    ▶ 00:00 / 00:00         │
├──────────────────┴────────────────────────────┤
│ Ferramentas | Dividir | Desfazer | Refazer     │
├───────────────────────────────────────────────┤
│ Régua temporal             Playhead            │
│                                               │
│ Vídeo 1  [ Clipe A ][ Clipe B ]               │
│                                               │
└───────────────────────────────────────────────┘
```

Esta representação é uma sugestão de organização, não uma exigência visual rígida.

Escolha dimensões e comportamento responsivo adequados para uso desktop.

Evite manter o painel de mídias ocupando a maior parte da janela quando a timeline e a prévia forem os elementos principais.

### T3 — Implementar pré-visualização real

Crie um monitor de vídeo que:

1. Carregue o clipe presente no tempo atual da timeline.
2. Apresente imagem e áudio quando compatíveis.
3. Permita reproduzir e pausar.
4. Exiba o tempo atual.
5. Exiba a duração da sequência.
6. Reflita o posicionamento do playhead.
7. Permita navegar para tempos específicos.
8. Trate espaços vazios da timeline.
9. Trate transições entre clipes consecutivos.
10. Informe incompatibilidade de codecs sem travar a interface.

Diferencie explicitamente a duração da mídia original e a duração do projeto.

Não implemente um segundo motor de timeline separado do modelo de domínio.

A reprodução deve respeitar os pontos de entrada e saída dos clipes.

Não permita que a reprodução continue além dos limites editados da mídia por falhas de sincronização.

Para vídeos que não puderem ser decodificados pelo mecanismo de prévia escolhido, apresente erro claro. Não prometa compatibilidade universal.

### T4 — Implementar playhead e navegação temporal

Adicionar:

- Playhead vertical claramente visível.
- Clique na régua para posicionar o playhead.
- Navegação por arraste do playhead.
- Reprodução a partir do tempo selecionado.
- Pausa mantendo a posição atual.
- Atalho Espaço para reproduzir/pausar quando o foco permitir.
- Navegação por frames usando setas quando apropriado.
- Exibição de timecode.

Crie uma conversão centralizada entre coordenadas da timeline e tempo.

O playhead deve continuar correto após mudanças no tamanho da janela e no nível de zoom.

Se a navegação exata por frames não for possível com o mecanismo escolhido, documente essa limitação, implemente a melhor precisão verificável e não apresente seeking aproximado como frame-accurate.

### T5 — Implementar seleção de clipes

O usuário deverá conseguir:

- Clicar em um clipe para selecioná-lo.
- Identificar visualmente a seleção.
- Clicar em uma área vazia para remover a seleção.
- Visualizar informações relevantes do clipe selecionado.
- Executar comandos sobre o clipe correto.

A seleção deve usar identificadores estáveis.

Evite selecionar clipes com base em posições de arrays, pois operações de corte e movimentação alteram essas posições.

### T6 — Implementar divisão de clipes

Adicionar ferramenta ou comando **Dividir no playhead**.

Comportamento:

1. O usuário seleciona um clipe.
2. Posiciona o playhead dentro dele.
3. Executa Dividir.
4. O sistema cria dois clipes independentes.
5. A soma das durações corresponde à duração anterior.
6. Os dois clipes continuam referenciando a mesma mídia.
7. O arquivo original permanece intacto.

Validações:

- Não dividir fora do intervalo do clipe.
- Não criar clipes com duração zero.
- Não permitir que arredondamentos criem lacunas involuntárias.
- Garantir identificadores únicos.
- Preservar o alinhamento entre tempo de origem e tempo da timeline.

### T7 — Implementar aparo de início e fim

Permitir ajustar os limites do clipe pela timeline.

O usuário poderá:

- Arrastar a borda esquerda para alterar o início.
- Arrastar a borda direita para alterar o fim.
- Visualizar o resultado da edição.
- Cancelar uma operação inválida.

Aparar não deverá apagar a mídia original.

O domínio deve validar que os pontos de origem permaneçam dentro da duração do arquivo.

Uma operação inválida não deve alterar o estado persistido.

Durante o arraste, utilize atualizações visuais eficientes e evite serialização desnecessária a cada movimento do ponteiro.

### T8 — Implementar movimentação horizontal

Permitir arrastar clipes para outras posições temporais da mesma faixa.

Nesta etapa, a transferência entre múltiplas faixas não é obrigatória.

Definir claramente a política de sobreposição.

Sugestão inicial: impedir sobreposição de clipes na faixa única efetivamente editável e permitir espaços vazios intencionais.

A movimentação deve:

- Respeitar tempo inicial não negativo.
- Validar colisões.
- Preservar duração e pontos de origem.
- Atualizar a interface.
- Manter o projeto consistente.
- Ser reversível pelo histórico.

Não criar automaticamente comportamento de ripple edit sem decisão registrada.

### T9 — Implementar desfazer/refazer

Adicionar histórico de operações de edição.

Deverá contemplar:

- Inserção de clipe.
- Divisão.
- Aparo.
- Movimentação.
- Remoção, caso a remoção já exista ou seja necessária à interface.

Requisitos:

- Ctrl+Z para desfazer.
- Ctrl+Y ou Ctrl+Shift+Z para refazer.
- Histórico limitado de maneira documentada.
- Novas alterações após desfazer invalidam o ramo de refazer.
- Operações de arraste devem produzir uma única entrada lógica no histórico.
- Alterações inválidas não devem entrar no histórico.
- O histórico não deve tornar o projeto serializado incompatível.

Priorize comandos ou transições de estado verificáveis, sem acoplar o domínio a eventos específicos do React.

### T10 — Preservar o ciclo de vida do projeto

Garantir que:

1. O usuário possa salvar o projeto editado.
2. O arquivo salvo reflita as operações.
3. O projeto possa ser fechado e reaberto.
4. Os clipes mantenham posição, duração e referências.
5. Projetos criados na CARTA 001 continuem sendo carregados.
6. Projetos incompatíveis exibam erro claro.
7. O estado de alterações não salvas seja consistente com desfazer/refazer.
8. A pré-visualização retome uma posição inicial válida após abertura.

Caso o formato de projeto precise mudar, implemente migração versionada compatível com a arquitetura existente.

Não descarte dados desconhecidos de projetos antigos silenciosamente.

### T11 — Testes automatizados

Criar ou atualizar testes para:

**Domínio**
- Divisão válida.
- Divisão nos limites.
- Aparo válido e inválido.
- Movimentação.
- Colisão.
- Espaços vazios.
- Preservação da duração.
- Identificadores únicos.
- Desfazer/refazer.

**Persistência**
- Salvar e reabrir projeto editado.
- Compatibilidade com arquivos da fase anterior.
- Tratamento de dados inválidos.

**Segurança**
- Bloqueio de acesso a arquivos não autorizados.
- Validação de recursos de mídia.
- Impossibilidade de acessar caminhos arbitrários pelo renderer.

**Integração**
- Atualização do estado após operações.
- Sincronização entre playhead e monitor.
- Tratamento de mídia ausente.

Avalie a adoção de Playwright para testes E2E do Electron.

Se a configuração for viável nesta fase, implemente pelo menos um teste real do fluxo de abertura e interação. Se houver bloqueio técnico relevante, registre-o sem criar teste fictício.

### T12 — Validação manual do fluxo

Execute, na medida em que o ambiente permitir, este cenário:

1. Iniciar o CLARO Cut.
2. Criar um projeto.
3. Importar um MP4 compatível.
4. Inserir a mídia na timeline.
5. Visualizar o primeiro frame.
6. Reproduzir e pausar.
7. Posicionar o playhead.
8. Dividir um clipe.
9. Mover uma das partes.
10. Aparar suas extremidades.
11. Desfazer e refazer.
12. Salvar o projeto.
13. Reabrir e verificar a integridade.

Verifique também comportamento com vídeo de resolução inferior a Full HD e com caminhos contendo espaços e caracteres especiais.

Se não puder executar uma validação manual, informe exatamente o impedimento e quais testes alternativos foram realizados.

### T13 — Documentação e conclusão

Atualize os documentos afetados, especialmente:

- `docs/03-requisitos.md`
- `docs/04-regras-de-negocio.md`
- `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`
- `docs/07-modelo-de-dados.md`
- `docs/09-seguranca-e-riscos.md`
- `docs/10-roadmap.md`
- `docs/11-criterios-de-aceite.md`
- `docs/13-decisoes-e-pendencias.md`
- `README.md`, se os comandos ou requisitos de instalação mudarem.

Não reescreva documentos sem necessidade.

Registre novas decisões com identificadores sequenciais, preservando os existentes.

Ao concluir, produza um relatório com alterações, testes, limitações reais e próximo passo recomendado.

---

## A — ACEITE E AVALIAÇÃO

A CARTA 002 estará concluída quando os seguintes critérios forem atendidos.

### CA-002-01 — Pré-visualização

Um vídeo MP4 com codec suportado, importado pelo usuário e inserido na timeline, pode ser visualizado no monitor sem abrir aplicativo externo.

### CA-002-02 — Reprodução

O usuário consegue iniciar e pausar a reprodução, e a posição visual do playhead acompanha o tempo reproduzido dentro da tolerância documentada.

### CA-002-03 — Navegação

Clicar ou arrastar o playhead permite navegar pela sequência, respeitando os limites existentes e sem produzir tempos negativos.

### CA-002-04 — Divisão

Dividir um clipe em um ponto interno válido produz dois clipes, cujos intervalos de origem são contíguos e cuja duração total é preservada.

### CA-002-05 — Aparo

O usuário consegue modificar os pontos de entrada e saída sem afetar o arquivo original e sem ultrapassar a duração da mídia.

### CA-002-06 — Movimentação

Um clipe pode ser reposicionado na faixa. Posições inválidas ou sobreposições proibidas não são persistidas.

### CA-002-07 — Histórico

É possível desfazer e refazer divisão, aparo e movimentação. Cada arraste confirmado corresponde a uma única operação no histórico.

### CA-002-08 — Persistência

O projeto editado pode ser salvo, fechado e reaberto mantendo clipes, durações e posições.

### CA-002-09 — Compatibilidade

Um projeto válido da CARTA 001 continua legível, sem perda silenciosa de dados.

### CA-002-10 — Segurança

O mecanismo de prévia não oferece acesso arbitrário ao sistema de arquivos e não exige desabilitar as proteções fundamentais do Electron.

### CA-002-11 — Tratamento de erros

Arquivo ausente, mídia incompatível e operação inválida geram mensagens compreensíveis, sem travamento da aplicação ou corrupção do projeto.

### CA-002-12 — Qualidade técnica

- Build concluído.
- Lint aprovado.
- Testes unitários aprovados.
- Testes de integração aprovados.
- Nenhum segredo incorporado ao código.
- Documentação atualizada.
- Pendências não concluídas explicitamente registradas.

### CA-002-13 — Experiência central

O usuário consegue executar a sequência **importar → visualizar → navegar → dividir → aparar → mover → salvar → reabrir** sem depender de manipulação manual do JSON.

---

## ORIENTAÇÃO FINAL AO AGENTE

Priorize a qualidade do fluxo principal.

Caso encontre dificuldade que ameace a consistência do projeto, reduza recursos acessórios antes de comprometer a pré-visualização, as regras de tempo, a segurança ou a integridade dos arquivos.

Não amplie autonomamente o escopo para a CARTA 003.

Não declare uma funcionalidade concluída apenas porque sua interface foi criada. Confirme o comportamento real.

Ao finalizar, entregue:

1. Resumo objetivo do que foi implementado.
2. Arquivos principais alterados.
3. Decisões técnicas e justificativas.
4. Testes executados e resultados.
5. Funcionalidades concluídas.
6. Limitações e pendências.
7. Riscos remanescentes.
8. Sugestão fundamentada da CARTA 003, considerando o estado real do código.

**Objetivo final desta execução: transformar o CLARO Cut de uma base que organiza mídias em um editor capaz de realizar as primeiras edições visuais reais.**