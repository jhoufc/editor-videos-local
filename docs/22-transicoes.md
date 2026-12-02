# Transições entre clipes (CARTA 008)

Ampliação de escopo pedida pelo usuário em 2026-12-01 e aprovada com as decisões D-100 e D-101 em 2026-12-02. Código: `src/domain/transitions.ts` (modelo, regras, aparência e som), `src/domain/render-plan.ts` e `src/adapters/ffmpeg/render-command.ts` (exportação), `src/domain/preview.ts` e `src/renderer/playback/playback-controller.ts` (prévia), `src/renderer/timeline/TransitionMarks.tsx` e `src/renderer/components/TransitionsPanel.tsx` (interface).

## Modelo (D-100, D-104)

```ts
interface Transition {
  id: string; // uuid
  kind: 'dissolve' | 'dip-black' | 'dip-white' | 'wipe-left' | 'wipe-right'
      | 'slide-left' | 'slide-right' | 'fade-in' | 'fade-out';
  durationUs: number; // sempre um número inteiro de quadros do projeto
  fromClipId: string | null; // clipe que sai
  toClipId: string | null;   // clipe que entra
}
```

- Entre clipes: `fromClipId` e `toClipId` preenchidos. Surgir (`fade-in`): só `toClipId`. Sumir (`fade-out`): só `fromClipId`.
- A faixa não é gravada: é sempre a dos clipes.
- `Project.transitions` existe a partir do schema 8 (migração 7→8: lista vazia).

## Tempo

- **A transição não muda a duração da sequência nem a posição de nenhum clipe.**
- Janela de `n` quadros (`n = round(duração × fps)`, mínimo 2). Entre clipes, ela é centrada no corte: `floor(n/2)` quadros antes e `ceil(n/2)` depois. Surgir começa no início do clipe; Sumir termina no fim.
- Progresso no instante `t`: `p = (t − início) / (fim − início)`. No quadro `i` da janela, `p = i / n`, exatamente o que o FFmpeg usa.
- Durante a janela, o clipe que sai continua **além da saída** e o que entra começa **antes da entrada**, lendo material da mídia original ("alças"). O instante na mídia é `entrada + round((t − início do clipe) × velocidade)`, sem limitar ao trecho editado.
- Material disponível: o arquivo inteiro, ou o trecho processado quando o clipe tem remoção de fundo ativa. Sem material, a **imagem fica parada** no quadro disponível mais próximo e o **som fica em silêncio**. O painel mostra por quanto tempo isso acontece.

## Regras (RN-057 a RN-062)

| Regra | Conteúdo |
|---|---|
| Elegibilidade | Mesma faixa **de vídeo**; clipes encostados (fim de A e início de B no mesmo quadro de saída) |
| Duração | Padrão 0,5 s; mínimo 2 quadros; máximo 3 s e o que couber nos clipes |
| Bordas | Cada borda de clipe tem no máximo uma transição. As janelas das duas bordas de um clipe não se sobrepõem |
| Substituição | Aplicar numa borda ocupada troca o efeito; mantém id e duração se a categoria (entre clipes × borda) for a mesma |
| Bloqueio | Faixa bloqueada recusa aplicar, alterar e remover |
| Reconciliação | Ver abaixo |

### Reconciliação (`reconcileTransitions`)

Função pura aplicada no reducer, junto de `reconcileCaptions`, **no mesmo passo do histórico** da edição que a provocou (desfazer restaura tudo junto):

1. **Divisão:** a borda final do clipe original passa à parte direita (ID novo, mesmo fim).
2. Clipe ausente, em faixas diferentes, fora de vídeo ou afastado → transição removida.
3. Duração que não cabe mais → reduzida ao máximo; abaixo de 2 quadros → removida.
4. Duas transições na mesma borda → fica a primeira.

Ela nunca aumenta durações, por isso é idempotente. Mudar o FPS realinha a duração aos novos quadros. Quando há remoção ou redução, o App mostra um aviso ("1 transição foi removida para caber nos clipes."). Ao abrir um projeto, transições malformadas ou inválidas são descartadas e contadas (`droppedTransitions`), e o projeto abre normalmente.

## Aparência: fonte única (R5, D-102)

`transitionVisual(kind, p)` devolve, para cada lado, opacidade, faixa horizontal visível `[clipLeft, clipRight)` e deslocamento `shiftX` (frações da largura do canvas), além de uma cor sólida opcional. Os lados e a cor **se somam com alfa pré-multiplicado**. O resultado da faixa é composto sobre as faixas de baixo como qualquer camada.

| Efeito | p | De (A) | Para (B) | Cor |
|---|---|---|---|---|
| Dissolver | — | opacidade 1−p | opacidade p | — |
| Escurecer/Clarear | p < ½ | 1−2p | — | preto/branco 2p |
| | p ≥ ½ | — | 2p−1 | 2−2p |
| Cortina ← | — | x < (1−p)·W | x ≥ (1−p)·W | — |
| Cortina → | — | x ≥ p·W | x < p·W | — |
| Deslizar ← | — | desloca −p·W | desloca (1−p)·W | — |
| Deslizar → | — | desloca p·W | desloca (p−1)·W | — |
| Surgir | — | — | opacidade p | — |
| Sumir | — | opacidade 1−p | — | — |

