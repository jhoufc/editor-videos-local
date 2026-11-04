PROMPT CARTA 003 — TIMELINE VISUAL, DRAG-AND-DROP E MULTIFAIXA
C — CONTEXTO
Você está desenvolvendo o CLARO Cut, um software desktop de edição de vídeos local, com Electron, React, TypeScript e integração com FFprobe.
O projeto concluiu duas etapas de desenvolvimento:
CARTA 001: fundação técnica, importação, domínio e persistência.
CARTA 002: monitor de vídeo, reprodução, timeline interativa, divisão, aparo, movimentação, histórico e prévia segura.
Estado atual informado pela CARTA 002
O aplicativo possui:
Protocolo de mídia claro-media://media/<token>.
Monitor integrado com reprodução de vídeo e áudio.
Playhead e régua temporal.
Zoom da timeline.
Seleção de clipes.
Divisão, aparo, movimentação e remoção.
Snap de posicionamento.
Desfazer/refazer com histórico limitado a 100 operações.
Persistência de projetos em formato .clarocut, schema 1.
Tempo canônico em microssegundos inteiros.
Edições alinhadas à grade de quadros.
Testes unitários, integração e Playwright E2E.
O relatório da etapa anterior informa 136 testes unitários e de integração aprovados, dois testes E2E e build sem erros.
Esses resultados devem ser verificados no repositório atual, não assumidos como verdade absoluta.
Problema desta etapa
Apesar da edição básica funcionar, a timeline ainda não possui uma experiência visual completa.
É necessário melhorar três aspectos fundamentais:
Inserção de mídia: o usuário deve poder arrastar arquivos da biblioteca diretamente para a timeline, em vez de depender exclusivamente de botões.
Visualização dos clipes: os vídeos precisam apresentar miniaturas na timeline, facilitando a identificação das cenas.
Organização multifaixa: o usuário precisa distribuir vídeos e áudios em faixas distintas, podendo mover e reorganizar clipes.
O objetivo é tornar a edição mais intuitiva e preparar o editor para composição, velocidade variável e exportação.
Documentação obrigatória
Antes de implementar, leia:
CLAUDE.md
README.md
docs/00-visao-geral.md
docs/02-escopo-mvp.md
docs/03-requisitos.md
docs/04-regras-de-negocio.md
docs/05-fluxos-e-jornadas.md
docs/06-arquitetura.md
docs/07-modelo-de-dados.md
docs/09-seguranca-e-riscos.md
docs/10-roadmap.md
docs/11-criterios-de-aceite.md
docs/13-decisoes-e-pendencias.md
Analise também o domínio existente, os contratos IPC, os componentes da timeline, a pré-visualização e a serialização.
Não reescreva componentes ou regras funcionais sem justificativa.
A — AÇÃO ESPERADA
Implementar uma timeline visual multifaixa com inserção por arrastar e soltar, miniaturas reais dos vídeos e organização independente de faixas.
Entregas centrais
1. Drag-and-drop de mídias
Permitir arrastar arquivos já importados da biblioteca para uma posição específica da timeline.
2. Miniaturas de vídeo na timeline
Apresentar quadros reais dos vídeos dentro dos clipes, respeitando a região aparada e a posição temporal.
3. Multifaixa
Permitir trabalhar inicialmente com:
Vídeo 1.
Vídeo 2.
Áudio 1.
Áudio 2.
Esses nomes representam uma configuração inicial, não um limite permanente do modelo de dados.
4. Movimentação entre faixas
O usuário deve poder arrastar clipes entre faixas compatíveis.
5. Composição visual básica
O monitor deve respeitar uma política documentada de prioridade das faixas de vídeo.
6. Áudio básico
Permitir inserir e organizar arquivos de áudio em faixas independentes, estabelecendo um comportamento real e verificável de reprodução.
A entrega não será considerada concluída se apenas desenhar faixas adicionais sem conectá-las corretamente ao domínio e à reprodução.
R — REGRAS E RESTRIÇÕES
R1 — Preservação do projeto
Manter Electron, React e TypeScript.
Preservar o isolamento de contexto do Electron.
Não desabilitar CSP ou sandbox para facilitar implementações.
Continuar usando o protocolo seguro existente.
Não recriar o motor da timeline.
Não alterar a representação de tempo sem justificativa.
Não perder compatibilidade com projetos anteriores.
Não modificar arquivos de vídeo originais.
R2 — Um único domínio de edição
Todas as operações devem usar o modelo de domínio existente.
O componente React pode administrar estados temporários de interação, como posição durante arraste, mas não deve criar uma segunda fonte independente de verdade para os clipes.
A posição final de um clipe deve ser validada pelo domínio antes de ser confirmada.
R3 — Operações atômicas
Inserir, mover ou alterar a faixa de um clipe deve resultar em uma transação lógica completa.
Caso a operação seja inválida, o estado anterior deve permanecer intacto.
Desfazer/refazer deve tratar uma operação confirmada como uma única entrada no histórico.
R4 — Integridade temporal
Tempo inicial nunca negativo.
Duração mínima de um quadro.
Aparo respeitando os limites da mídia.
Duração total corretamente calculada.
Snap baseado nas regras existentes.
Sem sobreposição na mesma faixa, salvo mudança explícita da regra documentada.
Sobreposição entre faixas de vídeo diferentes permitida.
Sem ripple edit automático.
Espaços vazios permitidos.
R5 — Compatibilidade de faixas
Vídeos devem ser inseridos em faixas de vídeo.
Arquivos somente de áudio devem ser inseridos em faixas de áudio.
Para mídias contendo vídeo e áudio, o agente deverá inspecionar o modelo atual e decidir como representar o áudio embutido sem duplicá-lo acidentalmente.
É permitido que um clipe de vídeo mantenha seu áudio vinculado nesta fase, desde que a reprodução e a futura exportação tenham regras inequívocas.
R6 — Escopo
Não implementar nesta CARTA:
Exportação de vídeo.
Velocidade variável.
Transições.
Efeitos.
Keyframes.
Legendas.
Correção de cor.
Mixagem profissional.
Automação de volume.
Renderização em GPU obrigatória.
Editor de áudio avançado.
Não adicionar recursos apenas por serem comuns em outros editores.
T — TAREFA DETALHADA
T1 — Auditar o projeto atual
Inspecione:
Estrutura das entidades de mídia, faixa e clipe.
Funções de edição.
Histórico de ações.
Renderização e estado da timeline.
Monitor e controlador de reprodução.
IPC.
Protocolo de mídia.
Persistência.
Testes existentes.
Identifique quais estruturas já oferecem suporte a múltiplas faixas e quais precisam evoluir.
Verifique se o schema 1 comporta essa evolução sem alteração. Se não comportar, crie migração versionada e testes de compatibilidade.
Apresente um plano curto antes das alterações.
T2 — Melhorar a interface da timeline
Organize a timeline para comportar:
Cabeçalho de cada faixa.
Área de clipes.
Régua temporal compartilhada.
Playhead atravessando as faixas.
Rolagem horizontal.
Rolagem vertical quando necessária.
Zoom temporal.
Seleção de clipes.
Indicadores de destino do arraste.
Identificação de faixas de vídeo e áudio.
A timeline deve continuar utilizável quando houver muitos clipes.
Não coloque toda a timeline em um único componente monolítico.
Separe responsabilidades quando isso melhorar manutenção e desempenho.
T3 — Implementar drag-and-drop da biblioteca
O usuário deverá conseguir:
Clicar em uma mídia importada.
Iniciar o arraste.
Mover o cursor até a timeline.
Visualizar uma representação temporária do clipe.
Identificar a faixa de destino.
Identificar o instante de inserção.
Soltar para inserir.
Receber feedback de sucesso ou erro.
Requisitos:
Respeitar o zoom da timeline.
Calcular a posição usando o mesmo sistema de coordenadas dos clipes.
Considerar a posição de rolagem.
Aplicar snap quando habilitado.
Validar o tipo de mídia.
Bloquear destinos incompatíveis.
Mostrar colisões antes de confirmar, quando possível.
Cancelar a operação com Esc.
Não inserir duplicatas por eventos de soltura repetidos.
Não depender do nome do arquivo para identificar a mídia.
A estratégia de arraste pode usar APIs nativas de drag-and-drop ou uma biblioteca apropriada. Escolha após avaliar a interação real no Electron.
Mantenha o botão atual de inserção como alternativa acessível.
A inserção por arraste deve ser testada no aplicativo real.
T4 — Implementar miniaturas dos vídeos na timeline
Criar um mecanismo para exibir quadros reais dentro dos clipes.
Comportamento esperado:
Cada clipe de vídeo apresenta miniaturas.
As miniaturas correspondem à mídia original.
O primeiro quadro mostrado respeita o ponto de entrada.
O último trecho respeita o ponto de saída.
As imagens acompanham o zoom.
Cortes atualizam a sequência visível.
Aparos atualizam os quadros apresentados.
Movimentar o clipe não altera a posição de origem das miniaturas.
Mídia ausente apresenta estado visual adequado.
Utilize distribuição temporal coerente, evitando simplesmente repetir uma imagem sem considerar os intervalos.
A quantidade de miniaturas deve depender da largura visível do clipe, com densidade limitada para preservar o desempenho.
Evite:
Extrair um quadro novo em cada renderização do React.
Executar processos FFmpeg sem limites.
Decodificar continuamente arquivos fora da área visível.
Manter imagens grandes desnecessariamente em memória.
Bloquear a interface enquanto as imagens são geradas.
T5 — Estratégia segura de geração e cache
Avalie a melhor abordagem para extrair miniaturas, considerando o protocolo seguro já existente e a necessidade de suporte a codecs.
É aceitável usar FFmpeg em processo local controlado, desde que a implementação respeite o ambiente existente e não confunda FFprobe com um decodificador de frames.
Requisitos técnicos:
Validar caminhos de mídia na camada privilegiada.
Executar processos sem shell.
Limitar concorrência.
Aplicar timeout.
Limitar tamanho e resolução de saída.
Tratar falhas de decodificação.
Permitir cancelar ou descartar trabalhos obsoletos.
Reutilizar resultados já produzidos.
Invalidar cache quando a mídia de origem mudar.
Não confiar em nomes de arquivos como identificadores únicos de cache.
Evitar registrar caminhos sensíveis em logs.
O cache poderá ser temporário ou persistido na área de dados da aplicação, conforme decisão técnica documentada.
Nunca modificar os arquivos originais.
Verificar o comportamento no ambiente de desenvolvimento e no aplicativo empacotado.
T6 — Implementar faixas múltiplas
Criar suporte funcional inicial para:
Duas faixas de vídeo.
Duas faixas de áudio.
A estrutura não deve depender de números fixos espalhados pelo código.
Cada faixa deve possuir:
Identificador estável.
Tipo.
Ordem visual.
Lista de clipes ou referências coerentes com o domínio existente.
Regras de compatibilidade.
O usuário deve conseguir identificar em qual faixa está trabalhando.
Preservar as posições e os identificadores após salvar e reabrir o projeto.
Projetos anteriores com uma única faixa devem continuar abrindo normalmente.
T7 — Movimentar clipes entre faixas
Permitir:
Arrastar clipes horizontalmente.
Arrastar clipes verticalmente entre faixas compatíveis.
Alterar simultaneamente faixa e posição temporal.
Cancelar operações.
Rejeitar colisões inválidas.
Desfazer/refazer movimentações.
Mostrar a posição de destino antes de soltar.
A movimentação deverá modificar os dados do domínio somente na confirmação da operação.
Não copiar o clipe quando o comportamento esperado for mover.
Garantir que a seleção permaneça associada ao identificador correto.
T8 — Composição básica de vídeo
Definir explicitamente a ordem das faixas.
Sugestão: Vídeo 2 aparece acima de Vídeo 1.
Quando houver dois vídeos no mesmo instante:
O vídeo da faixa superior deve ser exibido.
Lacunas na faixa superior deixam aparecer o vídeo inferior.
O monitor deve consultar o domínio para determinar a composição.
Alterações de posição devem atualizar a prévia.
Não criar efeitos de transparência ou blending que não façam parte do escopo.
Apenas suportar visualmente múltiplas faixas na timeline não é suficiente.
O comportamento do monitor deve refletir as faixas de forma coerente.
Investigue as limitações do uso de um único elemento HTML <video>.
Caso a composição exija alterações importantes no controlador de reprodução, escolha uma implementação tecnicamente sustentável, evitando sincronizar vários elementos de vídeo de maneira frágil e não testada.
Não prometa composição quadro a quadro perfeita quando o Chromium não oferecer essa garantia.
T9 — Áudio em faixas independentes
Permitir importar, inserir e posicionar mídias somente de áudio.
Implementar:
Representação visual própria dos clipes de áudio.
Duração coerente.
Movimentação.
Aparo.
Divisão, quando compatível com o domínio existente.
Histórico.
Persistência.
Reprodução básica verificável.
Avalie a utilização de Web Audio API ou outra solução local apropriada.
O resultado deve considerar o áudio dos vídeos e das faixas de áudio.
Não permitir reprodução duplicada do mesmo áudio por erro de roteamento.
Não criar controles de mute, solo ou volume se não estiverem realmente conectados ao mecanismo de reprodução.
A sincronização entre áudio e vídeo deve possuir testes e tolerâncias documentadas.
Se a mixagem simultânea confiável ampliar demais o escopo, priorize a organização e a reprodução básica correta, registre a limitação e não declare mixagem multifaixa como concluída.
T10 — Gerenciar desempenho
Avaliar a experiência com:
Clipes longos.
Vários clipes curtos.
Zoom elevado.
Zoom reduzido.
Rolagem horizontal.
Rolagem vertical.
Geração simultânea de miniaturas.
Operações repetidas de arraste.
Alteração de tamanho da janela.
Evitar que todo movimento do ponteiro gere uma atualização completa e custosa da interface.
Utilizar memoização, virtualização e cache somente quando houver benefício concreto.
Não introduzir infraestrutura complexa sem necessidade.
T11 — Preservar histórico e persistência
As novas ações devem funcionar com desfazer/refazer:
Inserção por arraste.
Movimentação entre faixas.
Mudança de posição.
Divisão e aparo nas novas faixas.
Remoção de clipes.
O histórico deve preservar a política já documentada de 100 entradas, salvo decisão técnica justificada.
Projetos salvos devem manter:
Ordem das faixas.
Tipo das faixas.
Clipes e respectivas mídias.
Posição temporal.
Pontos de entrada e saída.
Propriedades necessárias à composição.
Miniaturas derivadas não devem ser incorporadas indiscriminadamente ao arquivo de projeto.
T12 — Testes automatizados
Criar testes de domínio para:
Criação de faixas.
Tipos de faixas.
Inserção válida.
Inserção inválida.
Colisões.
Movimento entre faixas.
Ordem de composição.
Espaços vazios.
Exclusão de clipes.
Histórico.
Persistência.
Criar testes para o mecanismo de miniaturas:
Tempo de origem correto.
Respeito aos aparos.
Reaproveitamento de cache.
Invalidação.
Mídia ausente.
Falha do decodificador.
Cancelamento e concorrência.
Controle de acesso.
Criar ou atualizar E2E para validar:
Importar vídeo.
Arrastar da biblioteca até uma faixa.
Confirmar a posição.
Ver miniaturas reais.
Dividir o clipe.
Mover uma parte para outra faixa.
Verificar a composição visual no monitor.
Desfazer e refazer.
Salvar.
Reabrir.
Confirmar que os dados persistiram.
Criar também cenário com áudio separado, conforme o nível de reprodução efetivamente implementado.
Não substitua testes reais por afirmações de que a interface aparenta funcionar.
T13 — Avaliação visual
Além dos testes automatizados, execute uma validação visual do aplicativo.
Verifique:
Legibilidade das faixas.
Visibilidade dos clipes.
Contraste das miniaturas.
Posição do playhead.
Feedback de arraste.
Visibilidade das colisões.
Funcionamento do zoom.
Comportamento com janela reduzida.
Rolagem e alinhamento.
Clareza das mensagens de erro.
A interface deverá priorizar o monitor e a timeline, evitando que a biblioteca de mídias ocupe espaço excessivo.
T14 — Documentação
Atualize os documentos afetados:
docs/02-escopo-mvp.md
docs/03-requisitos.md
docs/04-regras-de-negocio.md
docs/05-fluxos-e-jornadas.md
docs/06-arquitetura.md
docs/07-modelo-de-dados.md
docs/09-seguranca-e-riscos.md
docs/10-roadmap.md
docs/11-criterios-de-aceite.md
docs/12-backlog-inicial.md
docs/13-decisoes-e-pendencias.md
Preserve os identificadores existentes e continue sua numeração.
Registre explicitamente as decisões relacionadas ao mecanismo de miniaturas, composição, áudio e comportamento das faixas.
A — ACEITE E AVALIAÇÃO
CA-003-01 — Arrastar mídia
O usuário consegue arrastar um vídeo da biblioteca para a timeline e inseri-lo na posição temporal escolhida, dentro da tolerância da grade de frames.
CA-003-02 — Feedback visual
Durante o arraste, a interface mostra a faixa e a posição de destino, distinguindo destinos válidos e inválidos.
CA-003-03 — Cancelamento
Pressionar Esc durante o arraste cancela a operação, sem modificar o projeto.
CA-003-04 — Miniaturas reais
Um vídeo compatível apresenta quadros extraídos de seu conteúdo dentro do clipe na timeline.
CA-003-05 — Aparos e miniaturas
Após aparar um clipe, a faixa de miniaturas corresponde ao novo intervalo de origem, sem exibir conteúdo fora dele.
CA-003-06 — Desempenho de miniaturas
A geração de imagens não bloqueia o uso da interface e possui limites documentados de concorrência, tamanho e cache.
CA-003-07 — Multifaixa
O usuário consegue trabalhar com duas faixas de vídeo e duas de áudio, com identificadores e tipos válidos.
CA-003-08 — Movimentação entre faixas
Um clipe pode ser transferido entre faixas compatíveis, preservando duração e origem, e respeitando a regra de colisões.
CA-003-09 — Composição
Havendo vídeos sobrepostos temporalmente em faixas diferentes, o monitor exibe o vídeo correspondente à faixa visualmente superior, conforme regra documentada.
CA-003-10 — Lacunas
Quando a faixa superior não contém mídia no tempo atual, o monitor apresenta o conteúdo da faixa inferior ou fundo preto, se não houver conteúdo.
CA-003-11 — Áudio
Um arquivo de áudio pode ser inserido em faixa apropriada, editado e reproduzido conforme o comportamento efetivamente implementado e documentado.
CA-003-12 — Histórico
Inserção e movimentação entre faixas podem ser desfeitas e refeitas corretamente.
CA-003-13 — Persistência
Após salvar e reabrir, faixas, clipes, durações, ordens e posições permanecem consistentes.
CA-003-14 — Compatibilidade
Projetos das etapas anteriores continuam abrindo sem perda silenciosa de informações.
CA-003-15 — Segurança
O mecanismo de geração de miniaturas e os novos recursos de mídia não permitem acesso arbitrário ao sistema de arquivos nem exigem enfraquecer a segurança do Electron.
CA-003-16 — Qualidade
Typecheck aprovado.
Lint aprovado.
Build aprovado.
Testes unitários e integração aprovados.
Testes E2E relevantes aprovados.
Ausência de regressões conhecidas não documentadas.
Documentação atualizada.
CA-003-17 — Experiência ponta a ponta
O usuário consegue executar:
Importar vídeo → arrastar para a timeline → visualizar miniaturas → criar ou usar outra faixa → mover clipe → visualizar a composição → desfazer/refazer → salvar → reabrir.
O fluxo deve funcionar no aplicativo real.
PRIORIDADE DE IMPLEMENTAÇÃO
Implemente nesta ordem:
P0 — Obrigatório
Auditoria e compatibilidade.
Drag-and-drop da biblioteca para a timeline.
Miniaturas reais dos vídeos.
Modelo e interface de múltiplas faixas.
Movimentação entre faixas.
Histórico e persistência.
Testes dos fluxos anteriores.
P1 — Integração multimídia
8. Composição visual básica no monitor.
9. Faixas de áudio independentes com reprodução básica.
10. Testes de sincronização e integração.
Não sacrifique a estabilidade de P0 para concluir P1 rapidamente.
Se P1 exigir mudanças arquiteturais significativas, documente o impedimento, implemente somente o que for verificavelmente correto e apresente uma etapa complementar, sem declarar a CARTA 003 totalmente concluída.
ORIENTAÇÃO FINAL
Trabalhe sobre o código existente.
Não adicione funcionalidades apenas para aumentar o número de recursos.
Evite interfaces que aparentem funcionar mas não estejam conectadas ao domínio e ao mecanismo de reprodução.
A correção entre modelo, timeline e monitor tem prioridade sobre efeitos visuais.
Ao finalizar, entregue:
O que foi implementado.
Arquivos criados e modificados.
Decisões técnicas.
Testes executados e resultados.
Demonstração ou descrição verificável dos fluxos.
Limitações reais.
Pendências atualizadas.
Riscos remanescentes.
Recomendação para a CARTA 004.
Objetivo final: transformar a timeline do CLARO Cut em um espaço de edição visual multifaixa, com arrastar e soltar, miniaturas reais e organização coerente de vídeo e áudio.