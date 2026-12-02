# Regras de negócio — L do CLARO
| ID | Regra, condição, resultado e exceção | Risco |
|---|---|---|
| RN-001 | Editor só modifica dados do projeto; qualquer operação preserva o arquivo fonte. Atores: editor. Validar hashes nos testes. | R-001 |
| RN-002 | Todo clipe referencia uma mídia importada e uma faixa de tipo compatível; referência ausente vira estado indisponível, nunca remoção silenciosa. | R-002 |
| RN-003 | `sourceIn >= 0`, `sourceOut > sourceIn` e `sourceOut <= media.duration`; duração de timeline = `(sourceOut-sourceIn)/speed`. | R-003 |
| RN-004 | Velocidade é finita entre 0,5 e 2,0; mudança preserva sourceIn e sourceOut e recalcula duração; rejeitar zero/NaN. | R-003 |
| RN-005 | Posição na timeline é >=0, em unidade temporal inteira (microssegundos); permitir lacunas e sobreposição em faixas distintas; proibir sobreposição na mesma faixa no MVP. | R-003 |
| RN-006 | Em mesma posição de tempo, vídeo da faixa superior aparece sobre o inferior, cobrindo só os pixels da própria imagem; áudio de faixas ativas é misturado e limitado. Ausência de vídeo vira fundo preto. | R-004 |
| RN-007 | Divisão no instante t dentro do clipe produz dois segmentos sem perder quadros de origem na representação temporal; divisão nas bordas é rejeitada. | R-003 |
| RN-008 | Exportar somente composição validada; nunca sobrescrever fonte nem projeto; destino existente exige confirmação e escrita temporária + substituição segura. | R-001 |
| RN-009 | Se a exportação falhar/cancelar, registrar estado e remover temporário; preservar destino anterior. | R-005 |
| RN-010 | Projeto salva schemaVersion, relações, ordem das faixas e referências; abertura verifica schema e avisa mídias ausentes. | R-002 |
| RN-011 | Clipe fora da duração ou mídia inválida bloqueia exportação com erro explícito, sem correção silenciosa. | R-003 |
| RN-012 | Exportar 1920x1080 mantendo aspecto, com barras quando necessário; upscale não é melhoria de qualidade. | R-004 |
| RN-013 | Pontos editados na timeline seguem a grade de quadros do projeto; clipe tem no mínimo 1 quadro; divisão a menos de 1 quadro de uma borda é rejeitada; parte direita começa exatamente no fim da esquerda (D-012). | R-003 |
| RN-014 | Mover preserva duração e pontos de origem; colisão na mesma faixa ou tempo negativo rejeita a operação sem alterar o projeto; sem ripple (D-013). | R-003 |
| RN-015 | Aparo mantém a borda oposta fixa e não ultrapassa início/fim da mídia nem clipes vizinhos; reabrir um aparo recupera a mídia original (não destrutivo). | R-001, R-003 |
| RN-016 | Toda edição válida é uma entrada de histórico; inválidas não entram; projeto aberto/salvo preserva campos desconhecidos (D-014, D-016). | R-002 |
| RN-017 | Mídia com vídeo só entra em faixa de vídeo; mídia só de áudio só em faixa de áudio; o áudio embutido de um vídeo pertence ao clipe de vídeo e não é duplicado em faixa de áudio (D-028). | R-003 |
| RN-018 | Composição: faixa de vídeo de maior `order` fica sobre as inferiores, cobrindo só sua imagem (RN-040); lacuna deixa ver a de baixo; nenhuma → preto; mídia ausente na camada visível é opaca (D-026, D-027). | R-004 |
| RN-019 | Mover entre faixas é uma transação única: tipo compatível, sem colisão no destino, ID/duração/origem preservados; inválido não altera o projeto (D-032). | R-003 |
| RN-020 | Miniaturas são derivadas, em cache temporário, nunca persistidas no projeto e nunca escrevem na mídia original (D-030). | R-001, R-011 |
| RN-021 | Velocidade preserva o trecho de origem e o início; duração = round((out − in)/speed) µs; colisão rejeita a operação inteira; sem ripple (D-034). | R-003 |
| RN-022 | Composição sonora independente da visual: todas as faixas com clipe ativo e áudio contribuem; áudio encoberto continua audível; nenhuma mídia toca duas vezes (D-035). | R-004 |
| RN-023 | Ganho efetivo da fonte = 0 se a faixa está muda, senão o volume linear (0–2); a mixagem tem limitador e não normaliza (D-036, D-037). | R-004 |
| RN-024 | Religar exige mesmo tipo, duração ≥ trecho usado e áudio quando o original tinha; caso contrário o projeto não muda (D-038). | R-002 |
| RN-025 | A exportação usa um snapshot validado; mídias usadas ausentes, ilegíveis, sem o stream necessário ou com codec não decodificável bloqueiam antes do FFmpeg; mídias só importadas não bloqueiam (D-043, D-050). | R-002, R-003 |
| RN-026 | Nenhum arquivo é publicado sem saída 0 do FFmpeg, verificação por FFprobe e decodificação de amostras; cancelamento ou falha nunca publicam e preservam o destino anterior (D-049, D-050). | R-001, R-005 |
| RN-027 | Substituir um arquivo existente exige confirmação explícita a cada exportação; o destino nunca pode ser uma mídia de origem ou o arquivo do projeto (D-050). | R-001 |
| RN-028 | Lacuna é intervalo derivado; só é fechável com clipe posterior na faixa; fechar desloca apenas clipes posteriores da faixa, preservando duração, origem, velocidade e transformação (D-062). | R-001 |
| RN-029 | Fechamento em todas as faixas exige intervalo livre em todas elas; nunca corta clipes (D-063). | R-001 |
| RN-030 | Escala uniforme de 10% a 400%; posição inteira em pixels lógicos, X ±3840 e Y ±2160; escala 1 é o encaixe padrão (D-061). | R-004 |
| RN-031 | Uma transformação ou fechamento confirmado é uma entrada do histórico; rascunhos de arraste não entram (D-066). | R-001 |
| RN-032 | [SUBSTITUÍDA por RN-040, D-078] Camada visível cobre as inferiores mesmo reduzida; área vazia é preta (D-064). | R-004 |

