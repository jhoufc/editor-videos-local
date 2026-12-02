# Transcrição e legendas automáticas

Gera texto a partir da fala, localmente, e legendas editáveis no canvas (CARTA 007). Implementação: `src/domain/speech.ts`, `src/domain/speech-ops.ts`, `src/adapters/asr/whisper-ffmpeg.ts`, `src/main/transcription/`, `src/renderer/components/{TranscriptPanel,CaptionPanel,CaptionOverlay}.tsx`, `src/renderer/timeline/CaptionLane.tsx`. Testes: `tests/unit/speech.test.ts`, `tests/integration/captions-export.test.ts`, `tests/integration/transcription-real.test.ts`, `tests/e2e/captions.e2e.ts`.

## 1. Fluxo

Selecionar clipe → aba **Transcrição** → Transcrever → corrigir → Exportar JSON → Gerar legendas → editar no monitor e na faixa → salvar → exportar MP4.

A fonte é sempre o **áudio do clipe selecionado**. Não há mistura de faixas.

## 2. Motor e modelos

Filtro `whisper` do FFmpeg (whisper.cpp), sem Python nem binário novo. Exige FFmpeg com o filtro: a compilação *full* do gyan.dev tem; a *essentials* não.

| Candidato | Licença | Medido? | Resultado |
|---|---|---|---|
| **whisper.cpp small, via FFmpeg** | MIT (código); pesos Whisper MIT | Sim | Escolhido |
| faster-whisper base | MIT | Sim | WER de 4,8% a 8,1% na voz sintética |
| faster-whisper medium | MIT | Sim | WER 0% na voz sintética; exigiria Python no usuário |

OpenAI declara "code and model weights" sob MIT. Modelo: `ggml-small.bin` (487,6 MB), origem `huggingface.co/ggerganov/whisper.cpp`, SHA-256 `1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b`. O `npm install` o prepara em `models/`, fora do Git (D-094). O app não baixa nada.

## 3. Idiomas e limites

Português por padrão; inglês, espanhol e detecção automática disponíveis, **sem teste nesta etapa**.

Limite: **30 minutos por clipe**. A fila do filtro cobre o trecho inteiro, cerca de 115 MB de áudio nesse limite. Foram medidos até 10,5 minutos.

## 4. Timestamps

| Tempo | Onde |
|---|---|
| Trecho extraído | Só dentro do adaptador |
| Mídia original | `Transcript.segments[].startUs/endUs` |
| Sequência | `Caption.startUs/endUs` |

Conversão única: milissegundos do filtro × 1000 + entrada do clipe, em µs inteiros. A sequência usa as mesmas funções dos clipes, com aparo e velocidade. A transcrição é feita sobre a fala original, sem acelerar o áudio.

- Segmentos de até 42 caracteres (`max_len`): usa tempos de tokens do modelo. Sem isso, os tempos vinham em segundos cheios.
- **Sem timestamps por palavra**: o filtro não os expõe, e nada é inventado.
- Bordas que caem em silêncio (`silencedetect`, -35 dB, 0,35 s) são recuadas até a fala, sem perder mais da metade do trecho.
- Marcações não verbais como "[Música]" são descartadas.

## 5. Por que a fila longa

Com blocos de 10 s, o filtro corta o áudio às cegas e repete ou perde palavras nas emendas: WER de 5% a 16%. Com o trecho inteiro, 3,2%, sem sobreposição. Consequência: não há percentual real, e a interface só mostra o estado.

## 6. JSON (`schemaVersion: 1`)

```json
{
  "schemaVersion": 1,
  "timeBase": "media",
  "timeUnit": "microseconds",
  "source": { "mediaId": "…", "mediaName": "video.mp4", "language": "pt", "model": "whisper-small-ggml", "rangeStartUs": 0, "rangeEndUs": 100000000 },
  "createdAt": "…",
  "updatedAt": "…",
  "text": "…",
  "segments": [{ "id": "…", "startUs": 0, "endUs": 3640000, "text": "…", "edited": false }],
  "timeline": [{ "segmentId": "…", "startUs": 0, "endUs": 3640000 }]
}
```

`segments` estão sempre no tempo da mídia; `timeline` é o mapeamento separado para a sequência atual e omite trechos fora de clipes. Só o nome do arquivo, nunca o caminho. Conteúdo refeito no processo principal a partir do projeto validado, com destino pelo diálogo nativo e escrita atômica. Mídias e arquivos do projeto são recusados como destino.

