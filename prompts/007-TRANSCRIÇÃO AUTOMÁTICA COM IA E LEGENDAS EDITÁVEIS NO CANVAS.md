# PROMPT CARTA 007 — TRANSCRIÇÃO AUTOMÁTICA COM IA E LEGENDAS EDITÁVEIS NO CANVAS

## C — CONTEXTO

Você está desenvolvendo o **CLARO Cut**, editor desktop de vídeo, local e não destrutivo, construído com Electron, React, TypeScript, FFmpeg e FFprobe.

O projeto evoluiu pelas CARTAS anteriores, incluindo ferramentas de edição, composição em camadas, transformação visual, exportação Full HD e remoção automática de fundo com IA.

A CARTA 006 foi executada conforme informado pelo usuário. Entretanto, o relatório técnico final e o código dessa execução não foram fornecidos nesta conversa.

Antes de implementar a CARTA 007, inspecione o estado real do repositório e confirme as estruturas disponíveis.

### Problema

O usuário precisa gerar legendas automaticamente a partir da fala dos vídeos, sem recorrer a serviços externos.

Também precisa:

- Consultar a transcrição completa.
- Exportar a transcrição em JSON.
- Corrigir palavras e frases.
- Gerar legendas sincronizadas.
- Editar as legendas diretamente no canvas.
- Personalizar sua apresentação.
- Ajustar os tempos na timeline.
- Visualizar e exportar o resultado.

### Objetivo

Implementar um sistema de reconhecimento automático de fala, sincronização temporal e edição visual de legendas, integrado ao CLARO Cut.

A experiência deve seguir o princípio dos editores modernos, nos quais a geração automática é apenas o início do processo: o usuário mantém controle sobre o conteúdo, o tempo e a aparência das legendas.

### Princípios

1. Processamento local, sem enviar áudio para a nuvem.
2. Reconhecimento real de fala com IA.
3. Português brasileiro como idioma prioritário.
4. Suporte a outros idiomas quando disponibilizado pelo modelo selecionado.
5. Transcrição e legendas como entidades distintas.
6. Edição não destrutiva.
7. Persistência das correções.
8. Sincronização com a timeline.
9. Fidelidade entre prévia e exportação.
10. Exportação JSON com formato documentado.

### Fontes de verdade

Leia obrigatoriamente:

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
- `docs/16-usabilidade-e-produtividade.md`, se existir.
- `docs/17-transformacoes-e-edicao-essencial.md`, se existir.
- `docs/18-faixas-composicao-e-workspace.md`, se existir.
- `docs/19-composicao-em-camadas-e-alinhamento.md`, se existir.
- `docs/20-remocao-automatica-background-ia.md`, se existir.

Inspecione também a timeline, o domínio de clipes, as faixas, o grafo de áudio, o controlador de reprodução, o canvas, as transformações visuais, o exportador e os mecanismos de processamento em segundo plano.

Não reescreva recursos existentes apenas para acomodar a nova funcionalidade.

---

## A — AÇÃO ESPERADA

Implementar cinco capacidades integradas.

### A1 — Transcrição automática

O usuário seleciona um clipe com fala e solicita a transcrição.

O sistema utiliza reconhecimento de fala local para gerar texto com informações temporais.

### A2 — Painel de transcrição

O usuário pode visualizar, revisar, corrigir e exportar a transcrição.

### A3 — Geração automática de legendas

O sistema transforma segmentos de transcrição em legendas visuais com início, fim e texto editável.

### A4 — Editor visual de legendas

O usuário pode selecionar uma legenda diretamente no canvas e modificar texto, tamanho, posição, fonte, cor, alinhamento e contorno.

### A5 — Integração com a timeline e a exportação

As legendas devem respeitar os tempos da sequência, permanecer sincronizadas e aparecer no vídeo exportado conforme a edição.

A implementação deverá ser funcional no aplicativo real, não somente uma demonstração isolada de IA.

---

## R — REGRAS E RESTRIÇÕES

### R1 — Reconhecimento de fala real

Utilize um modelo de ASR (Automatic Speech Recognition) real.

Avalie preferencialmente:

- whisper.cpp.
- faster-whisper.
- Outras alternativas locais com licenças compatíveis.

