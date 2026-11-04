# PROMPT CARTA 005 — MOTOR DE EXPORTAÇÃO FULL HD E CONCLUSÃO FUNCIONAL DO MVP

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, um editor de vídeos desktop, local e não destrutivo, construído com Electron, React, TypeScript, FFmpeg e FFprobe.

O projeto está entrando na quinta etapa de desenvolvimento.

### Histórico

**CARTA 001 — Fundação**
- Estrutura técnica.
- Importação de mídia.
- Persistência de projetos.
- Leitura de metadados.
- Segurança do Electron.

**CARTA 002 — Edição**
- Monitor.
- Reprodução.
- Timeline.
- Divisão e aparo.
- Movimentação.
- Desfazer/refazer.

**CARTA 003 — Multifaixa**
- Arrastar e soltar mídia.
- Miniaturas reais.
- Duas faixas de vídeo e duas de áudio.
- Composição visual.
- Reprodução multifaixa básica.

**CARTA 004 — Consistência audiovisual**
- Velocidade de 0,5x a 2x.
- Áudio independente da visibilidade dos vídeos.
- Volume e mute por faixa.
- Mixagem com proteção contra clipping.
- Religação de mídias ausentes.
- Tratamento de erros de decodificação.
- Contrato audiovisual documentado.

### Estado atual relatado

O projeto utiliza o schema 2, com `Track.volume` representado como ganho linear de 0 a 2.

A prévia usa um elemento de vídeo mudo para a imagem e um grafo Web Audio para as fontes sonoras.

O controlador de reprodução aplica velocidade e mantém a sincronização das fontes por meio de correções de taxa e seek.

O contrato audiovisual foi registrado em:

`docs/14-contrato-audiovisual.md`

O relatório da CARTA 004 informa:

- 195 testes unitários e de integração aprovados.
- 9 testes E2E aprovados.
- Build, lint, typecheck e formatação aprovados.
- Reprodução com velocidade funcional.
- Mixagem com proteção de saída.
- Religação de mídias funcionais.

Essas informações precisam ser verificadas no código.

### Problema a resolver

O CLARO Cut já permite montar e reproduzir uma edição, mas o usuário ainda não consegue gerar o arquivo de vídeo final.

Sem exportação, o fluxo principal do MVP permanece incompleto.

### Objetivo da CARTA 005

Implementar um motor de exportação local que transforme a timeline do projeto em um arquivo MP4 Full HD, respeitando as regras documentadas de:

- Ordem de composição das faixas.
- Aparos.
- Divisão.
- Posição temporal.
- Lacunas.
- Velocidade.
- Áudio embutido.
- Áudio de vídeos encobertos.
- Volume.
- Mute.
- Mixagem.
- Duração total.

O motor deverá ser seguro, testável e capaz de informar progresso, cancelar operações e recuperar-se de falhas sem danificar arquivos existentes.

Esta etapa deverá concluir o **núcleo funcional do MVP**, mas não a distribuição final do aplicativo.

### Fontes de verdade

Antes de implementar, leia obrigatoriamente:

1. `CLAUDE.md`
2. `README.md`
3. `docs/00-visao-geral.md`
4. `docs/02-escopo-mvp.md`
5. `docs/03-requisitos.md`
6. `docs/04-regras-de-negocio.md`
7. `docs/05-fluxos-e-jornadas.md`
8. `docs/06-arquitetura.md`
9. `docs/07-modelo-de-dados.md`
10. `docs/08-integracoes.md`
11. `docs/09-seguranca-e-riscos.md`
12. `docs/10-roadmap.md`
13. `docs/11-criterios-de-aceite.md`
14. `docs/12-backlog-inicial.md`
15. `docs/13-decisoes-e-pendencias.md`
16. `docs/14-contrato-audiovisual.md`

Inspecione também o código atual do domínio, renderizador, protocolo de mídia, histórico, FFmpeg, FFprobe e testes.

O contrato audiovisual deve orientar a exportação, mas divergências entre documentação e comportamento implementado devem ser identificadas antes de decidir como corrigir.

Não trate este prompt como uma descrição absoluta do repositório.

---

## A — AÇÃO ESPERADA

Criar um módulo de exportação de vídeo que permita:

