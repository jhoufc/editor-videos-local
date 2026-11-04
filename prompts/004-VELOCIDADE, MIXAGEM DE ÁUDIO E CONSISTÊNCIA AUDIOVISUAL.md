# PROMPT CARTA 004 — VELOCIDADE, MIXAGEM DE ÁUDIO E CONSISTÊNCIA AUDIOVISUAL

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, um editor de vídeos desktop e local, construído com Electron, React, TypeScript, FFprobe e FFmpeg.

O projeto passou por três etapas:

- **CARTA 001:** fundação técnica, importação, domínio, persistência e segurança.
- **CARTA 002:** monitor, reprodução, timeline interativa, cortes, aparos, movimentação e histórico.
- **CARTA 003:** drag-and-drop, miniaturas reais, múltiplas faixas, composição visual e reprodução básica de áudio.

### Estado atual informado

A aplicação possui:

- Quatro faixas iniciais: Vídeo 1, Vídeo 2, Áudio 1 e Áudio 2.
- Inserção e movimentação de clipes por arrastar e soltar.
- Seleção, divisão, aparo, remoção e desfazer/refazer.
- Miniaturas extraídas pelo FFmpeg.
- Protocolo seguro `claro-media://`.
- Reprodução visual baseada na faixa de vídeo superior.
- Elementos de áudio sincronizados com o tempo do projeto.
- Projetos `.clarocut`, com persistência versionada.
- Tempo canônico em microssegundos.
- Testes unitários, de integração e E2E.

O relatório da CARTA 003 informa 163 testes unitários e de integração aprovados e três E2E aprovados.

Essas informações são o ponto de partida, não uma garantia. Inspecione o código real.

### Problema desta etapa

A edição multifaixa existe, porém há limitações que podem gerar diferenças entre o que o usuário escuta e o que será exportado futuramente.

Os principais problemas relatados são:

1. O áudio de um vídeo encoberto por outra faixa deixa de ser reproduzido.
2. A soma dos áudios não possui proteção suficiente contra clipping.
3. A velocidade variável existe parcialmente no domínio, mas não na experiência de edição.
4. Mudanças de clipe ou camada provocam pequenas interrupções.
5. Mídias ausentes não podem ser religadas.
6. Algumas falhas de decodificação de áudio não apresentam mensagens adequadas.

### Objetivo da CARTA 004

Criar um comportamento audiovisual consistente e verificável, com controle de velocidade, mixagem básica de áudio, sincronização e recuperação de mídias ausentes.

Esta etapa deve preparar o editor para a futura exportação, mas **não deve implementar o renderizador final**.

### Fontes de verdade

Antes de qualquer alteração, leia:

- `CLAUDE.md`
- `README.md`
- `docs/02-escopo-mvp.md`
- `docs/03-requisitos.md`
- `docs/04-regras-de-negocio.md`
- `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`
- `docs/07-modelo-de-dados.md`
- `docs/09-seguranca-e-riscos.md`
- `docs/10-roadmap.md`
- `docs/11-criterios-de-aceite.md`
- `docs/13-decisoes-e-pendencias.md`

Inspecione também:

- Modelo de clipes e faixas.
- Funções de velocidade e duração.
- Controlador de reprodução.
- Monitor.
- Motor de composição.
- Gerenciamento de áudio.
- Histórico.
- Serialização.
- IPC.
- Protocolo de mídia.
- Testes existentes.

Preserve decisões anteriores quando continuarem adequadas. Divergências devem ser registradas e justificadas.

---

## A — AÇÃO ESPERADA

Entregar cinco melhorias principais.

### A1 — Velocidade de reprodução

Permitir alterar a velocidade de clipes de vídeo e áudio entre **0,5x e 2x**, respeitando a duração da timeline e os limites da mídia original.

### A2 — Áudio independente da visibilidade

O áudio de um clipe de vídeo não deve desaparecer simplesmente porque outra faixa de vídeo está sendo exibida por cima dele.

### A3 — Mixagem básica

Implementar reprodução simultânea de fontes de áudio, controle básico de volume e mute, além de proteção contra clipping.

### A4 — Recuperação de mídia ausente