Critérios de escolha:

- Qualidade em português brasileiro.
- Pontuação.
- Capacidade multilíngue.
- Timestamps.
- Uso em CPU.
- Memória.
- Facilidade de integração.
- Licença dos pesos.
- Licença do código.
- Tamanho do modelo.
- Complexidade de instalação.

Não declare um modelo adequado apenas por sua popularidade.

Execute uma prova técnica com áudio conhecido antes de consolidar a escolha.

### R2 — Execução local

A transcrição deve ocorrer no computador do usuário.

Não enviar mídia para APIs externas.

Não exigir login, assinatura ou chave de API.

Modelos e dependências poderão exigir obtenção inicial, com origem e integridade verificadas.

Depois de disponibilizados localmente, o processamento deve funcionar offline.

### R3 — Limites de processamento

Não reutilize automaticamente o limite de 60 segundos da remoção de fundo.

Transcrição possui características computacionais diferentes.

Defina limites apropriados com base em testes reais.

Se forem necessários limites por trecho ou tamanho de entrada:

- Documente-os.
- Informe-os antes do processamento.
- Considere processamento por blocos.
- Preserve a continuidade temporal.
- Evite perda de palavras nas fronteiras entre blocos.

Não carregue áudios longos integralmente na memória sem necessidade.

### R4 — Transcrição e legenda são diferentes

A transcrição representa o conteúdo reconhecido e seus tempos.

A legenda representa a exibição visual desse conteúdo.

O sistema deve permitir:

- Corrigir transcrições.
- Gerar legendas.
- Editar legendas.
- Ajustar estilos.
- Alterar tempos.
- Preservar o texto de origem corrigido quando necessário.

Não executar novamente a IA apenas porque uma legenda mudou de cor ou posição.

### R5 — Texto editável

O texto gerado pela IA nunca deve ser tratado como definitivo.

O usuário pode corrigir:

- Palavras.
- Pontuação.
- Acentuação.
- Letras maiúsculas.
- Quebras de linha.
- Segmentação em frases.

Correções manuais devem ser preservadas.

Não sobrescrevê-las silenciosamente ao atualizar a interface ou abrir o projeto.

### R6 — Tempo canônico

Continue utilizando microssegundos inteiros como representação temporal do projeto.

Defina conversões determinísticas para timestamps gerados pelo ASR.

Diferencie:

- Tempo do arquivo original.
- Tempo do trecho transcrito.
- Tempo do clipe na timeline.
- Tempo global da sequência.

Respeite aparos e velocidade.

Não presumir que o timestamp do ASR já corresponde ao tempo final do projeto.

### R7 — Fontes de áudio

A transcrição inicial deverá funcionar sobre um clipe selecionado com áudio.

Defina claramente a fonte da transcrição.

Não misture automaticamente áudio de várias faixas sem indicar a origem.

Transcrever toda a mixagem da sequência poderá ser uma evolução futura, após validação de fontes simultâneas e possíveis falas sobrepostas.

### R8 — Legendas independentes

As legendas deverão possuir identificadores estáveis.

Cada legenda deverá ter:

- Texto.
- Início.
- Fim.
- Referência à transcrição, quando aplicável.
- Estilo.
- Posição.
- Estado de visibilidade.
- Ordem ou faixa adequada.

Não armazenar legendas apenas como texto solto dentro dos componentes React.

### R9 — Edição no canvas

O usuário deverá conseguir selecionar e editar uma legenda sobre a pré-visualização.

As coordenadas devem pertencer ao canvas lógico do projeto, não aos pixels CSS da janela.

A apresentação deve continuar correta em 16:9, 9:16, 1:1 e nos demais formatos suportados.

### R10 — Segurança

- Não modificar mídias originais.
- Não enfraquecer o sandbox do Electron.
- Não executar comandos shell arbitrários.
- Validar arquivos e modelos.
- Controlar processos de inferência.
- Impedir escrita em caminhos não autorizados.
- Não incluir transcrições privadas em logs.
- Não executar código a partir de textos transcritos.
- Tratar textos como conteúdo não confiável.

### R11 — Escopo desta CARTA

