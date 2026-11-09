# PROMPT CARTA 006 — REMOÇÃO AUTOMÁTICA DE FUNDO COM IA LOCAL

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, editor de vídeo desktop, local e não destrutivo, construído com Electron, React, TypeScript, FFmpeg e FFprobe.

O aplicativo possui uma arquitetura modular de domínio, timeline, pré-visualização, processamento de mídia e exportação.

As CARTAS anteriores implementaram ou planejaram:

- Importação de vídeos e áudios.
- Timeline multifaixa.
- Cortes e aparos.
- Velocidade variável.
- Transformações de escala e posição.
- Composição visual em camadas.
- Controle de áudio.
- Projetos persistentes.
- Exportação MP4.
- Controles de visualização e organização das faixas.

A CARTA 005.4 foi destinada à composição verdadeira de vídeos simultâneos, incluindo transparência fora das áreas transformadas.

**A implementação final da CARTA 005.4 ainda não foi comprovada pelo relatório fornecido nesta conversa.** Antes de iniciar, verifique o estado real do repositório. Caso a composição alfa multifaixa esteja incompleta, registre e resolva a dependência mínima necessária para esta funcionalidade.

### Problema

O usuário precisa destacar automaticamente uma pessoa de um vídeo e remover o cenário atrás dela.

Atualmente, isso exige ferramentas externas ou procedimentos manuais demorados.

O CLARO Cut deverá oferecer essa capacidade diretamente no editor, como sua primeira funcionalidade avançada assistida por IA.

### Objetivo

Implementar remoção automática de fundo de pessoas, com qualidade visual adequada, estabilidade temporal e processamento local.

O recurso será aplicado a trechos curtos da timeline, com duração máxima inicial de 60 segundos.

### Princípio central

A funcionalidade deverá gerar uma representação de transparência que preserve a pessoa e revele as camadas inferiores da composição.

A IA não deverá substituir permanentemente a mídia original.

O usuário poderá desativar e reativar o efeito sem perder o vídeo de origem.

### Documentação

Antes de implementar, leia:

- `CLAUDE.md`
- `README.md`
- `docs/02-escopo-mvp.md`
- `docs/03-requisitos.md`
- `docs/04-regras-de-negocio.md`
- `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`
- `docs/07-modelo-de-dados.md`
- `docs/08-integracoes.md`
- `docs/09-seguranca-e-riscos.md`
- `docs/10-roadmap.md`
- `docs/11-criterios-de-aceite.md`
- `docs/12-backlog-inicial.md`
- `docs/13-decisoes-e-pendencias.md`
- `docs/14-contrato-audiovisual.md`
- `docs/15-exportacao-e-renderizacao.md`
- `docs/17-transformacoes-e-edicao-essencial.md`, se existir.
- `docs/18-faixas-composicao-e-workspace.md`, se existir.
- `docs/19-composicao-em-camadas-e-alinhamento.md`, se existir.

Inspecione também os componentes da timeline, domínio de composição, exportador FFmpeg, processamento de miniaturas, serialização e IPC.

O código real e a documentação devem ser confrontados. Não presuma que todas as etapas anteriores estejam concluídas apenas pelo histórico dos prompts.

---

## A — AÇÃO ESPERADA

Implementar a ferramenta:

**Remover fundo (IA)**

### Funcionamento principal

1. O usuário importa um vídeo contendo uma pessoa.
2. Insere o vídeo na timeline.
3. Divide ou apara o clipe para selecionar um trecho de até 60 segundos.
4. Seleciona o clipe.
5. Aciona Remover fundo (IA).
6. O aplicativo verifica a duração e os recursos necessários.
7. O sistema processa somente o trecho selecionado.
8. O usuário acompanha o progresso.
9. Ao concluir, o monitor apresenta a pessoa com fundo transparente.
10. Se houver outro vídeo ou imagem abaixo, ele aparece como fundo.
11. O usuário pode ligar ou desligar a remoção.
12. O projeto pode ser salvo e reaberto.
13. A exportação utiliza o mesmo resultado do processamento.

### Resultado esperado

O CLARO Cut deve conseguir destacar pessoas em movimento, preservando razoavelmente:

- Cabelo.
- Rosto.
- Braços.
- Mãos.
- Contornos do corpo.
- Movimentos da cabeça.
- Roupas.
- Mudanças graduais de posição.

Não prometa resultado perfeito em todas as condições.

A qualidade deverá ser avaliada por testes reais, especialmente nas bordas e na estabilidade entre quadros.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Duração máxima de 60 segundos

O recurso só poderá processar um clipe cujo trecho utilizado seja elegível.

Validar simultaneamente:

- Duração do intervalo utilizado na mídia original: no máximo 60 segundos.
- Duração efetiva do clipe na timeline, considerando velocidade: no máximo 60 segundos.
- Quantidade de quadros dentro do limite operacional documentado.

O limite é inclusivo: exatamente 60 segundos é permitido quando os demais critérios forem atendidos.

Não processar um arquivo inteiro de vários minutos apenas porque o usuário selecionou um clipe curto.

Exemplo:

Um vídeo de origem com 20 minutos poderá receber o efeito em um trecho aparado de 30 segundos.

O processamento deverá utilizar somente os intervalos necessários da mídia original.

A validação não poderá ser contornada alterando a velocidade do clipe.

### R2 — Processamento não destrutivo

Nunca sobrescrever o arquivo original.

O sistema deverá armazenar o resultado do processamento em recursos derivados ou cache controlado.

O projeto continuará referenciando a mídia original.

O efeito poderá ser desativado sem reprocessar ou restaurar arquivos originais.

### R3 — Escopo de conteúdo

Nesta primeira versão, priorizar **pessoas**.

Não prometer remoção automática universal para:

- Objetos arbitrários.
- Veículos.
- Animais.
- Produtos.
- Paisagens.
- Multidões complexas.
- Cenas com múltiplos sujeitos que exigem seleção individual.

Se o modelo suportar mais de uma pessoa automaticamente, documente a política de preservação dos sujeitos.

Não introduza um editor completo de máscaras nesta CARTA.

### R4 — Qualidade de recorte

Priorizar técnicas de matting que produzam alfa contínuo, não apenas máscaras binárias.

Evitar, sempre que possível:

- Bordas serrilhadas.
- Halo branco.
- Halo escuro.
- Vazamento do fundo.
- Transparência excessiva no rosto.
- Perda acentuada de cabelos.
- Oscilação das bordas.
- Desaparecimento intermitente de partes do corpo.

Não usar apenas remoção por cor como implementação principal do recurso automático.

### R5 — Estabilidade temporal

O processamento deverá considerar a continuidade entre quadros quando a tecnologia permitir.

Um bom resultado isolado em um frame não é suficiente.

Avaliar flicker, variações bruscas de alfa, perda temporária do sujeito e recuperação após movimento.

Se houver suavização temporal, evitar fantasmas ou rastros nas bordas de objetos em movimento.

### R6 — Uso local

A inferência deve ocorrer no computador do usuário.

Não enviar quadros para APIs externas.

Não exigir assinatura, conta ou serviço remoto.

Eventual download inicial de pesos deverá ser explícito e documentado, sem transformar o processamento em serviço online.

Depois de instalar as dependências e disponibilizar o modelo, o processamento deverá funcionar offline.

### R7 — Licenciamento

Antes de escolher um modelo, verificar separadamente:

- Licença do código.
- Licença dos pesos.
- Licença das dependências.
- Restrições de uso comercial.
- Obrigações de atribuição.
- Restrições de redistribuição.
- Origem e integridade dos arquivos.

Não considerar um modelo livre apenas porque seu repositório é público.

Como o CLARO Cut será disponibilizado publicamente no GitHub, priorize componentes com permissões compatíveis com a estratégia do projeto.

Não incorporar automaticamente modelos com restrição não comercial ou licença incompatível.

### R8 — Recursos computacionais

O processamento de IA deverá ocorrer fora da thread de interface.

A aplicação deve continuar responsiva.

Não processar múltiplos vídeos simultaneamente nesta primeira versão.

Controlar:

- Consumo de RAM.
- Consumo de VRAM.
- Resolução de inferência.
- Concorrência.
- Quantidade de quadros.
- Arquivos temporários.
- Cancelamento.
- Tempo de processamento.

Não exigir GPU obrigatoriamente sem uma decisão documentada.