1. Abrir um projeto editado.
2. Selecionar a opção Exportar vídeo.
3. Escolher o destino por diálogo nativo.
4. Validar o projeto e os arquivos necessários.
5. Verificar disponibilidade dos codificadores.
6. Montar um plano de renderização.
7. Executar o FFmpeg localmente.
8. Acompanhar progresso.
9. Cancelar a operação.
10. Gerar um MP4 reproduzível.
11. Validar o resultado com FFprobe.
12. Preservar o projeto e os arquivos originais.

### Entrega principal

Um arquivo de vídeo MP4 com resolução de 1920 × 1080, imagem H.264 e áudio AAC, quando essa combinação for suportada pelo ambiente e pela compilação de FFmpeg disponível.

O arquivo deve refletir a composição temporal e audiovisual do projeto.

Caso o encoder necessário não esteja disponível, não substitua silenciosamente o formato. Informe o impedimento ou ofereça apenas uma alternativa explicitamente documentada e aprovada.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Preservar a aplicação

- Não reescrever o editor.
- Não modificar o formato dos projetos sem necessidade.
- Não alterar regras de negócio por conveniência do FFmpeg.
- Não modificar mídias originais.
- Não exigir internet para exportar.
- Não criar serviços remotos.
- Não desabilitar proteções do Electron.
- Não executar comandos arbitrários fornecidos pelo renderer.

### R2 — Uma única semântica de timeline

A exportação deve interpretar o mesmo projeto usado na prévia.

As funções puras existentes do domínio deverão ser reutilizadas sempre que possível.

O exportador poderá ter uma representação própria de execução, mas não deverá criar regras conflitantes de duração, velocidade, aparo, prioridade visual e áudio.

Crie uma camada intermediária conceitual, como um **plano de renderização**.

Esse plano deverá conter os segmentos e fontes necessários para produzir o vídeo final.

Não monte regras importantes diretamente em componentes React ou em concatenações improvisadas de strings FFmpeg.

### R3 — Snapshot imutável

Quando a exportação começar, crie um snapshot validado do estado do projeto.

As mudanças que o usuário fizer posteriormente não podem alterar silenciosamente a renderização em andamento.

Defina e documente o comportamento se uma mídia original for removida ou modificada durante a exportação.

A simples existência de um snapshot do JSON não garante a imutabilidade dos arquivos externos.

### R4 — Resolução e proporção

O preset inicial do MVP será Full HD:

**1920 × 1080 pixels.**

Preservar a proporção original dos vídeos.

Para materiais de outras proporções, usar escala e preenchimento de fundo, sem distorcer a imagem.

Não aplicar recorte automático sem solicitação explícita.

Vídeos com resolução inferior poderão ser ampliados, mas isso não recupera detalhes inexistentes.

### R5 — Taxa de quadros

Utilizar a taxa de quadros configurada no projeto.

Se o projeto tiver 30 fps, exportar a 30 fps.

Caso haja diferença entre as taxas de quadros das mídias de origem, realizar a conversão necessária para uma linha de tempo de saída consistente.

Não presumir que todos os arquivos tenham fps constante.

Definir uma política determinística para a conversão entre microssegundos e a grade de quadros de saída.

O áudio deverá seguir a duração da sequência, não uma contagem independente que provoque deriva temporal.

### R6 — Áudio e vídeo independentes

A imagem deve respeitar a ordem das faixas de vídeo.

O áudio deve seguir todas as fontes ativas de acordo com o contrato audiovisual.

Um vídeo encoberto continua podendo contribuir com áudio.

Não descartar o som de um vídeo apenas porque ele não está visível.

Não duplicar áudio quando a mídia também estiver presente no mecanismo visual.

### R7 — Mixagem

Respeitar:

- Áudio original dos vídeos.
- Arquivos de áudio independentes.
- Volume por faixa.
- Mute por faixa.
- Intervalos ativos.
- Velocidade.
- Proteção contra clipping.

A implementação com FFmpeg deve buscar equivalência funcional com o comportamento documentado da prévia.

Não assumir que filtros FFmpeg possuem comportamento idêntico ao compressor do Chromium.

Qualquer diferença deve ser medida, documentada e mantida dentro de limites definidos.