Não implementar:

- Tradução automática.
- Dublagem.
- Clonagem de voz.
- Separação automática de locutores.
- Animação palavra por palavra estilo karaoke.
- Legendas com efeitos 3D.
- Reconhecimento de emoções.
- Geração automática de vídeos.
- Transcrição remota paga.
- Publicação automática de legendas em redes sociais.

A arquitetura poderá permitir evolução futura, mas não implemente antecipadamente esses recursos.

---

## T — TAREFA DETALHADA

### T1 — Auditar o estado do projeto

Antes de implementar:

1. Inspecione o Git.
2. Identifique arquivos modificados e não versionados.
3. Confirme a implementação real da CARTA 006.
4. Execute testes existentes.
5. Verifique a estrutura de mídia.
6. Inspecione o grafo de áudio.
7. Inspecione o modelo de faixas.
8. Analise o canvas.
9. Analise a exportação FFmpeg.
10. Verifique infraestrutura de workers e cache.

Apresente um plano de implementação curto.

Não faça commits ou pushes automaticamente.

### T2 — Avaliar o mecanismo de transcrição

Crie uma pequena prova técnica utilizando áudio em português brasileiro.

Compare candidatos tecnicamente viáveis.

Avalie:

- Reconhecimento das palavras.
- Acentuação.
- Pontuação.
- Frases com pausas.
- Nomes próprios.
- Ruído de fundo.
- Idioma.
- Timestamps.
- Memória.
- Tempo de inferência.

Verifique as licenças reais.

Não invente métricas de precisão.

Caso disponha de transcrição de referência, calcule WER (Word Error Rate) e, quando útil, CER (Character Error Rate).

### T3 — Criar adaptador de ASR

O reconhecimento de fala deverá ser isolado do domínio.

Defina uma interface tipada que permita:

- Preparar modelo.
- Verificar disponibilidade.
- Iniciar transcrição.
- Receber progresso.
- Receber segmentos.
- Cancelar.
- Tratar erros.
- Liberar recursos.

O domínio não deve depender diretamente de uma biblioteca específica.

Se usar processo auxiliar, valide os argumentos e mantenha o ciclo de vida controlado pelo processo principal.

### T4 — Extrair áudio

Reutilize a infraestrutura de FFmpeg quando adequada.

O pipeline deverá:

1. Validar mídia selecionada.
2. Identificar stream de áudio.
3. Respeitar ponto de entrada.
4. Respeitar ponto de saída.
5. Preparar áudio no formato exigido pelo modelo.
6. Evitar modificar o original.
7. Produzir dados temporários seguros.
8. Limpar recursos ao concluir.

A extração deverá manter uma correspondência temporal explícita com a mídia original.

### T5 — Definir a política de velocidade

Um clipe pode estar acelerado ou desacelerado.

Defina se a transcrição será gerada a partir da fala original e depois mapeada à timeline.

Essa é a abordagem inicial recomendada.

Não acelerar o áudio antes da transcrição sem necessidade.

A legenda deverá acompanhar a velocidade do clipe.

Por exemplo, uma palavra pronunciada em 4 segundos da mídia original deverá ocupar aproximadamente 2 segundos na timeline quando o clipe estiver em 2x, respeitando os limites e arredondamentos definidos.

### T6 — Processamento e progresso

Implementar transcrição em segundo plano.

Estados sugeridos:

- `idle`
- `preparing`
- `loading-model`
- `transcribing`
- `finalizing`
- `completed`
- `failed`
- `canceled`

Exibir progresso real quando disponível.

Não inventar porcentagem quando o modelo não fornecer informação suficiente.

A interface não deverá travar.

Permitir cancelamento e nova tentativa.

### T7 — Criar modelo de transcrição

Definir uma entidade versionada.

Campos conceituais:

- ID.
- Versão de schema.
- ID da mídia.
- ID ou referência do trecho de origem.
- Idioma.
- Modelo utilizado.
- Versão do modelo.
- Intervalo da mídia.
- Texto completo.
- Segmentos.
- Timestamps.
- Informações opcionais de palavras.
- Estado de revisão.
- Data de criação.
- Data de atualização.

Cada segmento deverá possuir identificador estável.