Se CPU não oferecer desempenho aceitável, o aplicativo deverá informar essa limitação de forma clara, sem travar.

### R9 — Integração audiovisual

A remoção de fundo afeta somente imagem.

Não modificar:

- Áudio.
- Volume.
- Mute.
- Velocidade.
- Duração.
- Posição temporal.
- Faixa.
- Pontos de entrada e saída.

A transparência deve funcionar em conjunto com escala, posição e composição em camadas.

### R10 — Exportação

A exportação MP4 deve incorporar o resultado da remoção de fundo na composição final.

Como MP4 H.264 convencional não preserva transparência como resultado final, o alfa deverá ser utilizado durante a composição, antes da codificação do vídeo.

Não substituir transparência por fundo preto opaco.

Não considerar o recurso concluído se funcionar apenas no monitor.

### R11 — Sem dependências excessivas

Não reconstruir o editor em Python.

Se a inferência exigir Python ou bibliotecas nativas, utilizar um processo auxiliar isolado, com contrato de comunicação definido.

Evitar executar modelos de IA diretamente no processo principal do Electron quando isso puder bloquear ou comprometer sua estabilidade.

Não instalar grandes pacotes sem justificativa.

### R12 — Escopo restrito

Não implementar nesta CARTA:

- Remoção genérica de qualquer objeto.
- Seleção manual complexa.
- Pintura de máscaras quadro a quadro.
- Rastreamento manual.
- Substituição generativa de cenários.
- Novos fundos gerados por IA.
- Processamento em nuvem.
- Modelos pagos.
- Exportação de vídeo com canal alfa independente.
- Renderização em lote.
- Processamento de clipes acima do limite.
- Treinamento de modelos próprios.

---

## T — TAREFA DETALHADA

### T1 — Auditoria do estado atual

Antes de implementar:

1. Inspecione o repositório e o Git.
2. Verifique alterações não commitadas.
3. Confirme o estado das CARTAS 005.1 a 005.4.
4. Execute testes existentes.
5. Inspecione o domínio de clipes.
6. Verifique a representação de efeitos.
7. Analise como a composição alfa funciona.
8. Inspecione o plano de exportação.
9. Analise a infraestrutura de cache e arquivos temporários.
10. Verifique a disponibilidade de GPU e CPU no ambiente de teste.

Apresente um plano curto.

Não faça commits ou pushes automaticamente.

### T2 — Pesquisa técnica e escolha do modelo

Avalie modelos adequados para remoção automática de fundo de pessoas em vídeo.

Inclua na análise, quando tecnicamente pertinente:

- MODNet.
- Robust Video Matting.
- MatAnyone / MatAnyone 2.
- Alternativas recentes com licença e pesos verificáveis.

SAM 2 poderá ser considerado para segmentação, mas não assuma que sua máscara produz matting de bordas finas equivalente ao de modelos especializados.

Compare:

- Qualidade das bordas.
- Estabilidade temporal.
- Preservação de cabelo.
- Consumo de memória.
- Velocidade em CPU.
- Disponibilidade de aceleração.
- Tamanho dos pesos.
- Complexidade de integração.
- Licença.
- Reprodutibilidade.

Realize uma prova técnica curta com pelo menos um modelo viável.

Se houver dois candidatos compatíveis e executáveis, compare-os usando as mesmas mídias.

Não escolha o modelo apenas por sua popularidade.

Não alegue desempenho que não tenha sido medido.

### T3 — Definir estratégia de inferência

Escolha uma arquitetura proporcional ao projeto.

Possibilidades a avaliar:

- ONNX Runtime.
- Processo auxiliar Python.
- Biblioteca nativa especializada.
- Outra solução local adequada.

Separar:

**Interface**
Solicita processamento e mostra estado.

**Processo principal**
Valida autorizações, organiza tarefas e controla recursos.

**Worker de IA**
Executa inferência e produz resultados.

**Domínio**
Representa o efeito e seus parâmetros sem depender do modelo específico.

**Compositor**
Utiliza as máscaras ou resultados processados.

Não adicionar um serviço HTTP local se uma comunicação direta entre processos resolver o problema com menor risco.

### T4 — Validar duração e elegibilidade

Criar uma função pura para determinar se um clipe pode receber remoção de fundo.

Ela deverá considerar:

- Tipo de mídia.
- Existência de vídeo.
- Trecho de origem.
- Duração na timeline.
- Velocidade.
- Quantidade de quadros.
- Faixa de origem.
- Estado do efeito.
- Disponibilidade de arquivos.
- Limites de processamento.

Se o trecho ultrapassar 60 segundos, bloquear a operação.

Mensagem sugerida:

"Para remover o fundo, selecione um trecho de até 60 segundos. Divida ou apare o clipe antes de continuar."

Não processar automaticamente somente os primeiros 60 segundos sem avisar.

### T5 — Definir identidade do processamento

Cada processamento deve estar associado a uma identidade estável que considere:

- Mídia de origem.
- Versão ou fingerprint da mídia.
- Intervalo utilizado.
- Configuração do processamento.
- Identificador e versão do modelo.
- Versão do algoritmo de pós-processamento.
- Resolução e mapeamento dos quadros.

Não depender somente do nome do arquivo.

A identidade deve permitir reutilizar resultados válidos e invalidar resultados desatualizados.

### T6 — Criar modelo de efeito

Representar no domínio um efeito conceitual de remoção de fundo.

Campos sugeridos:

- Tipo do efeito.
- Estado habilitado/desabilitado.
- Versão do modelo utilizado.
- Parâmetros de processamento.
- Referência ao resultado derivado.
- Estado de validade do resultado.

Evite persistir detalhes transitórios de processo como PID ou porcentagem concluída dentro do documento de edição.

Se necessário, evolua o schema do projeto usando migração versionada.

Projetos antigos devem continuar abrindo normalmente.

### T7 — Definir pipeline de processamento

Criar pipeline semelhante a:

1. Validar clipe.
2. Resolver mídia autorizada.
3. Preparar ambiente.
4. Decodificar apenas o intervalo necessário.
5. Normalizar quadros para inferência.
6. Executar modelo de IA.
7. Produzir mapa alfa.
8. Aplicar pós-processamento controlado.
9. Preservar sincronização dos quadros.
10. Validar o resultado.
11. Armazenar artefatos derivados.
12. Atualizar o estado do efeito.

Não utilizar o arquivo de vídeo original como local de saída.

### T8 — Produzir alfa de boa qualidade

O resultado deve permitir alfa entre 0 e 1, e não apenas valores binários.

O pipeline deverá preservar:

- Regiões opacas do corpo.
- Detalhes finos quando detectáveis.
- Bordas suaves.
- Continuidade temporal.
- Ausência de vazamentos evidentes do fundo.

Avalie pós-processamento apropriado, como refinamento de bordas e estabilização temporal, somente quando demonstrar melhora real.

Evite suavizar indiscriminadamente todas as bordas, o que pode destruir cabelos e mãos.

Se houver contaminação das cores do primeiro plano pelo cenário original, avalie correção de bordas, documentando custos e limitações.

### T9 — Processamento e mapeamento temporal

Defina uma política explícita de quadros.

O modelo deverá produzir resultados alinhados ao trecho de origem.

Não deixar o FPS da interface determinar arbitrariamente quantos quadros serão processados.

Preservar a correspondência entre:

- Tempo da mídia.
- Índice do quadro.
- Máscara alfa.
- Posição na timeline.
- Velocidade do clipe.

Para arquivos com taxa de quadros variável, documentar a estratégia utilizada.

Não permitir que cortes ou velocidade causem aplicação de máscara do quadro errado.

### T10 — Criar cache persistente controlado

O efeito não deverá exigir reproces­samento a cada abertura do projeto.

Armazenar resultados derivados em área apropriada da aplicação ou cache gerenciado.

Requisitos:

- Organização por identidade do processamento.
- Validação de integridade.
- Publicação atômica de resultado concluído.
- Limpeza de resultados temporários.
- Detecção de cache incompleto.
- Reutilização de resultados válidos.
- Invalidação após alteração relevante.
- Controle de espaço em disco.

Não incluir milhares de máscaras em base64 diretamente no JSON do projeto.

Não versionar automaticamente pesos, caches ou vídeos derivados no Git.

### T11 — Preservar resultados quando possível

Alterações que não mudam o conteúdo processado não deverão provocar novo processamento desnecessário.

Exemplos:

- Mover clipe na timeline.
- Mudar a faixa.
- Alterar volume.
- Mutar áudio.
- Ajustar posição visual.
- Ajustar escala visual.

Alterações que modificam o trecho utilizado podem exigir reprocessamento, reutilização parcial ou remapeamento seguro do cache.

Não aplicar máscaras desatualizadas silenciosamente.

### T12 — Serviço de processamento

Criar um gerenciador de tarefas para remoção de fundo.

Estados sugeridos:

- `idle`
- `validating`
- `preparing`
- `processing`
- `finalizing`
- `completed`
- `failed`
- `canceled`

Permitir inicialmente uma tarefa ativa por vez.

Implementar:

- Progresso real baseado em quadros processados, quando disponível.
- Cancelamento.
- Tratamento de falhas.
- Limpeza.
- Liberação de memória.
- Controle de concorrência.
- Identificação da tarefa ativa.

Não declarar 100% antes da validação dos resultados.

### T13 — Cancelamento e falhas

O usuário deve poder cancelar sem comprometer o projeto.

Ao cancelar:

- Interromper o worker.
- Liberar recursos.
- Remover resultados parciais não reutilizáveis.
- Preservar mídia original.
- Preservar o projeto.
- Não marcar efeito como concluído.
- Permitir nova tentativa.

Tratar falhas como:

- Falta de RAM.
- Falta de VRAM.
- Falta de espaço em disco.
- Modelo ausente.
- Pesos inválidos.
- Mídia corrompida.
- Codec incompatível.
- Worker encerrado inesperadamente.

### T14 — Criar interface de remoção

Adicionar uma ação contextual ao clipe de vídeo:

**Remover fundo (IA)**

A ação deverá estar disponível apenas para clipes elegíveis.

Ao acionar, apresentar uma interface simples com:

- Nome do recurso.
- Duração selecionada.
- Limite de 60 segundos.
- Informação de processamento local.
- Estado do modelo.
- Aviso de uso de recursos.
- Botão Processar.
- Botão Cancelar.

Não criar uma página de configurações complexa.

### T15 — Controle do efeito

Após processamento:

- Permitir ativar.
- Permitir desativar.
- Mostrar estado do efeito.
- Permitir reprocessar quando necessário.
- Informar quando o cache estiver ausente ou inválido.

Desativar o efeito deve mostrar o vídeo original imediatamente, sem excluir o processamento armazenado.

Ativar novamente deve reutilizar o resultado existente quando válido.

### T16 — Preview transparente

Integrar o resultado ao monitor de vídeo.

Com o efeito ativado:

- Preservar a pessoa.
- Tornar o fundo transparente.
- Exibir o vídeo da camada inferior nas áreas removidas.
- Respeitar escala e posição.
- Respeitar ordem e visibilidade das faixas.
- Preservar reprodução e áudio.

Não considerar concluída uma prévia que mostre apenas um frame estático.

A composição deverá funcionar durante a reprodução.

### T17 — Verificação sobre diferentes fundos

Testar pelo menos:

- Fundo preto.
- Fundo branco.
- Fundo colorido.
- Outro vídeo em movimento.

Esses cenários ajudam a detectar halos e falhas de transparência.

Evitar mostrar um recorte aparentemente bom apenas sobre fundo preto, pois isso pode esconder defeitos nas bordas.

### T18 — Integração com o exportador

Atualizar o plano de renderização e o exportador FFmpeg para utilizar o resultado do matting.

A composição deverá respeitar:

- Alfa.
- Ordem das camadas.
- Escala.
- Posição.
- FPS.
- Aparos.
- Velocidade.
- Áudio.
- Duração.
- Resolução do canvas.

A saída MP4 deve conter a composição final com o novo fundo.

Não substituir o alfa por preto antes da sobreposição.

Não executar novamente toda a inferência durante a exportação se já existir resultado válido e reutilizável.

### T19 — Validação da máscara para exportação

Antes de renderizar:

1. Verificar presença do resultado.
2. Verificar identidade do processamento.
3. Verificar versão do modelo.
4. Verificar duração.
5. Verificar quantidade de quadros.
6. Verificar sincronização.
7. Verificar integridade dos artefatos.