### R8 — Segurança de processos

O FFmpeg deverá ser executado com APIs seguras de criação de processos, sem shell.

Requisitos:

- Argumentos estruturados.
- Validação de entradas.
- Caminhos absolutos resolvidos por camada privilegiada.
- Nenhuma interpolação de argumentos do usuário em comandos shell.
- Limites para saída de logs.
- Tratamento de falhas.
- Controle do processo ativo.
- Cancelamento real.
- Limpeza dos recursos temporários.

Se o filtergraph for persistido temporariamente em arquivo, validar como nomes e caminhos serão referenciados.

Evitar registrar caminhos privados em logs e mensagens de diagnóstico destinadas à telemetria.

### R9 — Integridade da saída

Nunca sobrescrever diretamente um arquivo final existente enquanto o FFmpeg ainda estiver renderizando.

Utilizar arquivo temporário em localização apropriada.

Somente publicar o resultado final após:

- Conclusão bem-sucedida do FFmpeg.
- Verificação do arquivo gerado.
- Validação de duração e streams.
- Confirmação de integridade básica.

A política para substituir um arquivo existente deve ser explícita e segura.

Se a substituição falhar, não perder nem corromper o arquivo anterior.

### R10 — Limites do escopo

Não implementar nesta CARTA:

- Exportação 4K.
- Exportação em lote.
- Fila distribuída.
- Renderização em nuvem.
- Upload automático.
- Publicação no YouTube.
- Presets para redes sociais.
- Renderização acelerada obrigatoriamente por GPU.
- Novos efeitos visuais.
- Transições.
- Keyframes.
- Novo sistema de edição.
- Instalador de produção.

A exportação correta do MVP tem prioridade.

---

## T — TAREFA DETALHADA

### T1 — Auditar o contrato audiovisual

Leia o contrato e compare-o ao código.

Verifique:

- Representação de tempo.
- Ordem das faixas.
- Resolução do projeto.
- Taxa de quadros.
- Regras de aparo.
- Velocidade.
- Áudio de vídeos encobertos.
- Volume e mute.
- Mixagem.
- Lacunas.
- Duração total.
- Tratamento de mídias ausentes.

Liste divergências reais.

Execute os testes existentes antes de começar.

Apresente um plano técnico curto e identifique os riscos de implementação.

### T2 — Auditar o ambiente FFmpeg

Inspecione como FFmpeg e FFprobe são localizados e executados no projeto.

Identifique:

- Versão disponível.
- Compilação e opções habilitadas.
- Encoders disponíveis.
- Decoders necessários.
- Filtros necessários.
- Suporte a MP4.
- Suporte a H.264.
- Suporte a AAC.

Verifique a disponibilidade real dos recursos, sem presumir que um FFmpeg funcional para miniaturas também suporta exportação H.264/AAC.

Documente os requisitos mínimos para desenvolvimento e execução.

Não baixe executáveis automaticamente de fontes desconhecidas.

Registre as implicações de licenciamento dos componentes utilizados.

### T3 — Criar o modelo de plano de renderização

Defina uma representação intermediária tipada, independente da interface.

Ela deverá expressar:

- Configuração de saída.
- Duração total.
- Base temporal e fps.
- Arquivos de mídia necessários.
- Segmentos de vídeo.
- Intervalos visíveis.
- Prioridade de composição.
- Segmentos de áudio.
- Volume e mute.
- Velocidades.
- Lacunas.
- Parâmetros de áudio e vídeo.
- Informações necessárias à validação.

O plano deverá ser construído a partir do snapshot do projeto.

Não deverá depender de elementos HTML ou do DOM.

Se o plano for inválido, a exportação deve falhar antes de iniciar o FFmpeg.

### T4 — Validar projeto e mídias

Antes de exportar:

1. Validar o schema.
2. Validar as faixas.
3. Validar duração.
4. Validar referências de mídia.
5. Confirmar arquivos existentes.
6. Confirmar permissões de leitura.
7. Validar intervalos de origem.
8. Confirmar streams necessários.
9. Verificar compatibilidade com os decodificadores disponíveis.
10. Confirmar espaço e permissões no destino na medida possível.