Não persistir objetos internos complexos da biblioteca de IA.

### T8 — Timestamps de palavras

Quando o modelo fornecer timestamps por palavra com qualidade suficiente, preserve-os.

Não invente precisão temporal que o modelo não oferece.

Se o mecanismo produzir somente segmentos, mantenha timestamps de segmentos.

Se o alinhamento por palavra for experimental ou falhar:

- Preserve o texto.
- Preserve os segmentos válidos.
- Informe a limitação.
- Não distribua tempos artificiais como se fossem reconhecidos com precisão.

A edição básica de legendas não poderá depender obrigatoriamente de timestamps por palavra.

### T9 — Criar painel de transcrição

Adicionar um painel de transcrição acessível ao selecionar um clipe.

O painel deverá apresentar:

- Idioma.
- Estado da transcrição.
- Texto.
- Segmentos.
- Horários.
- Edição de texto.
- Ação de exportar JSON.
- Ação de gerar legendas.

Ao clicar em um segmento, posicionar o playhead no instante correspondente.

Durante a reprodução, destacar o segmento ativo.

### T10 — Edição da transcrição

Permitir editar o conteúdo dos segmentos.

Requisitos:

- Salvar alterações.
- Preservar timestamps válidos.
- Não executar novamente a IA.
- Desfazer/refazer.
- Persistir correções.
- Validar texto e tamanho.
- Tratar segmentos vazios.

Se o usuário modificar um texto sem alterar sua duração, o intervalo temporal deverá permanecer estável.

A alteração textual não deve deslocar automaticamente outras falas.

### T11 — Definir JSON exportável

Implementar exportação de transcrição em JSON UTF-8.

O formato deve ser documentado e versionado.

Exemplo conceitual:

{
  "schemaVersion": 1,
  "source": {
    "mediaId": "media-001",
    "language": "pt-BR"
  },
  "timeUnit": "microseconds",
  "text": "Olá pessoal, hoje vamos começar.",
  "segments": [
    {
      "id": "segment-001",
      "startUs": 500000,
      "endUs": 2100000,
      "text": "Olá pessoal,",
      "words": []
    },
    {
      "id": "segment-002",
      "startUs": 2100000,
      "endUs": 4000000,
      "text": "hoje vamos começar.",
      "words": []
    }
  ]
}

O exemplo não é um schema obrigatório e deve ser adaptado às entidades reais.

Estabeleça explicitamente se os tempos exportados são relativos à mídia original, ao trecho ou à sequência.

Não misture bases temporais no mesmo campo.

Se necessário, inclua um mapeamento separado de posicionamento na timeline.

O JSON deverá refletir as correções feitas pelo usuário.

### T12 — Exportação segura do JSON

Permitir escolher o destino por diálogo nativo.

Requisitos:

- UTF-8.
- JSON válido.
- Schema versionado.
- Timestamps numéricos exatos dentro dos limites suportados.
- Textos corrigidos.
- Nenhum segredo.
- Nenhum caminho absoluto desnecessário.
- Escrita atômica.
- Tratamento de erros.

Não sobrescrever mídias originais nem arquivos de projeto.

Testar caracteres acentuados, aspas, quebras de linha e Unicode.

### T13 — Criar entidades de legenda

Adicionar um modelo para legendas editáveis.

Campos sugeridos:

- ID.
- Texto.
- Início na timeline.
- Fim na timeline.
- Referência à transcrição.
- Estilo.
- Posição.
- Alinhamento.
- Visibilidade.

As legendas deverão ser independentes dos segmentos originais após sua criação, mas poderão manter referências de origem para rastreabilidade.

Não manter dois estados conflitantes de legenda entre domínio e React.

### T14 — Gerar legendas automáticas

Converter os segmentos transcritos em blocos visuais.

Defina parâmetros iniciais para:

- Quantidade máxima sugerida de linhas.
- Comprimento visual.
- Duração mínima.
- Duração máxima.
- Tratamento de pontuação.
- Quebras de linha.
- Pausas de fala.

Esses parâmetros devem ser hipóteses técnicas ajustáveis após testes.

Evite legendas excessivamente longas.

Evite dividir palavras de modo inadequado.