Se o efeito estiver habilitado e seu resultado estiver indisponível ou inválido, bloquear a exportação com orientação clara.

Não exportar silenciosamente o vídeo com fundo original enquanto o efeito estiver ativado.

### T20 — Testes unitários

Criar testes para:

- Trecho de 30 segundos permitido.
- Trecho de 60 segundos permitido.
- Trecho superior a 60 segundos rejeitado.
- Vídeo longo com clipe aparado elegível.
- Velocidade que ultrapassa o limite da timeline.
- Alteração de intervalo.
- Cache válido.
- Cache inválido.
- Identidade do processamento.
- Persistência.
- Habilitar/desabilitar.
- Histórico.
- Falhas.
- Cancelamento.

### T21 — Testes de qualidade visual

Criar um conjunto de testes com vídeos reais ou sintéticos adequados.

Avaliar:

- Pessoa parada.
- Pessoa movimentando a cabeça.
- Movimento de braços.
- Cabelo com detalhes finos.
- Fundo complexo.
- Fundo com cor semelhante à roupa.
- Mudança de iluminação.
- Entrada e saída parcial do enquadramento.

Quando houver máscaras de referência, calcular métricas objetivas como erro de alfa e consistência temporal.

Quando não houver referência, registrar avaliação visual fundamentada e evidências comparativas.

Não inventar métricas ou afirmar qualidade superior a ferramentas comerciais sem benchmark equivalente.

### T22 — Testes de estabilidade temporal

Verificar se a máscara apresenta oscilações durante uma sequência.

Analisar:

- Mudanças abruptas de contorno.
- Perda e recuperação de regiões do corpo.
- Flicker.
- Fantasmas.
- Instabilidade em movimentos rápidos.

Diferenciar alterações reais do movimento da pessoa de instabilidade produzida pelo modelo.

Se uma técnica de suavização piorar a resposta a movimentos, registrar o resultado e ajustar ou remover a técnica.

### T23 — Testes E2E

Executar um cenário no aplicativo real:

1. Abrir CLARO Cut.
2. Criar projeto.
3. Importar vídeo com pessoa.
4. Inserir na timeline.
5. Dividir ou aparar para um trecho curto.
6. Selecionar clipe.
7. Executar Remover fundo (IA).
8. Acompanhar progresso.
9. Concluir o processamento.
10. Posicionar outro vídeo abaixo.
11. Reproduzir.
12. Confirmar transparência.
13. Desativar efeito.
14. Confirmar retorno do fundo original.
15. Reativar.
16. Confirmar reutilização de cache.
17. Salvar.
18. Fechar e reabrir.
19. Confirmar efeito.
20. Exportar MP4.
21. Verificar o resultado.

Criar também um cenário de rejeição para clipe acima de 60 segundos e outro de cancelamento.

### T24 — Validar o arquivo exportado

Extrair quadros reais do MP4.

Verificar que:

- A pessoa permanece visível.
- O fundo novo aparece.
- Não existem regiões pretas indevidas.
- A posição visual está correta.
- O áudio permanece presente.
- A duração continua correta.
- A velocidade continua correta.

Comparar imagens do monitor com quadros exportados em tempos conhecidos.

Utilizar tolerâncias adequadas à codificação com perdas.

### T25 — Medir desempenho

Medir pelo menos:

- Tempo de carregamento do modelo.
- Tempo por quadro.
- Tempo total de processamento.
- Memória de pico.
- Uso de CPU.
- Uso de GPU, quando disponível.
- Espaço de cache.
- Tempo de acesso ao resultado durante a prévia.

Testar trechos curtos e um trecho próximo de 60 segundos.

Não definir uma promessa universal de velocidade sem conhecer o hardware.

Documentar o computador utilizado e as condições das medições.

Se o processamento for muito lento, propor ajustes proporcionais, como resolução de inferência configurada, sem degradar silenciosamente a qualidade.

### T26 — Segurança

Confirmar que:

- O renderer não executa comandos arbitrários.
- Arquivos de mídia são autorizados pela camada privilegiada.
- Workers são iniciados com argumentos validados.
- Nenhum comando shell é interpolado.
- Modelos são obtidos de origens verificáveis.
- Pesos possuem verificação de integridade.
- O app não transmite mídias para a internet.
- Temporários não expõem dados desnecessariamente.
- O processo de IA não desabilita CSP ou sandbox.

