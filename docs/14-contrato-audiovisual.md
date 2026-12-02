# Contrato audiovisual

Regras semânticas que **toda** interpretação da timeline deve seguir: a prévia (implementada, CARTA 004) e a exportação futura (CARTA 005). Motores diferentes podem produzir pixels/amostras decodificados ligeiramente diferentes; o que deve ser igual é **o que** é exibido e ouvido em cada instante, com que trecho de mídia, ganho e velocidade.

Implementação de referência: `src/domain/preview.ts` (`resolvePreview`, `resolveAudioSources`, `describeInstant`), `src/domain/edit.ts`, `src/domain/project.ts`. Testes: `tests/unit/speed-audio.test.ts`, `tests/unit/multitrack.test.ts`.

## 1. Tempo do projeto

- Unidade canônica: microssegundos inteiros (µs). Nenhum cálculo persiste ponto flutuante de tempo.
- Grade de quadros do projeto: `fps` racional (padrão 30/1). O quadro `n` começa em `round(n × 1e6 × den / num)` µs.
- Pontos de edição (início do clipe, divisão, aparo, navegação) são alinhados à grade antes de chegar ao domínio (D-012). O **fim** de um clipe pode não cair na grade quando a duração da mídia ou a velocidade não forem múltiplas do quadro.
- Duração da sequência = maior fim de clipe entre todas as faixas (vídeo e áudio).

## 2. Intervalos dos clipes

- Um clipe ocupa `[início, fim)` na timeline: início inclusivo, fim exclusivo.
- Clipe que começa exatamente onde outro termina, na mesma faixa: no instante da borda vale o que **começa**.
- Na mesma faixa não há sobreposição (RN-005). Entre faixas diferentes é permitida.
- Lacunas são permitidas e intencionais.

## 3. Velocidade e mapeamento temporal

- `speed` ∈ [0,5; 2], finita (RN-004). Presets da interface: 0,5 · 0,75 · 1 · 1,25 · 1,5 · 2.
- **Duração na timeline** = `round((sourceOut − sourceIn) / speed)` µs (arredondamento ao µs mais próximo, metade para cima). Alterar a velocidade preserva `sourceIn`, `sourceOut` e o início; o fim muda; vizinhos não se movem (sem ripple); colisão rejeita a operação inteira (D-034).
- **Timeline → mídia**: para `t` em `[início, fim)`, `fonte(t) = sourceIn + round((t − início) × speed)`, limitado a `[sourceIn, sourceOut − 1]`. Nunca se lê mídia fora do trecho editado.
- O áudio de um clipe usa **o mesmo** mapeamento e a mesma velocidade da imagem.
- Altura tonal: a prévia preserva o tom (`preservesPitch`, verificado: tom de 330 Hz a 2x medido em 328 Hz; sem preservação, 662 Hz). A exportação deve usar estiramento temporal que preserve o tom (ex.: `atempo` do FFmpeg, que aceita 0,5–2,0).

## 4. Faixas e composição visual

- `Track.order` é única no projeto. Entre faixas de vídeo, **maior `order` = camada superior** (D-026). Padrão: Vídeo 2 sobre Vídeo 1.
- Em cada instante, todas as faixas de vídeo não ocultas com clipe ativo formam camadas, pintadas de baixo para cima (D-078, `docs/19`).
- Lacuna na camada de cima deixa ver a de baixo; nenhuma camada → **preto**.
- Cada clipe cobre só os pixels da própria imagem, com opacidade de 100%. Fora dela, inclusive nas barras de encaixe, aparece a camada de baixo; sem nenhuma, preto.
- Saída nas dimensões do projeto, com proporção preservada (RN-012); sem upscale como "melhoria".
- Enquadramento: `Clip.transform` (escala uniforme e posição em pixels lógicos) vale igual na prévia e na exportação; o padrão reproduz o encaixe acima. Definição em `docs/17`.
- Mídia ausente não vira camada: se for a superior, a prévia mostra "Mídia ausente" sobre as de baixo; a exportação deve **bloquear** (RN-011), nunca omitir silenciosamente.

## 5. Fontes de áudio e áudio encoberto

- Composição sonora é **independente** da visual (D-035).
- Em cada instante, cada faixa (vídeo **ou** áudio) contribui com no máximo uma fonte: o clipe ativo cuja mídia tem áudio e está pronta.
- O áudio de um vídeo **encoberto** por outra camada continua soando.
- Nenhuma mídia é reproduzida duas vezes: na prévia o `<video>` é mudo e o som vem de uma voz por faixa; a exportação deve mixar exatamente as fontes de `resolveAudioSources`.

## 6. Volume, mute e ganho

- `Track.volume`: ganho **linear** em [0; 2] (0% a 200%), padrão 1 (schema 2, D-036).
- `Track.muted`: silencia o **áudio** da faixa (em faixas de vídeo, a imagem continua).
- Ganho efetivo da fonte = `muted ? 0 : volume`. Sem automação (fora do escopo).

## 7. Mixagem e proteção de pico

Cadeia (D-037):

1. Soma das fontes, cada uma multiplicada pelo ganho efetivo da faixa (sem atenuação fixa da soma, sem normalização).
2. **Limitador**: compressor com limiar −3 dBFS, joelho 0 dB, razão 20:1, ataque 2 ms, release 150 ms. Abaixo do limiar o ganho é 1.
3. **Compensação de makeup**: o compressor do Chromium aplica ganho automático (medido: +1,71 dB); é anulado por um ganho fixo de 1 / 1,2176, para não normalizar sinais fracos.
4. **Clipper suave de segurança**: identidade até |x| = 0,9; acima, saturação tanh que nunca alcança 0,98. Só atua no que escapar do ataque do limitador.