Se uma mídia necessária estiver ausente, bloquear a exportação e informar qual item precisa ser religado.

Não substituir automaticamente vídeos ausentes por preto, pois isso ocultaria um erro de projeto.

Diferencie mídias necessárias de arquivos importados que não estão sendo utilizados na timeline.

Um arquivo não utilizado e ausente não deve, por si só, impedir a exportação.

### T5 — Planejar a composição visual

Converter os clipes de vídeo em uma representação temporal compatível com FFmpeg.

Respeitar:

- Entrada.
- Saída.
- Posição na timeline.
- Velocidade.
- Ordem das faixas.
- Sobreposição.
- Lacunas.
- Duração final.

A camada superior deve determinar o vídeo exibido quando houver sobreposição de clipes, conforme o contrato existente.

Em intervalos sem vídeo, apresentar preto.

Não estender automaticamente o último quadro de um clipe para preencher lacunas.

O vídeo exportado deverá começar no tempo zero e terminar na duração definida do projeto.

### T6 — Implementar escala Full HD

Aplicar conversão para 1920 × 1080.

Preservar a proporção da mídia.

Preencher as regiões livres com preto quando necessário.

Tratar:

- Vídeos horizontais.
- Vídeos verticais.
- Resoluções inferiores.
- Resoluções superiores.
- Resoluções diferentes no mesmo projeto.
- Pixel aspect ratio, quando relevante.

Evitar deformações e cortes involuntários.

Documentar a política de escala e preenchimento.

### T7 — Implementar velocidade do vídeo

Respeitar os valores suportados pelo domínio, entre 0,5x e 2x.

Converter cada intervalo de origem para o intervalo correspondente na timeline.

Verificar:

- Duração resultante.
- Início.
- Fim.
- Quantização de quadros.
- Clipes consecutivos.
- Clipes divididos.
- Clipes aparados.
- Velocidades diferentes na mesma sequência.

A velocidade não poderá deslocar automaticamente os clipes seguintes.

Não perder o alinhamento entre imagem e áudio.

### T8 — Planejar as fontes de áudio

Criar uma representação separada da composição visual.

Para cada fonte ativa, definir:

- Arquivo.
- Stream utilizado.
- Intervalo de origem.
- Posição na timeline.
- Velocidade.
- Ganho.
- Estado de mute.
- Duração efetiva.

Não depender da camada visual atualmente exibida para descobrir os áudios.

Todos os sons ativos devem ser considerados conforme o contrato.

O áudio de um vídeo encoberto deverá permanecer no resultado.

### T9 — Implementar velocidade do áudio

Aplicar a transformação de tempo adequada a cada fonte.

Preservar o pitch quando tecnicamente suportado pelo mecanismo escolhido, conforme a política adotada na CARTA 004.

Garantir que:

- O áudio comece no ponto correto.
- Termine no ponto correto.
- Não continue além do clipe.
- Não seja reproduzido duas vezes.
- Não provoque deslocamento progressivo em relação à imagem.

Testar especialmente 0,5x, 1x e 2x.

### T10 — Implementar mixagem e proteção de pico

Reproduzir funcionalmente as regras do contrato audiovisual.

Respeitar volume e mute por faixa.

Somar as fontes necessárias com política explícita de ganho.

Investigar os filtros FFmpeg apropriados para:

- Mistura.
- Atraso temporal.
- Conversão de taxa de amostragem.
- Tratamento de canais.
- Compressão ou limitação de pico.

Não presumir que os padrões de normalização do filtro de mistura são equivalentes ao comportamento da prévia.

Definir explicitamente parâmetros relevantes.

A proteção de pico deverá evitar clipping digital nos cenários validados.

Comparar resultados contra sinais de referência e registrar diferenças entre prévia e exportação.

Não afirmar equivalência exata entre processadores de áudio diferentes sem medições.

### T11 — Escolher codecs e parâmetros de exportação

Criar um preset inicial de exportação com:

- Contêiner MP4.
- Resolução 1920 × 1080.
- Vídeo H.264, quando disponível.
- Áudio AAC, quando disponível.
- Taxa de quadros do projeto.
- Formato de pixel adequado à compatibilidade pretendida.

Escolher parâmetros iniciais de qualidade com justificativa técnica.