Não force uma segmentação específica se isso destruir a correspondência com o áudio.

### T15 — Faixa de legendas na timeline

Criar ou integrar uma faixa apropriada para legendas.

Permitir:

- Selecionar.
- Mover.
- Aparar início.
- Aparar fim.
- Dividir.
- Excluir.
- Desfazer/refazer.

A faixa deverá distinguir visualmente legendas de vídeo e áudio.

Não tratar legendas como arquivos de vídeo renderizados antecipadamente.

A duração deverá seguir o tempo canônico da sequência.

### T16 — Editor de legendas no canvas

Permitir clicar diretamente sobre uma legenda no monitor.

Ao selecionar, exibir uma caixa de edição com alças ou controles adequados.

O usuário deverá poder:

- Editar o texto.
- Arrastar a legenda.
- Alterar seu tamanho.
- Reposicionar.
- Centralizar.
- Ajustar alinhamento.
- Confirmar.
- Cancelar.
- Desfazer/refazer.

A edição não pode interferir acidentalmente nos clipes de vídeo posicionados atrás.

Defina prioridades claras entre seleção de legenda e transformação de clipe de vídeo.

### T17 — Propriedades visuais

Adicionar ao painel de propriedades:

- Família tipográfica.
- Tamanho da fonte.
- Cor do texto.
- Contorno.
- Cor do contorno.
- Espessura do contorno.
- Alinhamento horizontal.
- Posição X.
- Posição Y.
- Quebra de linha.
- Estilo padrão.

Não criar dezenas de efeitos decorativos.

Priorizar legibilidade sobre fundos claros e escuros.

Usar fontes disponíveis e licenciadas.

Não presumir que uma fonte instalada no computador de desenvolvimento estará presente em todos os ambientes.

### T18 — Estilo compartilhado

Permitir definir um estilo padrão para o conjunto de legendas geradas.

Uma legenda individual poderá receber ajustes próprios.

Defina claramente:

- Propriedades herdadas.
- Propriedades sobrescritas.
- Como atualizar o estilo global.
- Como restaurar o padrão.
- Como evitar alterações inesperadas em legendas personalizadas.

Preservar consistência visual na sequência.

### T19 — Guias e alinhamento

Reutilizar, quando existirem, as guias de centralização das CARTAS anteriores.

Ao arrastar uma legenda:

- Mostrar alinhamento horizontal.
- Mostrar alinhamento vertical quando adequado.
- Aplicar snap coerente.
- Respeitar os limites do canvas.
- Não salvar coordenadas CSS da janela.

Não adicionar guias complexas além das necessárias.

### T20 — Pré-visualização

Integrar legendas ao monitor.

O texto deverá aparecer somente durante seu intervalo temporal.

Deve respeitar:

- Playhead.
- Reprodução.
- Seek.
- Formato do projeto.
- Resolução.
- Escala.
- Posição.
- Estilo.
- Visibilidade.
- Tela cheia.

Não mostrar legendas fora do tempo.

A edição textual deve atualizar a prévia sem exigir recarregar todo o vídeo.

### T21 — Histórico e persistência

As operações de legenda deverão funcionar com desfazer/refazer.

Exemplos:

- Gerar legendas.
- Corrigir texto.
- Mover.
- Alterar duração.
- Alterar estilo.
- Excluir.
- Restaurar.
- Dividir.

Uma edição por arraste deve gerar uma única entrada lógica no histórico.

Alterações persistentes devem marcar o projeto como modificado.

Se o schema precisar evoluir, criar migração versionada.

Projetos antigos devem continuar abrindo.

### T22 — Efeitos das alterações na timeline

Estabelecer comportamento explícito quando o usuário:

- Move um clipe transcrito.
- Divide o clipe.
- Apara.
- Altera velocidade.
- Remove o clipe.
- Reordena faixas.

A transcrição de origem deve continuar íntegra.

As legendas derivadas precisam manter sincronização quando estiverem vinculadas ao clipe.

Defina uma política de vínculo entre mídia, clipe e legendas, evitando duplicação ou deslocamento silencioso.

Se uma operação invalidar o alinhamento, sinalizar a necessidade de atualização.