## 7. Edição da transcrição

Corrige texto sem alterar tempos nem outras falas. Unir trechos cobre os dois intervalos. Texto vazio é recusado. Transcrever de novo pede confirmação se houver correções. Dividir um trecho não foi implementado.

## 8. Legendas

Entidade própria no projeto: texto, início, fim, vínculo, estilo e visibilidade. Depois de criadas, são independentes do segmento.

Geração, com hipóteses ajustáveis: até 2 linhas; caracteres por linha conforme largura do canvas e fonte; junta trechos seguidos até 300 ms de pausa, até 6 s, sem atravessar fim de frase; duração mínima de 0,7 s, ocupando só a pausa seguinte. Texto longo é dividido por palavras com tempo proporcional aos caracteres, uma aproximação de exibição.

## 9. Vínculo com clipes

O vínculo guarda o trecho da mídia, e o tempo na sequência deriva dele. Um único ponto, `reconcileCaptions` no reducer, roda em toda edição.

| Operação | Efeito na legenda ligada |
|---|---|
| Mover clipe | Acompanha |
| Mudar velocidade | Reajusta |
| Aparar | Limita à borda |
| Dividir | Fica no lado da sua fala |
| Remover, ou cortar toda a fala | Preservada e marcada; não aparece nem exporta |
| Reordenar faixas | Sem efeito |

Mover a legenda para fora do clipe a torna independente. Sem deriva: o trecho de origem nunca é alterado pela sincronia.

## 10. Timeline e canvas

Faixa própria de legendas, âmbar, acima das faixas: selecionar, mover, aparar, dividir (S) e excluir, com histórico. Sobreposição entre legendas é permitida.

No monitor, pausado: clicar seleciona, e isso limpa a seleção do clipe. Arrastar move, cantos mudam o tamanho, duplo clique edita o texto (Ctrl+Enter confirma, Esc cancela). A camada de legendas fica acima da caixa do clipe, então a legenda tem prioridade. Usa as guias e o encaixe da CARTA 005.4; Alt desliga. Coordenadas são frações do canvas e pixels lógicos.

## 11. Estilos

Padrão do projeto em `captionStyle`; cada legenda guarda só o que sobrescreve. Mudar o padrão não altera o que foi personalizado. "Restaurar padrão" limpa os ajustes; "Usar como estilo padrão" promove o visual.

Fontes: Arial, Verdana, Tahoma, Segoe UI, Georgia, Impact, do sistema e não distribuídas. Fonte ausente bloqueia a exportação com orientação.

## 12. Fidelidade

`captionGeometry` calcula âncora e linha de base para os dois lados: SVG na prévia e `drawtext` com `y_align=baseline` na exportação. Quebras de linha são explícitas: nenhum lado quebra sozinho. Os dois usam o mesmo arquivo de fonte; só os motores de texto diferem.

## 13. Exportação

`drawtext` encadeado depois da composição, acima de todas as camadas. O texto vai para arquivos temporários com `expansion=none`: nunca entra no filtro. Intervalo igual ao da prévia: início inclusivo, fim exclusivo.

## 14. Histórico e persistência

Schema 6: `transcripts`, `captions`, `captionStyle`. Migração 5→6 sem legendas e com estilo derivado do formato. Cada arraste é uma entrada. Dados ficam no arquivo do projeto, sem objetos da biblioteca de IA.

## 15. Segurança

Sem rede no app, sem shell, modelo conferido por hash, mídia autorizada, processo único controlado pelo principal, prioridade baixa e temporário sempre removido. Texto é não confiável: exibido como texto, gravado em arquivo e validado ao abrir. Transcrições não entram em logs. Sem nova permissão no Electron.

## 16. Testes

| Camada | Comprova |
|---|---|
| Unitário | Transcrição, JSON, Unicode, geração, sincronia, estilos, migração, adaptador |
| Integração, MP4 real | Presença e ausência por quadro, posição em 16:9, 9:16 e 1:1, alinhamento, linhas, cor, contorno, acentos, camadas |
| Integração, IA real | Voz conhecida, trecho, cancelamento, fala humana; roda com `CLARO_TEST_ASR_MODEL` e `CLARO_TEST_ASR_VIDEO` |
| E2E (`captions.e2e.ts`) | **Escrito e não executado**, por decisão do usuário de não abrir o app nos testes da IA |