### T27 — Documentação

Atualize os documentos afetados:

- `README.md`
- `CLAUDE.md`
- `docs/02-escopo-mvp.md`
- `docs/03-requisitos.md`
- `docs/04-regras-de-negocio.md`
- `docs/05-fluxos-e-jornadas.md`
- `docs/06-arquitetura.md`
- `docs/07-modelo-de-dados.md`
- `docs/08-integracoes.md`
- `docs/09-seguranca-e-riscos.md`
- `docs/10-roadmap.md`
- `docs/11-criterios-de-aceite.md`
- `docs/12-backlog-inicial.md`
- `docs/13-decisoes-e-pendencias.md`
- `docs/14-contrato-audiovisual.md`
- `docs/15-exportacao-e-renderizacao.md`
- `docs/19-composicao-em-camadas-e-alinhamento.md`, se existir.

Criar:

`docs/20-remocao-automatica-background-ia.md`

Este documento deverá descrever:

- Objetivo.
- Limite de 60 segundos.
- Público e casos suportados.
- Modelo escolhido.
- Modelos avaliados.
- Licenças.
- Instalação dos pesos.
- Arquitetura.
- Inferência.
- Máscara alfa.
- Cache.
- Persistência.
- Preview.
- Exportação.
- Segurança.
- Desempenho.
- Testes.
- Limitações conhecidas.

Preserve os IDs existentes e continue sua numeração.

---

## A — ACEITE E AVALIAÇÃO

### CA-006-01 — Elegibilidade

O recurso aceita clipes de vídeo compatíveis com duração elegível de até 60 segundos, conforme os limites documentados.

### CA-006-02 — Limite

Clipes que ultrapassem o limite são rejeitados antes do processamento, com orientação clara.

### CA-006-03 — Vídeo longo aparado

Um clipe de 30 segundos extraído de um arquivo original de vários minutos pode ser processado sem inferência sobre o restante do arquivo.

### CA-006-04 — Processamento real

O sistema utiliza um modelo de IA real, não uma simulação visual ou remoção exclusivamente baseada em uma cor.

### CA-006-05 — Recorte

A pessoa é preservada e o cenário é removido nos casos de teste definidos.

### CA-006-06 — Alfa suave

O resultado utiliza transparência graduada nas bordas quando apropriado, sem ser limitado a uma máscara binária.

### CA-006-07 — Estabilidade temporal

O recorte permanece temporalmente consistente dentro dos critérios e limitações documentados nos vídeos de teste.

### CA-006-08 — Execução local

O processamento funciona offline depois que o modelo e suas dependências estão disponíveis localmente.

### CA-006-09 — Responsividade

A interface permanece operacional durante o processamento, sem bloquear a thread principal.

### CA-006-10 — Progresso

O usuário acompanha o estado real do processamento.

### CA-006-11 — Cancelamento

Cancelar interrompe a tarefa, preserva projeto e originais e não publica resultados incompletos como concluídos.

### CA-006-12 — Cache

Um resultado válido pode ser reutilizado sem repetir a inferência.

### CA-006-13 — Invalidação

Alterações relevantes no conteúdo ou nos parâmetros invalidam corretamente resultados incompatíveis.

### CA-006-14 — Ativação

O usuário pode habilitar e desabilitar o efeito sem alterar a mídia original.

### CA-006-15 — Composição

A pessoa recortada aparece sobre vídeos ou imagens de faixas inferiores, respeitando escala, posição e ordem visual.

### CA-006-16 — Reprodução

A composição permanece funcional durante a reprodução, não apenas em quadros estáticos.

### CA-006-17 — Áudio

O efeito não modifica indevidamente áudio, volume, mute ou velocidade.

### CA-006-18 — Persistência

O projeto pode ser salvo e reaberto mantendo a configuração do efeito e reconhecendo corretamente os artefatos derivados.

### CA-006-19 — Exportação

O MP4 final apresenta a pessoa recortada sobre o fundo escolhido, sem fundo preto opaco indevido.

### CA-006-20 — Fidelidade

Testes com quadros extraídos do MP4 comprovam que a composição utilizou o resultado do matting.

### CA-006-21 — Qualidade visual