Não inserir valores aleatórios de bitrate ou qualidade.

Priorizar reprodução em players comuns e qualidade adequada para o MVP.

Verificar as opções suportadas pela instalação real de FFmpeg.

Se a combinação obrigatória estiver indisponível, apresentar um erro claro ou uma alternativa expressamente autorizada, sem alegar sucesso em outro formato.

### T12 — Criar serviço de exportação

Implementar o serviço no processo principal do Electron.

O renderer não deverá construir comandos FFmpeg.

A comunicação IPC deve possuir contratos tipados e validação de payload.

Criar operações conceituais para:

- Iniciar exportação.
- Consultar estado.
- Receber progresso.
- Cancelar exportação.
- Receber conclusão.
- Receber erro.

Não assumir endpoints HTTP.

A implementação pode utilizar canais IPC de acordo com as convenções existentes.

Evitar múltiplas exportações simultâneas nesta primeira versão, salvo necessidade comprovada.

### T13 — Implementar progresso

Utilizar a saída estruturada de progresso do FFmpeg.

Calcular o percentual a partir do tempo efetivamente processado e da duração esperada.

Exibir:

- Estado.
- Percentual.
- Tempo renderizado.
- Eventual etapa de finalização.
- Mensagem de erro quando necessário.

Estados sugeridos:

- `idle`
- `validating`
- `preparing`
- `rendering`
- `finalizing`
- `completed`
- `failed`
- `canceled`

Definir transições permitidas.

Não apresentar 100% como conclusão bem-sucedida antes de verificar o arquivo.

O progresso não deverá retroceder arbitrariamente nem ultrapassar 100%.

Se alguma etapa tiver progresso indeterminado, exibir esse estado em vez de inventar uma porcentagem.

### T14 — Criar interface de exportação

Adicionar botão **Exportar vídeo** à interface principal.

Ao acioná-lo, abrir uma interface simples com:

- Formato.
- Resolução.
- FPS.
- Duração estimada do vídeo.
- Escolha de destino.
- Ação de iniciar.
- Ação de cancelar.

Não adicionar dezenas de opções avançadas nesta etapa.

Durante a exportação, mostrar progresso e estado.

Ao concluir, permitir localizar o arquivo gerado.

A opção de abrir a pasta deve utilizar APIs seguras do Electron.

Se ocorrer erro, mostrar uma mensagem compreensível sem expor dados internos desnecessários.

### T15 — Implementar cancelamento

O usuário deverá poder cancelar a exportação durante a preparação e a renderização.

O cancelamento deve:

1. Alterar o estado da operação.
2. Interromper o processo FFmpeg quando ativo.
3. Impedir publicação da saída incompleta.
4. Remover recursos temporários próprios.
5. Preservar arquivos anteriores.
6. Liberar recursos e controles.
7. Permitir iniciar nova exportação.

Tratar também o caso de o processo não encerrar voluntariamente.

Não encerrar processos que não pertençam à operação atual.

### T16 — Escrita temporária e publicação segura

Renderizar inicialmente para um arquivo temporário adequado ao contêiner escolhido.

O arquivo temporário deve ficar preferencialmente no mesmo volume do destino, para permitir publicação segura.

Antes de mover o resultado para o caminho final:

- Confirmar conclusão do FFmpeg.
- Confirmar existência do arquivo temporário.
- Verificar metadados com FFprobe.
- Validar streams e duração.
- Confirmar que a operação não foi cancelada.

Para arquivo final já existente, aplicar política explícita de confirmação e substituição segura.

Não excluir o arquivo anterior antes de garantir a possibilidade de preservá-lo ou restaurá-lo.

Tratar falhas de renomeação, bloqueios de arquivos e permissões no Windows.

Não interpretar simples existência do MP4 como prova de sucesso.

### T17 — Validar o vídeo produzido

Após exportar, utilizar FFprobe para confirmar:

- Contêiner.
- Codec de vídeo.
- Largura.
- Altura.
- FPS.
- Duração.
- Codec de áudio, quando aplicável.
- Existência dos streams esperados.

Verificar também a capacidade de decodificar amostras do resultado.

Não depender somente do código de saída zero do FFmpeg.

