# Remoção automática de fundo com IA

Recorta pessoas em trechos de até 60 s, localmente, e revela as camadas de baixo (CARTA 006). Implementação: `src/domain/matte.ts`, `src/domain/background-removal.ts`, `src/main/matting/`, `src/renderer/components/MatteDialog.tsx`. Testes: `tests/unit/matte.test.ts`, `tests/integration/matte-service.test.ts`, `tests/integration/matte-real.test.ts`, `tests/e2e/matte.e2e.ts`.

## 1. Objetivo e casos suportados

Destacar **pessoas** em vídeo, sem chroma key e sem serviço remoto. Não é remoção universal de objetos. O modelo não separa sujeitos: pessoas detectadas tendem a ser mantidas juntas, sem escolha individual. Não há editor de máscara.

## 2. Limite de 60 segundos

`matteEligibility` roda na interface e de novo no processo principal. Valem ao mesmo tempo, com limite inclusivo:

- trecho usado da mídia ≤ 60 s;
- duração na timeline ≤ 60 s, considerando a velocidade;
- no máximo 3600 quadros.

Assim, 90 s a 2x e 40 s a 0,5x são recusados. Só o trecho é decodificado: um vídeo de 20 min com clipe de 30 s processa 30 s. Nada é cortado automaticamente.

## 3. Modelos avaliados

Licenças lidas nas páginas oficiais em 2026-11-06.

| Modelo | Código | Pesos | Memória entre quadros | Situação |
|---|---|---|---|---|
| **RVM MobileNetV3** | GPL-3.0 | No mesmo repositório, sem licença separada | Sim | **Escolhido** |
| MODNet | Apache-2.0 | Mesma licença; Google Drive, sem ONNX oficial | Não | Não testado: exigiria PyTorch para converter |
| BiRefNet | MIT | Licença dos pesos não informada | Não | Não testado: padrão 1024×1024, por quadro |
| MatAnyone | NTU S-Lab, não comercial | Mesma restrição | Sim | Excluído por licença |
| SAM 2 | Apache-2.0 | Apache-2.0 | Sim | Excluído: segmentação, sem ONNX listado |

**Só o RVM foi executado.** Não houve comparação entre modelos com a mesma mídia.

## 4. Licenças

O CLARO Cut adotou GPL-3.0-only por decisão do usuário (D-086), em razão do RVM. Isso não é parecer jurídico. Dependências novas: `onnxruntime-node` 1.31.1 (MIT). Os pesos não são versionados nem embutidos.

## 5. Instalação dos pesos

O `npm install` roda `scripts/setup-model.mjs`, que baixa o arquivo para `models/` (fora do Git) e confere o hash (D-090). O aplicativo em si **não tem código de rede**.

- Arquivo: `rvm_mobilenetv3_fp32.onnx` (14,98 MB)
- Origem: release v1.0.0 de `PeterL1n/RobustVideoMatting`
- SHA-256: `88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828`

Sem rede, a instalação do projeto não falha: rode `npm run setup:model` depois, ou use "Localizar modelo…" no diálogo, que copia para `userData/models`. Só o arquivo com esse hash é aceito em qualquer caminho. `CLARO_SKIP_MODEL=1` pula o download. A release não publica hash: o valor foi calculado no download de 2026-11-06 e fixa o arquivo a partir daí.

## 6. Arquitetura

| Parte | Papel |
|---|---|
| Interface | Pede, mostra estado, liga e desliga |
| Processo principal | Revalida projeto e mídia, confere modelo, controla tarefa e cache |
| Worker (`matte-worker.ts`) | Processo Node separado, com prioridade baixa e metade dos threads |
| Domínio | Efeito e limites, sem conhecer o modelo |
| Compositor | Prévia e FFmpeg leem o mesmo resultado |

Comunicação por stdin/stdout em JSON, sem HTTP. Uma tarefa por vez. Estados: `idle`, `validating`, `preparing`, `processing`, `finalizing`, `completed`, `failed`, `canceled`.

## 7. Inferência e alfa

FFmpeg decodifica o trecho em RGB → RVM produz alfa contínuo, mantendo estado recorrente entre quadros → FFmpeg codifica VP9 com alfa (`crf 20`, 1 quadro-chave por segundo).

- A cor é a do quadro original. O primeiro plano estimado pelo modelo foi comparado sobre branco, sem diferença visível, e não é usado.
- Resolução interna: lado maior de 512 px. **Sem pós-processamento:** nenhuma técnica demonstrou melhora nos testes.
- Espera ativa do ONNX Runtime desligada: ela disputava CPU com o codificador e deixava o processo 2,4× mais lento.

## 8. Quadros e tempo

O resultado é CFR, na taxa da mídia arredondada (limite de 60 fps); VFR passa pelo filtro `fps`. O quadro `i` corresponde a `início do trecho + i / fps`. Prévia e exportação convertem o instante pela mesma regra, com velocidade e aparo normais. O tamanho é o de exibição, com rotação e SAR, limitado a 1920 px no lado maior.

## 9. Cache

`userData/matte-cache/<id>/` guarda `cutout.webm` e `manifest.json`.