Surgir e Sumir agem na opacidade da camada: o resultado vem "do preto" só quando não há nada abaixo. Cada lado mantém o próprio enquadramento (escala e posição); recortes e deslocamentos valem no canvas.

### Exportação

Cada lado vai para um canvas transparente do tamanho do projeto (`overlay` na posição do enquadramento), lido para a **janela inteira**. O primeiro quadro é repetido por `tpad start` quando falta material antes; o último, por `tpad stop`. As fatias do plano são cortadas nas bordas das janelas, e cada fatia recorta a janela com `trim`.

- Dissolver e cortinas: `premultiply` → `xfade` (`fade`, `wipeleft`, `wiperight`) → `unpremultiply`.
- Escurecer/Clarear: dois estágios de `xfade=fade` com a cor, numa **base de tempo de meio quadro**, para o meio ser exato também com `n` ímpar.
- Deslizar: `overlay` com `x` calculado pelo **tempo do quadro** (`t × fps / n`). O `xfade=slideleft` deixava um pixel inválido no primeiro quadro, e o `n` do `overlay` começa em 1 (medido no FFmpeg 8.1.2).
- Surgir/Sumir: `fade=alpha=1` (α = i/n e 1 − i/n, conferido).
- O efeito vem de uma lista fechada; duração e posições são números formatados pelo adaptador. Nenhum texto da interface entra no filtro.

### Prévia

Cada faixa de vídeo tem um grupo isolado (`isolation: isolate`) com dois `<video>` em invólucros do tamanho do canvas e uma camada de cor. Numa transição, o controlador aplica `transitionVisual` aos invólucros (`opacity`, `clip-path: inset`, `translateX`) com `mix-blend-mode: plus-lighter`, que faz a mesma soma pré-multiplicada. O estilo é atualizado a cada quadro de interface.

- Afinidade de slots: quem já mostra o clipe continua com ele, então não há seek na troca.
- O lado que entra é posicionado escondido até 1 s antes da janela e assumido sem seek.
- O relógio vem do clipe atual da camada superior (o mesmo de `resolvePreview`). O outro lado é escravo, e o lado sem material fica pausado.
- Uma faixa em transição conta como 2 decodificações no limite de 4 da prévia. A exportação inclui tudo.

### Interface (D-106, D-107)

- Junção livre: botão **+** sobre o corte (some com a faixa bloqueada e durante o arraste do catálogo) abre o menu dos 7 efeitos entre clipes.
- Aba **Transições**: catálogo em duas seções (entre clipes; entrada e saída do clipe), para arrastar ou clicar com um clipe selecionado.
- Transição selecionada: aba **Propriedades**, com tipo, duração, limites, aviso de congelamento e remoção.

## Som (D-101)

Potência constante de ¼ de seno: o lado que sai tem ganho `cos(p·π/2)` e o que entra `sin(p·π/2)`. Vale para todos os efeitos entre clipes, e Surgir/Sumir usam a mesma rampa. O ganho da faixa (volume, mudo) multiplica por cima, e o limitador (D-045) não muda.

- Exportação: o segmento de áudio do clipe é estendido pelas alças, com `afade curve=qsin` (conferido: 0,707 no meio). Sem material antes, há silêncio inicial (`adelay`).
- Prévia: segunda voz por faixa (`<trackId>#b`). A rampa é aplicada a cada quadro de interface com suavização de 10 ms. Os medidores somam as duas vozes da faixa (maior pico).

## Medições (CARTA 008)

- **Pixels:** quadros do MP4 comparados com `transitionVisual` nos 7 efeitos entre clipes, em 7 pontos da janela e 4 posições horizontais, com tolerância de ±14 por canal em cores sólidas (H.264 CRF 18). Também medidos: Surgir/Sumir, mergulho com `n` ímpar, lado redimensionado sob outra camada e congelamento sem alças. Todos dentro da tolerância.
- **Som:** amplitudes no meio do crossfade de tons de 330 Hz e 550 Hz dentro de ±0,02 do esperado; potência total dentro de ±1 dB.
- **Custo** (esta máquina, 12 threads, sequência de 10 s em 1080p, dois clipes): sem transição, 2,64 s; Dissolver de 1 s, 4,20 s; Escurecer, 4,07 s; Deslizar, 3,50 s.

## Limitações

- Prévia, arraste do painel e pré-carregamento não foram vistos no app pela IA (P-061).
- Remoção de fundo dentro de transições foi provada só na exportação (P-062).
- Custo da exportação com muitas transições não medido (P-063).
- Rampa de som da prévia por quadro, não por amostra; a voz que entra não é pré-carregada (P-064).
- Bordas de cortina/deslizar podem diferir até ~1 px entre prévia e MP4 (P-065).
- Sem alinhamento da transição (início/fim do corte) nem curvas de aceleração (P-066).
- Fora do escopo: zoom, giro, 3D, desfoque, brilho, shaders, transições em faixas de áudio, legendas ou títulos, presets importados e keyframes.