Permitir apontar um novo arquivo para uma mídia ausente, com validação antes de atualizar suas referências.

### A5 — Contrato audiovisual

Centralizar as regras necessárias para que a futura exportação interprete o projeto da mesma forma que a pré-visualização.

A implementação deve manter a edição não destrutiva e ser compatível com os projetos existentes.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Preservação da arquitetura

- Não reescreva a aplicação do zero.
- Preserve Electron, React e TypeScript.
- Não desabilite CSP, sandbox ou isolamento de contexto.
- Não exponha arquivos arbitrários ao renderer.
- Preserve o modelo canônico de tempo em microssegundos inteiros.
- Não introduza serviços externos.
- Não utilize soluções simuladas como se fossem funcionalidades concluídas.
- Mantenha a edição não destrutiva.

### R2 — Velocidade e duração

Adote a relação conceitual:

**Duração na timeline = duração utilizada da mídia original / velocidade.**

Use uma política determinística de arredondamento à grade de frames do projeto.

O domínio deverá:

- Rejeitar velocidade zero ou negativa.
- Rejeitar valores fora do intervalo definido.
- Preservar o trecho de origem ao alterar a velocidade.
- Atualizar a duração do clipe na timeline.
- Revalidar colisões.
- Impedir que o clipe ultrapasse os limites da mídia.
- Preservar precisão e consistência temporal.

Não altere a posição de clipes vizinhos automaticamente.

### R3 — Regra do áudio encoberto

Adote como regra inicial:

**A composição visual e a composição sonora são independentes.**

A faixa superior determina a imagem exibida quando houver vídeos sobrepostos.

O áudio de cada clipe de vídeo pode continuar sendo reproduzido, mesmo quando a imagem estiver encoberta, desde que:

- O clipe esteja ativo no tempo da timeline.
- O clipe possua áudio.
- A fonte não esteja silenciada.
- O usuário não tenha desativado sua reprodução.

A mesma fonte de áudio não pode ser reproduzida duas vezes acidentalmente.

Se a estrutura atual não permitir essa regra de forma confiável, proponha uma evolução proporcional e documente a decisão antes de implementá-la.

### R4 — Mixagem e proteção de saída

A mixagem deve suportar múltiplas fontes simultâneas.

Controle de volume e mute deve funcionar de verdade, sem apenas modificar elementos visuais.

A saída não deve introduzir clipping evitável decorrente da soma de fontes.

Avalie uma estratégia adequada de ganho, controle de pico ou processamento dinâmico.

Não confunda limitação de pico com normalização automática. Se utilizar compressor ou limitador, documente seus parâmetros e efeitos.

Não declare ausência absoluta de distorção sem testes.

### R5 — Velocidade e áudio

Quando a velocidade de um vídeo for alterada, seu áudio associado deverá acompanhar o mesmo mapeamento temporal.

Priorize preservação de altura tonal quando a tecnologia permitir.

Não prometa preservação perfeita de pitch sem validação do mecanismo adotado.

A velocidade não poderá provocar reprodução fora do intervalo editado.

### R6 — Segurança e integridade

- Não sobrescrever mídias originais.
- Validar qualquer novo caminho selecionado pelo usuário.
- Não aceitar caminhos arbitrários enviados pelo renderer.
- Manter os tokens de acesso restritos às mídias autorizadas.
- Preservar permissões do protocolo local.
- Não registrar conteúdo sensível em logs.
- Não abrir arquivos para escrita quando apenas leitura for necessária.

### R7 — Escopo controlado

Não implementar:

- Exportação final.
- Transições.
- Efeitos.
- Keyframes.
- Automação de volume.
- Equalizador.
- Redução de ruído.
- Edição espectral.
- IA.
- Renderização em GPU.
- Proxy de vídeo completo.
- Suporte universal a codecs.

A melhoria da experiência de edição não deve comprometer a estabilidade já alcançada.

---

## T — TAREFA DETALHADA

### T1 — Auditoria da reprodução atual

Antes de alterar código:

1. Analise como o monitor escolhe o vídeo visível.
2. Identifique como os áudios das faixas independentes são reproduzidos.
3. Localize o tratamento do áudio embutido nos vídeos.
4. Verifique como o relógio da timeline funciona.
5. Identifique como clipes são sincronizados.
6. Inspecione as funções de velocidade já existentes.
7. Verifique o formato persistido dos clipes.
8. Execute os testes disponíveis.

Apresente um plano técnico resumido e identifique os riscos da arquitetura de áudio.

Não substitua componentes estáveis por uma arquitetura mais complexa sem necessidade.

### T2 — Definir um contrato de reprodução

Criar ou consolidar funções puras que, dado um projeto e um instante da timeline, determinem:

- Qual vídeo deve ser exibido.
- Qual posição da mídia original corresponde ao instante.
- Quais fontes de áudio estão ativas.
- Qual posição temporal corresponde a cada fonte.
- A velocidade aplicável a cada fonte.
- A duração do trecho.
- Os estados de volume e mute aplicáveis.

Essas funções deverão ser reutilizáveis pelo controlador de pré-visualização e, futuramente, pelo adaptador de exportação.

Não acoplar regras de composição a elementos HTML.

Documentar a política adotada para as bordas de intervalos, especialmente quando um clipe termina exatamente onde outro começa.

### T3 — Implementar velocidade no domínio

Inspecionar a implementação parcial existente.

Garantir suporte consistente a:

- 0,5x.
- 0,75x.
- 1x.
- 1,25x.
- 1,5x.
- 2x.

A representação interna pode permitir valores adicionais dentro do intervalo.

O sistema deve recalcular a duração do clipe com precisão determinística.

Ao alterar a velocidade:

1. Validar o novo valor.
2. Calcular a duração resultante.
3. Validar a faixa.
4. Detectar colisões.
5. Confirmar ou rejeitar integralmente a operação.
6. Registrar a alteração no histórico.

Não ativar ripple edit automaticamente.

### T4 — Controle de velocidade na interface

Adicionar um controle de velocidade para o clipe selecionado.

Sugestão de interface:

- Campo ou seletor de velocidade.
- Presets comuns.
- Botão de retorno para 1x.
- Indicação visual de velocidade diferente de 1x.
- Feedback de erros.

O controle deverá funcionar para vídeo e áudio quando suportado.

Não oferecer valores que o domínio não consiga executar.

A alteração deve ser reversível por desfazer/refazer.

Atualizar a representação visual de duração e miniaturas quando necessário.

### T5 — Reprodução com velocidade variável

Fazer o monitor respeitar a velocidade do clipe ativo.

A posição na mídia original deve ser derivada do tempo da sequência e da velocidade, evitando acúmulo de erro.

Verificar:

- Reprodução normal.
- Reprodução acelerada.
- Reprodução lenta.
- Pausa.
- Seek.
- Divisão após alteração de velocidade.
- Aparo de clipe acelerado.
- Troca entre clipes com velocidades diferentes.
- Lacunas.
- Término da sequência.

O playhead deve refletir o tempo do projeto, não simplesmente o tempo interno do elemento de vídeo.

Definir tolerâncias objetivas de sincronização e medir o comportamento real.

### T6 — Revisar arquitetura de áudio

Avaliar a implementação atual e escolher uma estratégia que permita:

- Áudio embutido nos vídeos.
- Arquivos de áudio em faixas independentes.
- Fontes simultâneas.
- Controle de volume.
- Mute.
- Velocidade.
- Sincronização.
- Saída única sem duplicação.

Avalie o uso de Web Audio API com elementos de mídia existentes, inclusive as limitações de roteamento, ciclo de vida e compatibilidade.

Não assuma que a única solução seja carregar e decodificar arquivos inteiros na memória.

Se utilizar um grafo de áudio, gerencie a criação, conexão, reutilização e desconexão dos nós.

Evite criar um novo grafo ou novas fontes desnecessariamente a cada atualização do React.

### T7 — Implementar áudio de vídeos encobertos

Cenário obrigatório:

- Vídeo A na faixa inferior, com narração.
- Vídeo B na faixa superior, com imagem sobreposta.
- A imagem apresentada é a do vídeo B.
- O áudio do vídeo A continua audível.
- O áudio do vídeo B também poderá ser ouvido se estiver habilitado.