A duração deve respeitar a tolerância definida para a grade de quadros e os limites de codificação de áudio.

Não exigir igualdade irreal de timestamps quando houver arredondamento ou atraso de encoder inevitável.

### T18 — Testar a composição visual

Criar mídias sintéticas determinísticas para testar o renderizador.

Cenário obrigatório:

- Vídeo A vermelho na faixa inferior.
- Vídeo B azul na faixa superior em determinado intervalo.
- Lacuna na faixa superior.
- Lacuna nas duas faixas.
- Clipes com aparos.

Exportar e extrair quadros em instantes definidos.

Verificar:

- Vermelho quando A estiver visível.
- Azul quando B estiver acima de A.
- Retorno ao vermelho quando B terminar.
- Preto quando não houver vídeo.
- Duração correta.

Usar tolerância de cor apropriada à compressão com perdas.

Não exigir igualdade byte a byte entre frames codificados e originais.

### T19 — Testar velocidade e duração

Criar um cenário com:

- Clipe a 0,5x.
- Clipe a 1x.
- Clipe a 2x.
- Corte.
- Aparo.
- Espaço vazio.

Verificar a duração final da sequência.

Comparar os timestamps e quadros exportados ao mapeamento esperado pelo domínio.

Testar mídias com diferentes taxas de quadros.

Registrar a tolerância temporal adotada.

### T20 — Testar áudio exportado

Criar mídias sintéticas com frequências conhecidas.

Exemplo:

- Vídeo A com tom de 330 Hz.
- Vídeo B com tom de 440 Hz.
- Faixa de áudio independente com tom de 550 Hz.

Testar:

- Fontes simultâneas.
- Vídeo encoberto com áudio ativo.
- Mute.
- Volume de 50%.
- Velocidade 2x.
- Preservação aproximada de pitch.
- Lacunas.
- Entrada e saída de fontes.

Analisar o arquivo exportado, não apenas os estados do domínio.

Medir presença das frequências, nível relativo, clipping e alinhamento temporal.

Considerar tolerâncias decorrentes de AAC e processamento dinâmico.

Não inventar resultados.

### T21 — Comparar prévia e exportação

Criar testes que comparem a interpretação audiovisual do mesmo projeto.

Para vídeo:

- Seleção da camada visível.
- Conteúdo em instantes conhecidos.
- Duração.
- Lacunas.
- Velocidade.

Para áudio:

- Fontes ativas.
- Mute.
- Ganhos relativos.
- Duração.
- Comportamento de pico.

Distinguir:

1. **Equivalência semântica:** as mesmas fontes e regras são utilizadas.
2. **Equivalência temporal:** os eventos acontecem nos tempos esperados.
3. **Equivalência perceptual:** imagem e áudio possuem comportamento suficientemente semelhante.

Não exigir identidade de pixels ou amostras entre motores diferentes como condição geral.

Registrar diferenças conhecidas.

### T22 — Testar erros de exportação

Validar, pelo menos:

- Arquivo de origem ausente.
- Arquivo sem permissão de leitura.
- Codec de origem não suportado.
- Encoder de saída indisponível.
- Destino sem permissão.
- Falta de espaço simulada quando viável.
- Processo FFmpeg encerrado inesperadamente.
- Projeto sem clipes.
- Cancelamento durante renderização.
- Cancelamento próximo da conclusão.
- Falha na publicação final.
- Tentativa de iniciar duas exportações simultâneas.

A aplicação não pode travar ou corromper o projeto nesses cenários.

### T23 — Testes de integração e E2E

Criar testes automatizados que executem um fluxo real no Electron.

Cenário principal:

1. Criar projeto.
2. Importar vídeos e áudios.
3. Inserir em diferentes faixas.
4. Aplicar aparos.
5. Alterar velocidade.
6. Configurar volume e mute.
7. Salvar.
8. Solicitar exportação.
9. Acompanhar progresso.
10. Esperar a conclusão.
11. Verificar arquivo MP4.
12. Validar metadados e amostras.
13. Reabrir projeto e verificar que permaneceu editável.

Criar um cenário separado para cancelamento.

Quando os diálogos nativos forem simulados em E2E, deixar isso explícito.