Não destruir correções manuais automaticamente.

### T23 — Renderização no FFmpeg

Adicionar legendas ao plano de exportação.

A saída deverá respeitar:

- Texto.
- Tempo.
- Formato do canvas.
- Posição.
- Fonte.
- Tamanho.
- Cor.
- Contorno.
- Alinhamento.
- Quebras de linha.
- Ordem de composição.

Avalie filtros FFmpeg apropriados para desenho de texto, `subtitles` ou `ass`, considerando quais estão disponíveis na compilação real.

Não aceitar parâmetros de texto como comandos shell.

Utilizar arquivos de dados ou mecanismos de escaping seguros.

### T24 — Fidelidade de fontes e geometria

A prévia utiliza o motor gráfico do Chromium, enquanto a exportação utiliza FFmpeg.

Defina uma estratégia para manter o enquadramento e a tipografia suficientemente semelhantes.

Testar:

- Texto curto.
- Texto longo.
- Acentos.
- Cedilha.
- Quebras de linha.
- Contornos.
- Formato 16:9.
- Formato 9:16.
- Formato 1:1.

Não exigir igualdade de pixels entre renderizadores diferentes, mas sim geometria e legibilidade consistentes dentro das tolerâncias documentadas.

### T25 — Exportação de vídeo com legendas

O usuário deve poder exportar o MP4 com as legendas visíveis, incorporadas à imagem final.

O áudio deve permanecer inalterado.

Não exigir que um player externo habilite uma faixa de legenda separada.

A exportação de legenda embutida será a prioridade desta CARTA.

Exportação de SRT ou VTT poderá ser registrada como evolução futura, sem bloquear o JSON solicitado.

### T26 — Testar transcrição

Criar testes com gravações conhecidas em português brasileiro.

Avaliar:

- Voz clara.
- Pausas.
- Fala rápida.
- Ruído moderado.
- Nomes próprios.
- Pontuação.
- Trechos silenciosos.
- Múltiplas frases.

Utilizar referência textual quando disponível.

Mensurar WER/CER quando tecnicamente viável.

Registrar diferenças e limitações.

Não afirmar precisão de 100%.

### T27 — Testar sincronização temporal

Validar:

- Áudio original.
- Clipe aparado.
- Clipe dividido.
- Clipe em 0,5x.
- Clipe em 1x.
- Clipe em 2x.
- Clipe movido na timeline.
- Lacunas.
- Reprodução após seek.

A transcrição e as legendas devem utilizar o mapeamento temporal do domínio.

Não permitir deriva progressiva causada por arredondamentos independentes.

### T28 — Testar JSON

Validar:

- Estrutura.
- Versão.
- Texto.
- Segmentos.
- Timestamps.
- Unicode.
- Campos opcionais.
- Edições manuais.
- Arquivos grandes.
- Erros de escrita.

Criar testes que exportem e leiam o JSON novamente.

Não depender somente de snapshots de strings.

### T29 — Testes E2E

Criar cenário real no aplicativo Electron:

1. Abrir projeto.
2. Importar vídeo com fala.
3. Selecionar clipe.
4. Acionar Transcrever.
5. Escolher modelo e idioma quando aplicável.
6. Iniciar processamento.
7. Aguardar conclusão.
8. Verificar transcrição.
9. Corrigir uma palavra.
10. Exportar JSON.
11. Gerar legendas.
12. Selecionar legenda no canvas.
13. Editar texto.
14. Alterar tamanho e cor.
15. Mover legenda.
16. Ajustar duração na timeline.
17. Salvar.
18. Fechar e reabrir.
19. Confirmar persistência.
20. Exportar MP4.
21. Verificar que o texto aparece nos frames esperados.

Executar também cenários de cancelamento, falha de modelo e mídia ausente.

### T30 — Validar vídeo exportado

Extrair quadros reais do MP4.

Verificar que:

- A legenda aparece durante seu intervalo.
- Não aparece antes nem depois.
- O texto corrigido é utilizado.
- A posição está correta.
- O tamanho é coerente.
- A cor e o contorno aparecem.
- A legenda não desaparece atrás de uma camada de vídeo indevidamente.
- O áudio permanece preservado.