Medições no app (tons conhecidos, prévia real):

| Caso | Pico da soma | Pico da saída | Redução do limitador |
|---|---|---|---|
| 1 fonte de 0,5 | 0,500 | 0,500 | ≈ 0 dB |
| 4 fontes (0,5 + 0,25 + 0,9 + 0,9) | 2,0–2,3 | 0,83–0,87 | ≈ −8 a −9 dB |

Sem clipping digital (≥ 1,0) na saída nos cenários testados. Isso **não** é garantia de ausência absoluta de distorção: picos muito rápidos acima de 0,9 são arredondados pelo clipper. A exportação deve aplicar uma proteção equivalente (ex.: `alimiter` no FFmpeg, com teto abaixo de 0 dBFS) e documentar diferenças.

## 8. Sincronização (prévia)

- Relógio da prévia: tempo do `<video>` da camada superior (convertido pela velocidade); em lacunas, relógio de parede (D-039, D-080). Camadas inferiores seguem como escravas, com a política das vozes de áudio.
- Vozes de áudio escravas: desvio > 40 ms → ajuste de taxa de até ±4%; > 200 ms → seek, no máximo um a cada 800 ms por voz.
- Medido (E2E): a 2x, desvio máximo da voz ≈ 80–115 ms em tempo de mídia (≈ 40–57 ms de sequência); vídeo ≤ 42 ms; após seek, ≤ 111 ms de mídia. A prévia **não** é quadro-exata; a exportação deve ser determinística por amostra/quadro e não herdar essas tolerâncias.
- Cortes: troca de clipe exige seek; atraso medido de 30–58 ms por corte (mesma mídia ou mídia diferente). Não é gapless (P-012).

## 9. Mídia ausente ou ilegível

- Ausente ao abrir: clipes preservados e marcados; prévia mostra "Mídia ausente"; **religação** exige substituto do mesmo tipo, com duração ≥ maior `sourceOut` usado e com áudio se o original tinha (D-038).
- Erros de decodificação são diferenciados (codec não suportado, falha de decodificação, leitura/permissão) e aparecem no monitor (vídeo) ou no cabeçalho da faixa (áudio), nunca como silêncio mudo sem aviso.
- Exportação: qualquer clipe com mídia ausente, inválida ou fora da duração bloqueia a exportação com erro explícito (RN-011).

## 10. Exportação (implementada na CARTA 005)

Detalhes em `docs/15-exportacao-e-renderizacao.md`. Regras adicionais definidas para a exportação:

- **Quadros de saída**: instantes viram o quadro mais próximo (`nearestFrame`); total = `nearestFrame(duração)`; cada fatia começa no quadro mais próximo do seu início e usa a origem medida no início desse quadro (D-044).
- **Amostras**: 48 kHz; instantes → amostra mais próxima; total = `round(duração × 48 000 / 1e6)`.
- **Proteção de pico**: `alimiter` com teto 0,708 (−3 dBFS), sem auto-nível e com latência compensada (D-045) — equivalente funcional, não idêntico, ao compressor da prévia.
- **Mute**: faixa muda não gera fonte na exportação (na prévia toca com ganho 0) — mesmo resultado audível.

Checklist original (todos atendidos e testados):

- Mesmas camadas por instante (seção 4) e preto onde não há conteúdo.
- Mesmo mapeamento timeline → mídia e mesma velocidade para imagem e som (seção 3).
- Mesmas fontes sonoras, ganhos e mutes (seções 5–6), sem duplicar o áudio embutido.
- Proteção de pico equivalente (seção 7), sem normalização automática.
- Duração final = duração da sequência, tolerância de 1 quadro (CA-008).
- Bloqueio explícito com mídia ausente/inválida (seção 9).

## Faixas ocultas e formato (CARTA 005.3)
- Faixa de vídeo oculta não contribui com imagem; a próxima visível decide o quadro. Continua sendo fonte de áudio, salvo se estiver muda, e conta na duração da sequência.
- A saída usa as dimensões do projeto (padrão 1920×1080), sem deformar a imagem. Detalhes em `docs/18`.

## Remoção de fundo (CARTA 006)
Efeito ativo troca a imagem do clipe pelo resultado com alfa, mantendo geometria, ordem, velocidade e áudio. O instante no resultado é `origem − início do trecho processado`. Detalhes em `docs/20`.

## Legendas (CARTA 007)
Legenda aparece em [início, fim) da sequência, acima de todas as camadas, com a mesma geometria na prévia e no MP4. Transcrição usa o tempo da mídia e acompanha aparo e velocidade pelo mesmo mapeamento dos clipes. Detalhes em `docs/21`.

## Transições (CARTA 008)
Numa janela de transição, a faixa mostra os dois lados (A além da saída, B antes da entrada, pelas alças da mídia) com a aparência de `transitionVisual(p)`, somados com alfa pré-multiplicado e compostos sobre as faixas de baixo. O som de cada lado recebe a rampa de potência constante de `transitionGain(p)`, multiplicada pelo ganho da faixa. Sem material: imagem parada, som em silêncio. A duração da sequência não muda. Detalhes em `docs/22`.