Os testes do renderizador devem executar FFmpeg real com arquivos sintéticos, sem mocks que escondam os efeitos de composição.

### T24 — Revisão de licença e dependências

A pendência P-005 continua relevante.

Inspecione o FFmpeg utilizado no ambiente real.

Documente:

- Versão.
- Origem do executável.
- Opções de compilação verificáveis.
- Encoder escolhido.
- Licenças aplicáveis.
- Restrições de redistribuição conhecidas.
- Dependências externas.
- Requisitos para uma futura distribuição pública.

Não conclua que uma compilação é redistribuível apenas porque funciona localmente.

Não presuma que adicionar uma licença MIT ao repositório resolve automaticamente as obrigações de todas as dependências.

Se não houver informação suficiente para validar a distribuição, registre uma pendência bloqueante para a CARTA 006.

Não publique automaticamente executáveis no repositório.

### T25 — Documentação

Atualizar os documentos existentes que forem afetados:

- `README.md`
- `CLAUDE.md`, quando necessário.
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

Criar também:

`docs/15-exportacao-e-renderizacao.md`

Esse documento deverá registrar:

- Arquitetura do motor.
- Plano de renderização.
- Fluxo de exportação.
- Preset Full HD.
- Regras de composição.
- Mapeamento de velocidade.
- Pipeline de áudio.
- Progresso.
- Cancelamento.
- Integridade de arquivos.
- Compatibilidade de codecs.
- Estratégia de testes.
- Limitações conhecidas.
- Requisitos para distribuição.

Preserve IDs existentes e continue a numeração real de decisões, riscos e pendências.

---

## A — ACEITE E AVALIAÇÃO

A CARTA 005 estará concluída somente quando houver evidência objetiva para os critérios seguintes.

### CA-005-01 — Exportação disponível

O usuário consegue iniciar a exportação pela interface do CLARO Cut, sem executar comandos manualmente.

### CA-005-02 — Formato

O arquivo gerado é um MP4 válido, com vídeo H.264 e áudio AAC quando suportados pelo ambiente definido, conforme o preset aprovado.

### CA-005-03 — Full HD

O vídeo exportado possui resolução de 1920 × 1080.

### CA-005-04 — Proporção

Vídeos com diferentes proporções são exportados sem deformação ou recorte automático não solicitado.

### CA-005-05 — Taxa de quadros

O arquivo respeita a taxa de quadros configurada no projeto, dentro da política temporal documentada.

### CA-005-06 — Composição visual

Vídeos sobrepostos seguem a prioridade das faixas estabelecida no contrato audiovisual.

### CA-005-07 — Lacunas

Instantes sem vídeo são exportados com fundo preto.

### CA-005-08 — Cortes e aparos

Os trechos exportados respeitam os pontos de entrada e saída definidos na timeline.

### CA-005-09 — Velocidade

Clipes configurados em 0,5x, 1x e 2x possuem duração e conteúdo temporal coerentes com o domínio.

### CA-005-10 — Áudio de vídeo encoberto

O áudio de um vídeo continua no arquivo exportado mesmo quando sua imagem está encoberta por outra faixa, conforme as regras de volume e mute.

### CA-005-11 — Mixagem

Duas ou mais fontes podem ser combinadas, preservando ganhos e estados de mute dentro das tolerâncias documentadas.

### CA-005-12 — Proteção de pico

Os cenários de áudio testados não apresentam clipping digital na saída decodificada além dos limites definidos, e o comportamento do processamento é documentado.

### CA-005-13 — Sincronização

Áudio e vídeo permanecem sincronizados dentro de tolerâncias objetivas, inclusive em clipes acelerados e após cortes.

### CA-005-14 — Progresso

A interface apresenta progresso baseado em informações reais do processo de exportação.

### CA-005-15 — Cancelamento

Cancelar interrompe a operação e não produz arquivo final apresentado como válido.

### CA-005-16 — Integridade

Falhas durante renderização ou publicação não corrompem arquivos existentes nem modificam as mídias originais.

### CA-005-17 — Mídia ausente

A exportação é bloqueada quando uma mídia efetivamente necessária está ausente, com indicação de como resolver a pendência.

### CA-005-18 — Arquivo validado

