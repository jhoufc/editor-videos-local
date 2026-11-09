# Requisitos
## Funcionais
| ID | Requisito | Aceite |
|---|---|---|
| RF-001 | Importar mídia local validada com FFprobe | CA-001 |
| RF-002 | Criar projeto e faixas de áudio/vídeo | CA-002 |
| RF-003 | Mover clipes e buscar temporalmente na timeline | CA-003 |
| RF-004 | Dividir e ajustar entrada/saída de clipes | CA-004 |
| RF-005 | Ajustar velocidade entre 0,5x e 2x | CA-005 |
| RF-006 | Pré-visualizar imagem e som combinados | CA-006 |
| RF-007 | Salvar e reabrir projeto local versionado | CA-007 |
| RF-008 | Implementado: exportação MP4 Full HD com progresso e cancelamento (CARTA 005) |
| RF-009 | Desfazer/refazer operações de edição | CA-009 |
| RF-010 | Apontar arquivo ausente e permitir religar mídia | CA-010 |
## Não funcionais
| ID | Requisito | Verificação |
|---|---|---|
| RNF-001 | Originais nunca são sobrescritos | Teste de hash |
| RNF-002 | Operar offline após instalação | Teste sem rede |
| RNF-003 | IPC com menor privilégio e validação | Testes de canais e inspeção |
| RNF-004 | Interface utilizável com teclado, foco visível e rótulos | Teste manual acessível |
| RNF-005 | Erros legíveis e logs sem dados sensíveis | Testes de falha |
| RNF-006 | Esquema de projeto versionado e gravação atômica | Testes de persistência |
| RNF-007 | Exportação não bloquear interface | Teste de progresso/cancelamento |
| RNF-008 | Compatibilidade inicial [HIPÓTESE] Windows 10/11 | Matriz de instalação |
| RNF-009 | Builds e testes reproduzíveis com versões fixadas | CI/local |
| RNF-010 | Disponibilidade local sem serviço remoto | Uso offline |
## Estado de implementação (CARTA 002)
| ID | Estado |
|---|---|
| RF-001 | Implementado (FFprobe real) |
| RF-002 | Implementado: Vídeo 1/2 e Áudio 1/2 com IDs e ordens persistentes (CARTA 003); criar faixas extras na UI pendente (P-021) |
| RF-003 | Implementado em todas as faixas, inclusive mover entre faixas compatíveis (CARTA 003) |
| RF-004 | Implementado (dividir no playhead, aparar bordas) |
| RF-005 | Implementado: domínio, interface (presets) e prévia (CARTA 004) |
| RF-006 | Implementado para a prévia: camada superior + todas as fontes de áudio mixadas com limitador (CARTA 004); não é gapless (P-012) |
| RF-007 | Implementado |
| RF-008 | Não iniciado |
| RF-009 | Implementado (sessão, limite 100) |
| RF-010 | Implementado: religação validada (CARTA 004) |
| RF-011 | Miniaturas reais na timeline (CARTA 003) | Implementado — CA-003-04/05/06 |
| RF-012 | Arrastar mídia da biblioteca para uma faixa e instante | Implementado — CA-003-01/02/03 |
| RF-013 | Volume e mute por faixa, persistentes e desfazíveis | Implementado — CA-004-08/12 |
| RF-014 | Proteção de pico na mixagem da prévia | Implementado — CA-004-09 |
| RF-015 | Validar o arquivo exportado com FFprobe antes de declarar conclusão | Implementado — CA-005-18 |
| RF-016 | Identificar, selecionar e fechar lacunas por faixa | Implementado — CA-0052-01 a 05; verificação visual pendente |
| RF-017 | Fechar lacuna em todas as faixas com intervalo livre e confirmação | Implementado — testes de domínio |
| RF-018 | Escala uniforme e posição do clipe, por alças e campos numéricos | Implementado — CA-0052-06 a 10; verificação visual pendente |
| RF-019 | Transformações na prévia e na exportação Full HD | Exportação medida no MP4; prévia sem medição por pixels (P-037) |
| RF-020 | Painel de propriedades do item selecionado | Implementado; verificação visual pendente |

## Requisitos da CARTA 005.3
| ID | Requisito |
|---|---|
| RF-021 | Criar, renomear, reordenar e excluir faixas, e remover todas as vazias em uma operação |
| RF-022 | Mutar, ocultar (vídeo) e bloquear cada faixa, com estado persistente |
| RF-023 | Ajustar altura individual e recolher faixas, sem alterar o conteúdo |
| RF-024 | Escolher proporção, resolução e FPS do projeto, com prévia e exportação fiéis |
| RF-025 | Mostrar e ocultar guias de composição apenas na interface |
| RF-026 | Assistir em tela cheia com controles de reprodução e retorno por botão ou Esc |

## Requisitos da CARTA 005.4
| ID | Requisito |
|---|---|
| RF-027 | Exibir simultaneamente vídeos de faixas diferentes, com escala e posição próprias, na prévia e na exportação |
| RF-028 | Revelar as camadas inferiores nas áreas não ocupadas pela imagem superior |
| RF-029 | Mostrar guias temporárias e encaixar nos centros horizontal e vertical do canvas ao mover um vídeo |

## Requisitos da CARTA 006
| ID | Requisito |
|---|---|
| RF-030 | Remover o fundo de pessoas em clipes de até 60 s, localmente, com progresso e cancelamento |
| RF-031 | Ligar e desligar o efeito sem reprocessar nem alterar a mídia original |
| RF-032 | Compor o resultado sobre as camadas de baixo, na prévia e no MP4 |
| RF-033 | Reaproveitar resultados válidos e informar resultados ausentes ou desatualizados |

## Requisitos da CARTA 007
| ID | Requisito |
|---|---|
| RF-034 | Transcrever localmente a fala de um clipe, com cancelamento |
| RF-035 | Consultar, corrigir e navegar pela transcrição |
| RF-036 | Exportar a transcrição em JSON versionado |
| RF-037 | Gerar legendas temporizadas e editá-las na timeline e no canvas |
| RF-038 | Personalizar fonte, tamanho, cor, contorno, alinhamento e posição |
| RF-039 | Incorporar as legendas ao MP4, sincronizadas com aparos e velocidade |
