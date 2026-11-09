# Segurança e riscos — R do CLARO
| ID | Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|---|
| R-001 | Perda/sobrescrita de arquivo | Média | Alto | Edição não destrutiva, confirmação e escrita atômica |
| R-002 | Projetos quebrados após mover mídias | Alta | Médio | Detectar ausentes e permitir religar |
| R-003 | Erro de tempo, split ou velocidade | Alta | Alto | Microssegundos inteiros, invariantes e testes |
| R-004 | Preview diferente da exportação | Alta | Alto | Especificação única da composição e teste comparativo |
| R-005 | Exportação interrompida ou disco cheio | Média | Alto | Temporário, cancelamento, progresso e limpeza |
| R-006 | Execução arbitrária por IPC/paths | Média | Alto | API estreita, validação no main, spawn sem shell |
| R-007 | Arquivo malicioso explorando decoder | Baixa/Média | Alto | Versões atualizadas, limitação de tamanho quando viável e processo isolado |
| R-008 | Obrigações de licença/codec na distribuição | Média | Alto | Auditoria legal/técnica de FFmpeg e build |
| R-009 | Uso excessivo de CPU/RAM | Alta | Médio | Limitar tarefas simultâneas, cache e testes |
| R-010 | Expansão do escopo | Alta | Médio | Backlog e CA, evitar efeitos/IA |
| R-012 | Protocolo de prévia expor arquivos arbitrários | Média | Alto | Tokens opacos só para mídias concedidas, só GET, extensão validada, sem caminho na URL, testes 400/403/404/405/416 (D-017) |
| R-013 | Geração de miniaturas sobrecarregar CPU/disco ou ser usada para ler arquivos arbitrários | Média | Médio | Só mídia concedida; FFmpeg sem shell, concorrência 2, timeout, saída limitada, cache temporário com LRU apagado ao sair; protocolo só serve chaves emitidas (D-030) |
| R-014 | CORS do protocolo de mídia permitir leitura por outra origem | Baixa | Alto | `Access-Control-Allow-Origin` só para a origem da página do app; token continua obrigatório; teste com origem estranha (D-037) |
| R-015 | Mixagem distorcer ou saturar a saída | Média | Médio | Limitador + compensação de makeup + clipper suave; medidores e testes com tons conhecidos (D-037, P-024) |
| R-016 | Exportação publicar arquivo incompleto ou destruir o anterior | Média | Alto | Temporário no mesmo volume, verificação FFprobe + decodificação, rename atômico, confirmação de substituição, testes de cancelamento/falha (D-049, D-050) |
| R-017 | Renderer induzir comando ou destino arbitrário | Baixa | Alto | Destino só pelo diálogo nativo no main; payload estrito; argumentos estruturados sem shell; filtergraph sem caminhos (D-047, D-051) |
| R-018 | Redistribuir FFmpeg GPL v3 sem conformidade | Alta (se embarcado) | Alto | Não embarcado hoje; P-029 bloqueia instalador até revisão |
| R-011 | Vazamento de dados por logs/telemetria | Baixa | Médio | Offline, sem telemetria, redigir caminhos |
## Controles obrigatórios
- Electron `contextIsolation:true`, `nodeIntegration:false`, CSP e sandbox quando compatível.
- Validar sender, canais, argumentos, formatos e destinos no main; renderer nunca recebe `ipcRenderer` genérico.
- Processar mídia local como entrada não confiável; não executar shell com string construída do usuário.
- Sem segredos no código; não há login, recuperação de senha, sessão, tenant, API ou webhook no MVP.
- Projetos e mídias permanecem sob controles do sistema operacional; backup do projeto é responsabilidade do usuário com alertas de salvamento.
- Revisar licenças antes de distribuir.
- Exportação: o renderer não envia caminhos nem argumentos; o main escolhe o destino, valida e nunca publica sem verificação.
- CORS do `claro-media` apenas para a origem do app; religação valida o substituto no domínio e o caminho vem do diálogo nativo (concedido no main).
- Miniaturas somente via `claro-media://thumb/<chave>` emitida pelo serviço; CSP `img-src claro-media:`.
- Prévia somente via `claro-media://` com token; CSP `media-src claro-media:`; nenhum `file://` nem `webSecurity:false`.
- CARTA 005.2: nenhuma proteção do Electron foi alterada e não há novo canal IPC. O filtergraph recebe apenas números validados pelo domínio, e transformações são validadas de novo ao abrir o projeto e no snapshot da exportação; caminhos seguem só em `-i`.
- Publicar o repositório não resolve licenças: revisar código próprio, dependências e FFmpeg (P-029, P-034).

## Revisão da CARTA 005.3
| ID | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| R-019 | Exceção de permissão ampliar acesso do renderer | Baixa | Médio | Lista fechada só com `fullscreen`, com teste que nega as demais |
| R-020 | Preferências locais adulteradas afetarem o app | Baixa | Baixo | Só números e booleanos validados; chaves em UUID; nada vira HTML, comando ou caminho |
| R-021 | Dimensões arbitrárias chegarem ao filtergraph | Baixa | Alto | `validateProject` no processo principal recusa valor fora dos limites ou não inteiro antes do plano |

Controles de faixa usam só operações do domínio, e o bloqueio é verificado nelas. Tela cheia não desativa `contextIsolation`, sandbox nem CSP. Nenhum canal IPC foi criado.

## Revisão da CARTA 005.4
| ID | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| R-022 | Várias mídias simultâneas sobrecarregarem CPU e memória | Média | Médio | Limite de 4 camadas na prévia, sem reprocessar durante arrastes; custo a medir (P-047) |

Superfícies usam as URLs autorizadas do protocolo de mídia já existente. Sem shell: novas entradas do FFmpeg seguem como argumentos separados, e o filtergraph só recebe números validados. CSP, sandbox, isolamento de contexto e permissões não mudaram.

## Revisão da CARTA 006
| ID | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| R-023 | Pesos adulterados | Baixa | Alto | Só o SHA-256 fixado é aceito; ONNX não executa código do arquivo pelo fluxo do app |
| R-024 | Resultado errado usado em silêncio | Média | Médio | Identidade por conteúdo e parâmetros, hash do arquivo, bloqueio na exportação |
| R-025 | Consumo alto de CPU e disco | Média | Médio | Tarefa única, prioridade baixa, metade dos threads, limite de 60 s e cache de 2 GB |
| R-026 | Licença GPL sobre o conjunto e os pesos | Média | Alto | GPL-3.0-only adotada; pesos fora do repositório; parecer pendente (P-052) |

Renderer não inicia processos nem escolhe caminhos do worker. Sem shell, sem novas permissões e sem código de rede. CSP e sandbox não mudaram.

## Revisão da CARTA 007
| ID | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| R-027 | Texto reconhecido injetar filtro ou marcação | Baixa | Alto | Texto em arquivo com `expansion=none`; React e SVG como texto; validação ao abrir |
| R-028 | Transcrição privada vazar por logs | Baixa | Alto | Logs só com códigos e contagens; temporário removido |
| R-029 | Texto errado publicado sem revisão | Média | Médio | Interface indica sugestão; edição obrigatoriamente disponível; precisão não prometida |

Sem nova permissão Electron, sem shell e sem código de rede. Modelo conferido por SHA-256.