A aplicação utiliza FFprobe para verificar metadados do resultado antes de declarar conclusão.

### CA-005-19 — Teste de fidelidade visual

Um cenário com mídias sintéticas demonstra corretamente camadas superiores, inferiores e lacunas em instantes definidos.

### CA-005-20 — Teste de fidelidade sonora

Um cenário com tons conhecidos comprova a presença das fontes esperadas, comportamento de mute, volumes relativos e tratamento de velocidade.

### CA-005-21 — Projeto preservado

Após exportar, o projeto continua editável, pode ser salvo e reaberto e não sofre alterações inesperadas.

### CA-005-22 — Segurança

O renderer não consegue fornecer comandos shell arbitrários, nem acessar ou sobrescrever arquivos fora das operações explicitamente autorizadas.

### CA-005-23 — Qualidade técnica

- Typecheck aprovado.
- Lint aprovado.
- Formatação aprovada.
- Build aprovado.
- Testes unitários aprovados.
- Testes de integração aprovados.
- Testes E2E relevantes aprovados.
- Ausência de regressões conhecidas não documentadas.

### CA-005-24 — Documentação

O contrato audiovisual e o documento de exportação refletem o comportamento implementado.

### CA-005-25 — Fluxo completo do MVP

O usuário consegue executar:

**Importar mídia → editar na timeline → cortar → aparar → mover entre faixas → alterar velocidade → ajustar áudio → visualizar → exportar Full HD → reproduzir o MP4 final.**

O fluxo deve funcionar no aplicativo real.

---

## ORQUESTRAÇÃO DA IMPLEMENTAÇÃO

Organize a execução em quatro etapas.

### P0 — Fundação do renderizador

1. Auditoria.
2. Verificação do ambiente FFmpeg.
3. Plano de renderização.
4. Validação das mídias.
5. Serviço IPC seguro.
6. Exportação de um vídeo simples com duração e metadados corretos.

Concluir e testar essa etapa antes de expandir o renderizador.

### P1 — Fidelidade da timeline

7. Cortes e aparos.
8. Lacunas.
9. Sobreposição de vídeos.
10. Velocidade.
11. Fontes de áudio.
12. Volume, mute e mixagem.
13. Testes audiovisuais determinísticos.

Não iniciar a interface final antes de estabelecer um pipeline funcional.

### P2 — Experiência e robustez

14. Interface de exportação.
15. Progresso.
16. Cancelamento.
17. Escrita temporária.
18. Publicação segura.
19. Verificação com FFprobe.
20. Tratamento de erros.

### P3 — Validação do MVP

21. Testes integrados no aplicativo real.
22. Comparação com o contrato.
23. Revisão de licenças.
24. Documentação.
25. Relatório de conclusão.

Não considere o MVP funcionalmente concluído enquanto a exportação não reproduzir os recursos obrigatórios de edição já implementados.

Se encontrar um bloqueio arquitetural importante, registre-o explicitamente, implemente o que puder ser validado corretamente e não apresente a etapa inteira como concluída.

---

## RELATÓRIO FINAL OBRIGATÓRIO

Ao finalizar, informe:

1. O que foi implementado.
2. Arquivos criados e modificados.
3. Arquitetura do renderizador.
4. Como o plano de renderização é construído.
5. Como cortes, camadas, lacunas e velocidades são processados.
6. Como o áudio é renderizado e mixado.
7. Como a interface acompanha progresso.
8. Como funciona o cancelamento.
9. Como a saída é protegida contra falhas.
10. Testes executados e resultados reais.
11. Comparações entre prévia e exportação.
12. Limitações e pendências.
13. Riscos remanescentes.
14. Situação da licença do FFmpeg.
15. Estado dos critérios do MVP.
16. Recomendação fundamentada para a CARTA 006.

Diferencie claramente:

- Funcionalidade implementada.
- Funcionalidade testada.
- Funcionalidade parcialmente implementada.
- Funcionalidade pendente.
- Funcionalidade fora do MVP.

**OBJETIVO FINAL: concluir o fluxo funcional principal do CLARO Cut, permitindo transformar uma edição multifaixa em um arquivo MP4 Full HD confiável, com regras audiovisuais consistentes, segurança e tratamento adequado de falhas.**