- **Identidade:** SHA-256 de amostra de conteúdo da mídia, trecho, fps, tamanho, resolução interna, hash do modelo e versão do processamento. Nome de arquivo não entra.
- **Publicação atômica:** escreve em `.tmp-*` e renomeia. Sobras são removidas ao iniciar.
- **Validação:** manifesto, identidade, tamanho e hash, a cada resolução.
- **Limite:** 2 GB, removendo os usados há mais tempo.

Mover, mudar de faixa, volume, mute, escala, posição e velocidade não invalidam. Cortar por dentro reaproveita; ampliar além do trecho marca como desatualizado e o efeito deixa de valer, com aviso.

## 10. Persistência

Schema 5: `Clip.matte` guarda `enabled`, `resultId`, `modelId`, `pipelineVersion` e o trecho. Sem pixels, progresso ou PID. Migração 4→5: `matte: null`. Dividir preserva o efeito nos dois lados. O projeto em outro computador pede novo processamento, porque o cache é local.

## 11. Prévia

O efeito ativo troca a fonte da superfície do monitor pelo resultado e desconta o início do trecho no tempo. Chromium reproduz VP9 com alfa em `<video>`, então a transparência funciona em movimento e sobre as camadas de baixo. Escala, posição e ordem não mudam. Resultado inválido mostra erro, em vez do original como se fosse o efeito.

**Não verificado no app real:** testes usam elementos simulados (P-049).

## 12. Exportação

A fatia lê o resultado com `-c:v libvpx-vp9`, porque o decodificador nativo descarta o alfa, e aplica `overlay` sobre as camadas de baixo. Antes de renderizar, confere hash, identidade, modelo, versão e integridade. Efeito ligado com resultado ausente, inválido ou desatualizado bloqueia a exportação. O áudio continua vindo da mídia original. Exige FFmpeg com `libvpx-vp9`.

## 13. Segurança

Sem rede no app, sem shell, argumentos próprios para o worker, mídia só se autorizada, pesos conferidos por hash, temporários dentro do perfil do app. CSP, sandbox e isolamento de contexto não mudaram. O worker não recebe o projeto. Dependência `onnxruntime-node` traz `adm-zip` e `global-agent`, usados pelo instalador do pacote; só `onnxruntime-node` é carregado pelo worker.

## 14. Desempenho

Ryzen 5 5600G (6 núcleos), 15,3 GB, sem GPU dedicada, só CPU. Vídeo real 576×1024, H.264, celular em pé.

| Medição | Valor |
|---|---|
| Carregar o modelo (Python, ONNX Runtime 1.23) | 0,15 s |
| Inferência (Python, sem codificar) | 89 ms/quadro |
| 6 s, ponta a ponta | 21,8 s |
| 47,2 s (1417 quadros), ponta a ponta | 168 s, 8,4 quadros/s |
| Resultado de 47,2 s | 12,4 MB |
| Pico de memória | ~0,6 GB no maior processo Node; ~0,4 GB nos FFmpeg |
| Repetir com cache | 0,22 s |
| 1080p com ruído (Python, só inferência) | 127 ms/quadro |

Não é promessa para outros computadores. 60 s em 1080p não foram medidos de ponta a ponta. Uso de GPU: não há aceleração.

## 15. Testes e qualidade

Avaliação em **um único vídeo real**, cedido pelo usuário, sem máscara de referência: não há erro de alfa contra verdade conhecida. A amostra é uma pessoa quase parada, com cabeça e mão se movendo, fundo escuro de tijolos, dentro de casa.

| Critério | Resultado |
|---|---|
| Sujeito perdido | Não, nas amostras nem pela área: 57,7% a 66,7% de área opaca em 1417 quadros |
| Variação entre quadros | Média 0,18%; máxima 1,6%, no primeiro quadro |
| Salto máximo de área | 0,7% |
| Alfa graduado | 6,6% de pixels parciais no trecho de teste |
| 512 px x 1024 px internos | 1024 px gerou furos na camiseta e pontos no fundo; ficou o de 512 px |
| 384 px internos | Estabilidade parecida; não foi inspecionado visualmente |

**Defeitos observados, não corrigidos:**

- Vazamento semitransparente no ombro direito, onde a camiseta escura encontra o fundo escuro. Aparece no MP4 sobre verde.
- "Fumaça" ao redor do cabelo, escuro sobre fundo escuro, variando entre quadros.
- Pequenos furos perto da caneta e da mão em alguns quadros.

Sem teste real: fundo claro, cabelo fino, cor igual à da roupa, mudança de luz, movimento rápido, entrada e saída de quadro, mais de uma pessoa. Fundo preto, branco, verde e magenta foram inspecionados em amostras do modelo; outro vídeo em movimento, só por regra de composição.

Testes reais rodam com `CLARO_TEST_MATTE_MODEL` e `CLARO_TEST_MATTE_VIDEO`. Sem elas, são pulados. E2E escrito e não executado.

## 16. Limitações

- Recurso **experimental** até a conferência no app e testes com mais vídeos.
- Sem GPU e sem escolha de qualidade.
- A cor da borda vem do quadro original, então pode restar halo do cenário.
- Mudar a mídia exige reprocessar; o cache não acompanha o projeto.
- A ação fica no painel de propriedades, não em menu de clique direito.
- Exportação composta decodifica também o que estiver coberto (D-082).

## 17. Outros modelos

`setup-model.mjs` também prepara o modelo de fala (`docs/21`).