## Regras da CARTA 005.3
| ID | Regra |
|---|---|
| RN-033 | Mute afeta só o som; ocultar afeta só a imagem, na prévia e na exportação |
| RN-034 | Faixa bloqueada recusa qualquer alteração de seus clipes e a própria remoção, por qualquer caminho |
| RN-035 | Operação em várias faixas é validada antes e rejeitada por inteiro se atingir faixa bloqueada |
| RN-036 | Faixa vazia é a que não tem clipes no modelo; remover faixa ocupada exige confirmação e é desfazível |
| RN-037 | Dimensões do projeto: inteiros pares, de 144 a 3840 px, área de até 3840×2160, proporção de 1:4 a 4:1 |
| RN-038 | Mudar o formato preserva clipes, cortes, áudio, velocidades e valores de transformação |
| RN-039 | Guias e preferências visuais não entram no arquivo de projeto, no histórico nem na exportação |

## Regras da CARTA 005.4
| ID | Regra |
|---|---|
| RN-040 | Cada clipe cobre só a área da própria imagem; fora dela, inclusive nas barras de encaixe, aparece a camada de baixo. Preto só onde nenhuma camada tem conteúdo |
| RN-041 | Prévia e exportação usam a mesma lista de camadas; a prévia pode mostrar menos, com aviso, e a exportação inclui todas |
| RN-042 | Composição visual não altera volume, mute, velocidade nem fontes de áudio |
| RN-043 | Mover uma imagem encaixa nos centros do canvas dentro da tolerância, salvo com Alt; o resultado é igual ao de Centralizar |
| RN-044 | Guias inteligentes existem só durante o arraste de posição e nunca entram no projeto ou na exportação |

## Regras da CARTA 006
| ID | Regra |
|---|---|
| RN-045 | Trecho de origem e duração na timeline não passam de 60 s (inclusivo); acima disso, recusa sem cortar sozinho |
| RN-046 | Só o trecho usado é processado; a mídia original nunca é escrita |
| RN-047 | O efeito afeta só a imagem: áudio, volume, mute, velocidade, tempo e faixa não mudam |
| RN-048 | Efeito ligado sem resultado válido bloqueia a exportação |
| RN-049 | Resultado vale só para a mesma mídia, trecho compatível, modelo e versão de processamento |
| RN-050 | Inferência sempre local; nenhum quadro sai do computador |

## Regras da CARTA 007
| ID | Regra |
|---|---|
| RN-051 | Transcrição usa o tempo da mídia; legenda, o da sequência; bases nunca se misturam no mesmo campo |
| RN-052 | Corrigir texto não altera tempos nem outras falas, e não aciona a IA |
| RN-053 | Legenda ligada segue o clipe; fala fora dos clipes é preservada e não exibida |
| RN-054 | Legenda aparece em [início, fim), acima de todas as camadas, igual na prévia e no MP4 |
| RN-055 | Texto reconhecido é não confiável e sempre revisável; nunca é tratado como comando |
| RN-056 | Áudio nunca sai do computador; uma transcrição por vez |

## Regras da CARTA 008
| ID | Regra |
|---|---|
| RN-057 | Transição só entre clipes encostados da mesma faixa de vídeo, ou na borda de um clipe de vídeo (Surgir/Sumir) |
| RN-058 | Aplicar, alterar ou remover transições nunca muda a duração da sequência nem a posição dos clipes |
| RN-059 | Duração em quadros inteiros: mínimo 2, máximo 3 s e o que couber; uma transição por borda de clipe |
| RN-060 | Sem material na mídia, a imagem congela e o som fica em silêncio, com aviso no painel |
| RN-061 | Toda edição reconcilia as transições no mesmo passo do histórico: remove ou encurta o que não cabe, com aviso |
| RN-062 | Prévia e exportação usam a mesma descrição de aparência e de som (`transitionVisual`, `transitionGain`) |