Comparar com a prévia em instantes definidos.

### T31 — Desempenho e recursos

Medir:

- Tempo de carregamento do modelo.
- Tempo de transcrição.
- Tempo por minuto de áudio.
- RAM de pico.
- CPU.
- GPU quando disponível.
- Tamanho do modelo.
- Tamanho dos dados derivados.
- Responsividade da aplicação.

Não carregar o modelo em memória permanentemente se isso causar custo injustificado.

Permitir cancelamento.

Não iniciar múltiplas transcrições simultaneamente sem controle de recursos.

### T32 — Segurança e licenciamento

Verificar:

- Licença do modelo.
- Licença dos pesos.
- Origem dos binários.
- Integridade.
- Permissões de execução.
- Privacidade do áudio.
- Ausência de upload.
- Limites de processos.
- Tratamento de dados transcritos.
- Segurança do JSON.
- Segurança dos textos na renderização.
- Licenças das fontes utilizadas.

Não incluir automaticamente modelos pesados, binários ou áudios de teste privados no Git.

### T33 — Documentação

Atualizar os documentos afetados:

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
- `docs/20-remocao-automatica-background-ia.md`, se existir.

Criar:

`docs/21-transcricao-e-legendas-automaticas.md`

Documentar:

- Fluxo de transcrição.
- Modelo ASR.
- Licenças.
- Idiomas.
- Limites.
- Timestamps.
- Estrutura JSON.
- Edição textual.
- Legendas.
- Timeline.
- Editor visual.
- Estilos.
- Histórico.
- Persistência.
- Exportação.
- Segurança.
- Testes.
- Desempenho.
- Limitações.

Preserve identificadores existentes de requisitos, decisões, regras, riscos e pendências.

---

## A — ACEITE E AVALIAÇÃO

### CA-007-01 — Transcrição real

Um vídeo com fala pode ser transcrito utilizando um modelo ASR local real.

### CA-007-02 — Português brasileiro

O mecanismo selecionado consegue transcrever uma gravação conhecida em português brasileiro, com resultado avaliado contra texto de referência.

### CA-007-03 — Timestamps

Os segmentos transcritos possuem intervalos temporais válidos e correspondentes à origem documentada.

### CA-007-04 — Execução local

O processamento funciona sem internet após disponibilização local das dependências e do modelo.

### CA-007-05 — Responsividade

A aplicação continua responsiva durante a transcrição.

### CA-007-06 — Cancelamento

É possível cancelar o processamento sem corromper projeto ou mídia.

### CA-007-07 — Painel

O usuário consegue consultar os segmentos transcritos e navegar para seus respectivos tempos.

### CA-007-08 — Correção textual

O usuário consegue corrigir a transcrição e manter as alterações após salvar e reabrir.

### CA-007-09 — JSON

É possível exportar um JSON válido contendo texto, segmentos, tempos e metadados definidos no schema.

### CA-007-10 — Unicode

O JSON preserva caracteres acentuados, pontuação e textos em português.

### CA-007-11 — Legendas automáticas

O usuário consegue gerar legendas temporizadas a partir da transcrição.

### CA-007-12 — Timeline

As legendas aparecem em uma faixa editável, com seus próprios intervalos.

### CA-007-13 — Edição no canvas

O usuário consegue clicar na legenda e editar diretamente seu texto.

### CA-007-14 — Transformação

É possível modificar posição e tamanho da legenda dentro do canvas.

### CA-007-15 — Estilo

O usuário consegue ajustar fonte, cor, contorno e alinhamento.

### CA-007-16 — Sincronização

As legendas aparecem e desaparecem nos momentos definidos, incluindo clipes com aparos e velocidade variável.

### CA-007-17 — Histórico

Alterações de texto, tempo e aparência podem ser desfeitas e refeitas.

### CA-007-18 — Persistência

Transcrição corrigida e legendas permanecem disponíveis após salvar e reabrir o projeto.

### CA-007-19 — Formatos de canvas

As legendas funcionam nas proporções horizontal, vertical e quadrada suportadas pelo editor.

### CA-007-20 — Exportação MP4

O vídeo exportado apresenta as legendas com conteúdo, tempo e estilo coerentes com o projeto.