Existe uma avaliação reproduzível da qualidade, com amostras de cabelo, movimento, bordas e fundos complexos, incluindo limitações observadas.

### CA-006-22 — Recursos

O processamento possui limites de concorrência, memória e arquivos temporários, com tratamento de falhas.

### CA-006-23 — Segurança

Nenhuma mídia é enviada à nuvem, arquivos originais são preservados e o novo mecanismo não enfraquece a segurança do Electron.

### CA-006-24 — Licenciamento

A escolha do modelo e das dependências está documentada, com evidências das permissões relevantes para o uso e a publicação planejados.

### CA-006-25 — Compatibilidade

Projetos antigos continuam abrindo e exportando sem alteração involuntária de seus conteúdos.

### CA-006-26 — Qualidade técnica

- Typecheck aprovado.
- Lint aprovado.
- Formatação aprovada.
- Build aprovado.
- Testes unitários aprovados.
- Testes de integração aprovados.
- E2E relevantes aprovados.
- Testes reais de inferência aprovados nos cenários documentados.
- Sem regressões conhecidas não registradas.

### CA-006-27 — Fluxo completo

O usuário consegue:

**Importar vídeo → cortar trecho menor que 60 segundos → selecionar clipe → remover fundo com IA → visualizar pessoa recortada → inserir cenário atrás → reproduzir → salvar → reabrir → exportar MP4.**

O resultado precisa funcionar no aplicativo real.

---

## ORQUESTRAÇÃO

### P0 — Viabilidade técnica

1. Auditar o repositório.
2. Confirmar composição alfa.
3. Avaliar modelos.
4. Verificar licenças.
5. Executar prova de conceito real.
6. Medir qualidade e recursos.
7. Escolher a arquitetura.

Não criar uma interface definitiva antes de confirmar que a inferência produz resultados úteis.

### P1 — Motor de IA

8. Criar contratos.
9. Implementar elegibilidade.
10. Implementar worker.
11. Implementar pipeline de matting.
12. Criar cache.
13. Progresso e cancelamento.
14. Testes.

### P2 — Integração com editor

15. Criar interface.
16. Ativar/desativar efeito.
17. Integrar ao domínio.
18. Integrar ao monitor.
19. Preservar histórico.
20. Implementar persistência.

### P3 — Exportação e qualidade

21. Integrar FFmpeg.
22. Testar composição alfa.
23. Comparar preview e exportação.
24. Medir qualidade temporal.
25. Medir desempenho.
26. Corrigir defeitos.

### P4 — Homologação

27. Testes E2E.
28. Revisão de segurança.
29. Revisão de licenças.
30. Documentação.
31. Relatório final.

Não ampliar a execução para outras funcionalidades de IA.

Se o modelo escolhido não apresentar qualidade aceitável, documente o resultado, avalie alternativas e não declare a funcionalidade concluída apenas porque a inferência executou.

---

## RELATÓRIO FINAL OBRIGATÓRIO

Ao concluir, informe:

1. Modelo de IA escolhido.
2. Modelos avaliados e motivos da escolha.
3. Licença do código e dos pesos.
4. Arquitetura de inferência.
5. Requisitos de CPU, GPU e memória observados.
6. Tempo real de processamento.
7. Como o limite de 60 segundos é aplicado.
8. Como a máscara alfa é gerada.
9. Como a estabilidade temporal é tratada.
10. Como funciona o cache.
11. Como o efeito é persistido.
12. Como funciona na prévia.
13. Como funciona na exportação.
14. Resultados dos testes de qualidade.
15. Evidências antes/depois.
16. Defeitos encontrados e corrigidos.
17. Limitações conhecidas.
18. Riscos de licenciamento e distribuição.
19. Estado dos critérios de aceite.
20. Estado do Git.
21. Recomendação fundamentada para uma eventual CARTA 006.1.

Não declare resultados de qualidade que não tenham sido medidos ou observados.

Não apresente um modelo experimental como recurso estável quando houver falhas relevantes de continuidade, transparência ou exportação.

**OBJETIVO FINAL: entregar remoção automática de fundo de pessoas em trechos de até 60 segundos, com processamento local, transparência real, estabilidade temporal verificável, preservação do áudio e fidelidade entre prévia e exportação.**