As fontes deverão respeitar seus próprios intervalos, aparos e velocidades.

Não tocar áudio fora do trecho correspondente.

Não duplicar o áudio do vídeo exibido.

Essa funcionalidade deve ser testada no aplicativo real, não apenas por inspeção do domínio.

### T8 — Implementar volume e mute

Adicionar controle básico de volume e mute por faixa ou por fonte, conforme a arquitetura mais simples e consistente.

Prefira começar com controle por faixa.

Requisitos:

- Volume padrão documentado.
- Mute efetivo.
- Atualização durante reprodução.
- Persistência do estado.
- Desfazer/refazer quando fizer parte de uma operação persistente.
- Compatibilidade com projetos anteriores.

Controles devem indicar claramente o estado atual.

Se for necessário alterar o schema, utilizar migração versionada, sem perder informações desconhecidas.

### T9 — Prevenir clipping

Implementar uma estratégia de saída que considere a soma de fontes simultâneas.

Criar testes com sinais de áudio conhecidos, quando viável.

Avaliar casos com:

- Uma fonte.
- Duas fontes simultâneas.
- Três fontes simultâneas.
- Mudança de volume.
- Mute.
- Alteração de velocidade.
- Entrada e saída de clipes.

Documentar o comportamento de ganho e limitação.

Não aplicar redução excessiva de volume apenas para mascarar problemas de mixagem.

### T10 — Melhorar sincronização

Inspecionar o mecanismo atual de correção de desvios superiores a 120 ms.

Evitar correções que causem saltos frequentes ou oscilações.

Definir:

- Fonte principal de tempo.
- Política de atualização do playhead.
- Tolerância de sincronização.
- Política de correção de drift.
- Comportamento ao pausar.
- Comportamento ao buscar um instante.
- Tratamento de mudanças de velocidade.

Medir os desvios durante reprodução contínua e após seeks.

Não prometer precisão absoluta por frame quando o motor utilizado não oferecer essa garantia.

### T11 — Investigar interrupções entre clipes

Reproduzir cenários com:

- Clipes consecutivos da mesma mídia.
- Clipes consecutivos de mídias diferentes.
- Alternância entre faixas.
- Mudanças de velocidade.
- Áudio contínuo sob vídeo com cortes.

Medir ou registrar a latência observável nas trocas.

Avaliar otimizações de pré-carregamento ou preparação da próxima mídia.

Não introduzir um sistema complexo de múltiplos decodificadores apenas para eliminar pequenas pausas sem evidência de necessidade.

Se a interrupção permanecer, registrar sua causa provável, impacto e estratégia futura.

### T12 — Religar mídia ausente

Na biblioteca, disponibilizar uma ação de religação para arquivos ausentes.

Fluxo:

1. Detectar mídia ausente.
2. Exibir seu estado.
3. Permitir escolher um novo arquivo por diálogo nativo.
4. Ler seus metadados.
5. Validar sua compatibilidade com os clipes existentes.
6. Atualizar a referência somente após confirmação válida.
7. Renovar as autorizações de acesso.
8. Invalidar miniaturas antigas.
9. Atualizar a pré-visualização.
10. Salvar a alteração no projeto.

A validação deve considerar duração, streams necessários e trechos efetivamente utilizados.

Se o arquivo substituto não atender às referências existentes, não alterar o projeto silenciosamente.

Não exija nome idêntico como prova suficiente de compatibilidade.

### T13 — Melhorar tratamento de codecs

Mídias importadas podem conter streams que a pré-visualização não consegue decodificar.

Verificar se a aplicação diferencia:

- Mídia ausente.
- Arquivo ilegível.
- Vídeo não suportado.
- Áudio não suportado.
- Falha temporária.
- Erro de permissão.

Não apresentar silêncio como se fosse reprodução bem-sucedida quando houver uma falha de decodificação detectável.

Mensagens devem ser compreensíveis e indicar a limitação real.

### T14 — Testes unitários

Criar testes para:

- Cálculo de duração com velocidade.
- Mapeamento timeline → mídia original.
- Limites de velocidade.
- Operações inválidas.
- Colisões após alteração de velocidade.
- Divisão e aparo de clipes acelerados.
- Regras de áudio encoberto.
- Determinação de fontes ativas.
- Volume e mute.
- Histórico.
- Serialização.
- Compatibilidade com projetos antigos.
- Validação de religação.

### T15 — Testes de integração e E2E

Criar ou ampliar testes que comprovem:

**Cenário 1 — Velocidade**

1. Importar um vídeo.
2. Inserir na timeline.
3. Alterar para 2x.
4. Verificar redução da duração.
5. Reproduzir.
6. Desfazer/refazer.
7. Salvar e reabrir.

**Cenário 2 — Áudio encoberto**

1. Inserir vídeo narrado na faixa inferior.
2. Inserir vídeo sobreposto na faixa superior.
3. Reproduzir.
4. Confirmar imagem da faixa superior.
5. Confirmar que o áudio inferior continua ativo.
6. Verificar ausência de duplicação.

Use evidência verificável da saída de áudio, não apenas o estado dos controles.

**Cenário 3 — Mixagem**

1. Inserir duas ou mais fontes de áudio.
2. Reproduzir simultaneamente.
3. Alterar volumes.
4. Aplicar mute.
5. Validar comportamento e proteção contra clipping.

**Cenário 4 — Religação**

1. Abrir projeto com mídia ausente.
2. Escolher arquivo substituto válido.
3. Confirmar atualização.
4. Reproduzir.
5. Salvar e reabrir.

**Cenário 5 — Segurança**

Validar que os novos mecanismos não permitem acesso a caminhos arbitrários ou a mídias não autorizadas.

Preserve os testes anteriores.

Não declare um teste aprovado quando ele não tiver sido executado.

### T16 — Especificação para exportação futura

Criar:

`docs/14-contrato-audiovisual.md`

Documentar o contrato de interpretação da timeline, incluindo:

- Tempo do projeto.
- Intervalos dos clipes.
- Mapeamento de velocidade.
- Ordem das faixas de vídeo.
- Composição visual.
- Ativação das fontes de áudio.
- Comportamento de áudio encoberto.
- Volume.
- Mute.
- Mixagem.
- Limitação de pico.
- Lacunas.
- Sincronização.
- Política de arredondamento.
- Tratamento de arquivos ausentes.

Esse documento deverá orientar a CARTA 005.

O futuro exportador poderá utilizar tecnologias diferentes do monitor, mas deverá seguir as mesmas regras semânticas.

Não confunda equivalência de composição com igualdade exata entre pixels decodificados por motores diferentes.

### T17 — Atualização da documentação

Atualize os documentos afetados:

- `docs/02-escopo-mvp.md`
- `docs/03-requisitos.md`
- `docs/04-regras-de-negocio.md`
- `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`
- `docs/07-modelo-de-dados.md`
- `docs/08-integracoes.md`, se aplicável.
- `docs/09-seguranca-e-riscos.md`
- `docs/10-roadmap.md`
- `docs/11-criterios-de-aceite.md`
- `docs/12-backlog-inicial.md`
- `docs/13-decisoes-e-pendencias.md`
- `docs/14-contrato-audiovisual.md`

Preserve a numeração existente.

Antes de criar novos IDs, verifique os identificadores já utilizados.

Registre qualquer alteração na política de áudio e nos contratos persistidos.

---

## A — ACEITE E AVALIAÇÃO

### CA-004-01 — Velocidade

Um clipe de 10 segundos de origem, reproduzido integralmente a 2x, ocupa 5 segundos da timeline, respeitando a quantização temporal definida.

### CA-004-02 — Velocidade reduzida

Um clipe de 10 segundos de origem a 0,5x ocupa 20 segundos da timeline.

### CA-004-03 — Interface

O usuário consegue alterar a velocidade pela interface e visualizar a nova duração do clipe.

### CA-004-04 — Histórico

Alterar velocidade pode ser desfeito e refeito sem perda de dados.

### CA-004-05 — Reprodução

O monitor utiliza a velocidade definida e respeita os limites de entrada e saída.

### CA-004-06 — Áudio encoberto

Um vídeo na faixa inferior continua fornecendo áudio mesmo quando sua imagem está encoberta por um clipe superior, respeitando mute e demais regras documentadas.