### CA-007-21 — Fidelidade

Testes de frames exportados comprovam a presença e a ausência correta das legendas nos intervalos determinados.

### CA-007-22 — Áudio preservado

A geração e a exportação de legendas não modificam indevidamente o áudio original.

### CA-007-23 — Segurança

O processamento não envia áudio para a nuvem e não enfraquece a segurança do Electron.

### CA-007-24 — Compatibilidade

Projetos antigos continuam abrindo sem perda de dados.

### CA-007-25 — Qualidade técnica

- Typecheck aprovado.
- Lint aprovado.
- Formatação aprovada.
- Build aprovado.
- Testes unitários aprovados.
- Testes de integração aprovados.
- E2E relevantes aprovados.
- Testes reais de transcrição aprovados dentro dos limites documentados.
- Ausência de regressões conhecidas não documentadas.

### CA-007-26 — Fluxo completo

O usuário consegue:

**Importar vídeo com fala → selecionar clipe → transcrever com IA → corrigir texto → exportar JSON → gerar legendas → editar no canvas → ajustar tempo e estilo → salvar → reabrir → exportar MP4 com legendas.**

O fluxo deve funcionar na aplicação real.

---

## ORQUESTRAÇÃO

### P0 — Viabilidade da transcrição

1. Auditar repositório.
2. Verificar dependências.
3. Avaliar modelos.
4. Executar prova de conceito.
5. Escolher mecanismo.
6. Validar timestamps e português brasileiro.

Não construir toda a interface antes de verificar que o reconhecimento de fala funciona.

### P1 — Transcrição e JSON

7. Criar adaptador.
8. Extrair áudio.
9. Implementar transcrição.
10. Criar modelo de dados.
11. Criar painel.
12. Permitir edição.
13. Exportar JSON.
14. Testar persistência.

Essa fase deverá entregar um fluxo utilizável independentemente das legendas.

### P2 — Legendas editáveis

15. Gerar segmentos visuais.
16. Criar faixa de legendas.
17. Integrar ao canvas.
18. Permitir edição de texto.
19. Implementar estilos.
20. Integrar com histórico.
21. Garantir sincronização.

### P3 — Exportação

22. Atualizar plano de renderização.
23. Implementar renderização de texto.
24. Testar fontes e geometria.
25. Comparar prévia e exportação.
26. Validar áudio.

### P4 — Homologação

27. Testes E2E.
28. Medições de desempenho.
29. Revisão de segurança.
30. Revisão de licenciamento.
31. Atualização documental.
32. Relatório final.

Se a fase de ASR funcionar, mas a renderização de legendas não estiver completa, informe que a CARTA está parcialmente concluída. Não apresente o recurso como pronto apenas porque já gera texto.

---

## RELATÓRIO FINAL OBRIGATÓRIO

Ao finalizar, informe:

1. Modelo ASR escolhido.
2. Modelos avaliados.
3. Licenças de código e pesos.
4. Como o áudio é preparado.
5. Como ocorre a inferência.
6. Precisão observada em português brasileiro.
7. Como os timestamps são representados.
8. Como funciona o mapeamento com aparos e velocidade.
9. Como a transcrição é armazenada.
10. Schema do JSON.
11. Como funciona a edição de textos.
12. Como as legendas são geradas.
13. Como a edição no canvas foi implementada.
14. Como estilos são persistidos.
15. Como as legendas aparecem na prévia.
16. Como são exportadas pelo FFmpeg.
17. Resultados dos testes.
18. Medições de CPU, RAM e tempo.
19. Limitações reais.
20. Pendências.
21. Riscos.
22. Compatibilidade com projetos antigos.
23. Estado do Git.
24. Recomendação fundamentada para a CARTA 008.

Não alegue qualidade profissional, precisão de palavras ou sincronização perfeita sem evidência.

Não substitua transcrição real por texto de exemplo.

**OBJETIVO FINAL: permitir transcrever automaticamente a fala de um vídeo, exportar a transcrição em JSON e gerar legendas sincronizadas que possam ser editadas diretamente sobre o canvas do CLARO Cut e incorporadas ao vídeo final.**