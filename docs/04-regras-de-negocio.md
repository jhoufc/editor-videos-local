# Regras de negócio — L do CLARO
| ID | Regra, condição, resultado e exceção | Risco |
|---|---|---|
| RN-001 | Editor só modifica dados do projeto; qualquer operação preserva o arquivo fonte. Atores: editor. Validar hashes nos testes. | R-001 |
| RN-002 | Todo clipe referencia uma mídia importada e uma faixa de tipo compatível; referência ausente vira estado indisponível, nunca remoção silenciosa. | R-002 |
| RN-003 | `sourceIn >= 0`, `sourceOut > sourceIn` e `sourceOut <= media.duration`; duração de timeline = `(sourceOut-sourceIn)/speed`. | R-003 |
| RN-004 | Velocidade é finita entre 0,5 e 2,0; mudança preserva sourceIn e sourceOut e recalcula duração; rejeitar zero/NaN. | R-003 |
| RN-005 | Posição na timeline é >=0, em unidade temporal inteira (microssegundos); permitir lacunas e sobreposição em faixas distintas; proibir sobreposição na mesma faixa no MVP. | R-003 |
| RN-006 | Em mesma posição de tempo, vídeo da faixa superior cobre o inferior; áudio de faixas ativas é misturado e limitado. Ausência de vídeo vira fundo preto. | R-004 |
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
| RN-018 | Composição: faixa de vídeo de maior `order` cobre as inferiores; lacuna deixa ver a de baixo; nenhuma → preto; mídia ausente na camada visível é opaca (D-026, D-027). | R-004 |
| RN-019 | Mover entre faixas é uma transação única: tipo compatível, sem colisão no destino, ID/duração/origem preservados; inválido não altera o projeto (D-032). | R-003 |
| RN-020 | Miniaturas são derivadas, em cache temporário, nunca persistidas no projeto e nunca escrevem na mídia original (D-030). | R-001, R-011 |
