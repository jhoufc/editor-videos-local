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