### CA-004-07 — Sem duplicação

O áudio de uma mídia não é duplicado por estar simultaneamente associado ao monitor e ao mecanismo de mixagem.

### CA-004-08 — Mixagem

Duas fontes simultâneas são audíveis e seus controles de volume e mute funcionam individualmente conforme o modelo definido.

### CA-004-09 — Proteção de saída

A mistura de fontes possui proteção de pico implementada e testes que verificam seu comportamento com sinais conhecidos, sem clipping digital de saída nos cenários testados.

### CA-004-10 — Sincronização

Áudio e vídeo mantêm os limites de desvio documentados nos testes realizados, inclusive após seek e alteração de velocidade.

### CA-004-11 — Religação

É possível recuperar uma mídia ausente através de um diálogo nativo, preservando os clipes e rejeitando substituições incompatíveis.

### CA-004-12 — Persistência

Velocidade, volume, mute e referências de mídia permanecem consistentes após salvar e reabrir.

### CA-004-13 — Compatibilidade

Projetos criados pelas CARTAS anteriores continuam abrindo, sem perda silenciosa de dados.

### CA-004-14 — Erros

Falhas detectáveis de decodificação de áudio e vídeo geram feedback apropriado.

### CA-004-15 — Segurança

Nenhuma alteração permite leitura arbitrária de arquivos ou exige desabilitar proteções do Electron.

### CA-004-16 — Qualidade técnica

- Typecheck aprovado.
- Lint aprovado.
- Formatação aprovada.
- Build aprovado.
- Testes unitários aprovados.
- Testes de integração aprovados.
- E2E relevantes aprovados.
- Sem regressões conhecidas não documentadas.

### CA-004-17 — Contrato audiovisual

O arquivo `docs/14-contrato-audiovisual.md` existe, contém regras concretas e corresponde ao comportamento implementado.

### CA-004-18 — Fluxo ponta a ponta

O usuário consegue executar:

**Importar → inserir → sobrepor vídeos → ajustar velocidade → controlar áudio → reproduzir → desfazer/refazer → salvar → reabrir.**

A reprodução deve respeitar as regras de composição documentadas.

---

## ORDEM DE EXECUÇÃO E CONTROLE DE ESCOPO

Priorize:

**P0 — Contrato audiovisual e velocidade**
1. Auditoria.
2. Definição do contrato temporal e de composição.
3. Velocidade no domínio e interface.
4. Reprodução com velocidade variável.
5. Testes.

**P1 — Áudio confiável**
6. Revisão da arquitetura de áudio.
7. Reprodução de áudio de vídeos encobertos.
8. Volume e mute.
9. Proteção contra clipping.
10. Testes de sincronização.

**P2 — Robustez**
11. Religação de mídia ausente.
12. Tratamento de codecs.
13. Avaliação de interrupções entre cortes.
14. Documentação e validação final.

Se P2 ameaçar a estabilidade ou o prazo lógico da execução, registre a pendência e recomende uma CARTA complementar. Não sacrifique os critérios críticos de P0 e P1.

Não declare a CARTA inteira concluída quando critérios obrigatórios permanecerem não atendidos.

---

## RELATÓRIO FINAL OBRIGATÓRIO

Ao concluir, informe:

1. O que realmente foi implementado.
2. Arquivos principais criados e modificados.
3. Mudanças no modelo de dados.
4. Decisões arquiteturais.
5. Como funciona a reprodução de áudio de vídeos encobertos.
6. Como funciona o controle de velocidade.
7. Como a mixagem evita clipping.
8. Resultados dos testes, incluindo medições.
9. Limitações e pendências.
10. Riscos remanescentes.
11. Estado da documentação.
12. Recomendações fundamentadas para a CARTA 005.

Não recomende recursos apenas por preferência pessoal. Relacione cada proposta ao MVP e ao estado real do projeto.

**OBJETIVO FINAL:** preparar o CLARO Cut para interpretar sua timeline de forma consistente, com velocidade variável e áudio multifaixa, estabelecendo as regras necessárias para implementar uma exportação Full HD confiável na próxima etapa.