## 17. Precisão observada

Voz sintética Maria (pt-BR), texto conhecido. **Não representa sotaque, ruído real nem fala natural.**

| Cenário | WER |
|---|---|
| Clara, rápida, pausas e ruído, 5 frases, small | 3,2% (mesmo erro: "maçãs") |
| Texto de 3 frases, small | 0% |

Fala humana real, 100,8 s, celular: sem texto de referência, **WER não calculado**. Erros visíveis: "Alice Cerce" (alicerce), "bill" (bio), "prontes" (prompts).

## 18. Desempenho

Ryzen 5 5600G, 15,3 GB, só CPU.

| Medição | Valor |
|---|---|
| Fala humana, 100,8 s | 27 s (3,7× o tempo real) |
| Voz sintética, 627 s | 139 s (4,5×) |
| Pico de memória do FFmpeg | 836 MB |
| Exportar 100 s, 9:16, sem legendas | 38,2 s |
| Com 43 legendas | 39,1 s |
| Com 400 legendas (800 filtros) | 41,1 s |

O modelo só fica em memória durante a transcrição. Os dados ocupam poucos KB no projeto. Sem GPU (`use_gpu=false`).

## 19. Limitações

- A interface não foi aberta pela IA: painel, faixa, edição no canvas e comparação com a prévia estão pendentes (P-054).
- Comparação prévia × MP4 só pela geometria comum.
- Sem karaokê, tradução, locutores, SRT ou VTT.
- Sem dividir trecho da transcrição.
- Só Windows: as fontes são procuradas em `%WINDIR%\Fonts`.
- O whisper.cpp não abre modelo em caminho com acentos; o processo roda na pasta do modelo para evitar isso.

## 20. Textos livres e modelos (D-098)

Botão **+ Texto** na barra de edição abre os modelos. O texto entra no playhead, por 3 s, centralizado e selecionado. Duplo clique no monitor edita; arrastar e os cantos ajustam posição e tamanho, como nas legendas. Faixa própria, "Textos", roxa, acima da de legendas, e os textos ficam por cima das legendas na imagem.

| Modelo | Visual |
|---|---|
| Título clássico | Arial Black branco, contorno preto |
| Destaque amarelo | Impact amarelo, contorno preto e sombra |
| Caixa preta | Arial Negrito sobre caixa preta 75% |
| Faixa colorida | Segoe UI Negrito sobre caixa vermelha |
| Contorno vazado | Arial Black só contorno |
| Clássico serifado | Georgia com sombra |
| Máquina de escrever | Courier New escuro sobre caixa branca |

Diferenças para legendas: estilo completo e próprio (não herda o padrão), sem vínculo com clipes, sem "Restaurar padrão". O painel permite aplicar outro modelo mantendo texto, tempo e posição.

Efeitos, iguais nos dois tipos:

- **Preencher as letras**: desligado, sobra só o contorno. Na exportação, o anel é recortado por máscara (contorno branco e miolo preto sobre preto, depois `alphamerge`), porque o `drawtext` com preenchimento transparente pinta a letra inteira na cor do contorno (testado). Na prévia, máscara SVG equivalente: anel só por fora da letra.
- **Fundo**: caixa por linha, com cor, opacidade e margem. Largura de avanço do texto e altura da tinta das letras, como o `drawtext` desenha; a prévia mede com Canvas 2D.
- **Sombra**: cópia preta a 60%, deslocada 5% da fonte, sem desfoque. Não se aplica a texto só contorno.

Fontes: Arial, Arial Negrito, Arial Black, Verdana, Verdana Negrito, Tahoma, Segoe UI, Segoe UI Negrito, Trebuchet, Georgia, Times New Roman, Courier New, Comic Sans e Impact, todas do Windows, não distribuídas. Schema 7: `kind` em cada texto e efeitos no estilo; migração 6→7 marca os textos antigos como legenda, com efeitos desligados.

Medido no MP4: anel com miolo vazio, caixa com margem de ±8 px, sombra deslocada para baixo e para a direita, e os 7 modelos exportados sem erro. A prévia não foi vista no app (P-060).
