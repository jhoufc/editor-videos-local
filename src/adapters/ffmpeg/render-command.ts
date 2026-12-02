/**
 * Converte um RenderPlan em argumentos do FFmpeg + texto do filtergraph (D-047).
 * Puro e testável. Caminhos de mídia só aparecem como argumentos `-i` separados
 * (nunca dentro do filtergraph nem de um shell). O filtergraph é gravado pelo
 * chamador num arquivo temporário próprio e passado com `-/filter_complex`.
 *
 * Imagem: cada segmento vira uma cadeia (entrada recortada → velocidade → pixels
 * quadrados → encaixe × escala → posição no canvas → fps do projeto → N quadros
 * exatos); segmentos pretos vêm de `color`; tudo é concatenado em ordem.
 * O enquadramento padrão usa `pad`; um clipe transformado é composto com `overlay`
 * sobre um canvas preto, que recorta o que sair das bordas e aceita posição negativa.
 * Fatia com várias camadas (D-079): um único preto de fundo, com cada clipe no tamanho
 * da própria imagem, sem preenchimento: o que ele não ocupa continua mostrando o de baixo.
 * Som: cada fonte → 48 kHz estéreo → atempo (tom preservado) → N amostras exatas →
 * ganho → atraso até o início; soma com `amix normalize=0` sobre uma base de
 * silêncio da duração total; `alimiter` (sem auto-nível, latência compensada).
 */
import {
  EXPORT_LIMITER,
  EXPORT_SAMPLE_RATE,
  isTransitionLayer,
  type ClipFragment,
  type RenderPlan,
  type TransitionLayer,
  type WindowSource,
} from '../../domain/render-plan';
import { US_PER_SECOND } from '../../domain/time';
import { filterValue } from '../asr/whisper-ffmpeg';
import {
  captionFont,
  captionGeometry,
  SHADOW_COLOR,
  SHADOW_OPACITY,
  shadowOffset,
} from '../../domain/speech';
import { isDefaultTransform, type ClipTransform } from '../../domain/transform';

const sec = (us: number) => (us / US_PER_SECOND).toFixed(6);
const num = (n: number) => Number(n.toFixed(6)).toString();
/** Margem lida além do trecho para garantir quadros/amostras suficientes antes do corte exato. */
const READ_MARGIN_US = 200_000;

export interface FfmpegRenderCommand {
  /** Argumentos SEM o filtergraph; o chamador insere `-/filter_complex <arquivo>`. */
  inputArgs: string[];
  filterGraph: string;
  outputArgs: (outputPath: string) => string[];
  /** Arquivos de texto das legendas, gravados pelo chamador: o texto nunca entra no grafo. */
  textFiles: { name: string; content: string }[];
}

/** Onde estão as fontes e os textos das legendas. */
export interface CaptionFiles {
  fontPathOf(fileName: string): string;
  textPathOf(name: string): string;
}

const color = (hex: string) => `0x${hex.slice(1)}`;

/**
 * Caixa do filtro `scale`: com `force_original_aspect_ratio=decrease`, o maior retângulo
 * proporcional dentro de (canvas × escala) é o encaixe de escala 1 multiplicado pela
 * escala. Usa as dimensões reais da entrada (SAR e rotação já resolvidos pelo FFmpeg).
 */
const fitScale = (W: number, H: number, scale: number) =>
  `scale=w=${Math.round(W * scale)}:h=${Math.round(H * scale)}:` +
  `force_original_aspect_ratio=decrease:force_divisible_by=2`;

const signed = (n: number) => (n === 0 ? '' : n > 0 ? `+${n}` : String(n));

/** Posição do canto da imagem: mesma conta de `transformedBox` (doc 17). */
const overlayAt = ({ x, y }: ClipTransform) =>
  `overlay=x=(W-w)/2${signed(x)}:y=(H-h)/2${signed(y)}:format=yuv420:eval=init`;

export function buildRenderCommand(
  plan: RenderPlan,
  pathOf: (assetId: string) => string,
  mattePathOf: (resultId: string) => string = () => {
    throw new Error('Resultado de remoção de fundo não resolvido.');
  },
  captionFiles: CaptionFiles = {
    fontPathOf: (fileName) => fileName,
    textPathOf: (name) => name,
  },
): FfmpegRenderCommand {
  const { output } = plan;
  const fps = `${output.fps.num}/${output.fps.den}`;
  const W = output.width;
  const H = output.height;
  const inputArgs: string[] = ['-hide_banner', '-nostdin', '-v', 'error'];
  const chains: string[] = [];
  let inputIndex = 0;

  const addInput = (path: string, startUs: number, durationUs: number, decoder: string[] = []) => {
    inputArgs.push(...decoder, '-ss', sec(startUs), '-t', sec(durationUs + READ_MARGIN_US));
    inputArgs.push('-i', path);
    return inputIndex++;
  };

  /**
   * Transição (docs/22): cada lado é posto num canvas transparente do projeto, lido para a
   * JANELA inteira (n quadros), e os lados se somam com alfa pré-multiplicado — a mesma
   * conta da prévia (`transitionVisual`). O resultado é recortado à fatia e composto sobre
   * as camadas de baixo. Base de tempo de meio quadro: o meio da janela é exato mesmo com
   * n ímpar (mergulhos).
   */
  const transitionChains = (
    layer: TransitionLayer,
    id: string,
    out: string,
    open: (s: WindowSource) => string,
    sliceFrames: number,
  ): string[] => {
    const n = layer.windowFrames;
    const list: string[] = [];
    const halfTb = `settb=expr=${output.fps.den}/${2 * output.fps.num}`;
    const frameSec = (frames: number) => ((frames * output.fps.den) / output.fps.num).toFixed(6);
    const canvasOf = (label: string, fill = 'black@0') =>
      list.push(
        `color=c=${fill}:s=${W}x${H}:r=${fps},format=yuva420p,trim=end_frame=${n},` +
          `setpts=PTS-STARTPTS[${label}]`,
      );
    /** Lado posicionado (enquadramento + deslocamento horizontal por quadro, se houver). */
    const sideOn = (canvas: string, s: WindowSource, label: string, shift: string) => {
      const src = `src${id}_${label}`;
      list.push(
        `${open(s)}${fitScale(W, H, s.transform.scale)},setsar=1,fps=${fps},format=yuva420p,` +
          `tpad=start=${s.freezeStartFrames}:start_mode=clone:stop=-1:stop_mode=clone,` +
          `trim=end_frame=${n},setpts=PTS-STARTPTS[${src}]`,
      );
      const x = `(W-w)/2${signed(s.transform.x)}${shift}`;
      const y = `(H-h)/2${signed(s.transform.y)}`;
      list.push(
        `[${canvas}][${src}]overlay=x=${x}:y=${y}:format=auto:eval=${shift ? 'frame' : 'init'},` +
          `format=yuva420p[${label}${id}]`,
      );
      return `${label}${id}`;
    };
    const { effect, from, to } = layer;
    const sidesOn = (shiftFrom = '', shiftTo = '') => {
      canvasOf(`cf${id}`);
      canvasOf(`ct${id}`);
      return {
        a: from ? sideOn(`cf${id}`, from, 'a', shiftFrom) : `cf${id}`,
        b: to ? sideOn(`ct${id}`, to, 'b', shiftTo) : `ct${id}`,
      };
    };
    let result: string;
    const pm = (label: string) => {
      list.push(`[${label}]premultiply=inplace=1,${halfTb}[p${label}]`);
      return `p${label}`;
    };
    if (effect === 'fade-in' || effect === 'fade-out') {
      const side = effect === 'fade-in' ? to : from;
      canvasOf(`cf${id}`);
      const placed = side ? sideOn(`cf${id}`, side, 'a', '') : `cf${id}`;
      result = `e${id}`;
      list.push(
        `[${placed}]fade=t=${effect === 'fade-in' ? 'in' : 'out'}:start_frame=0:` +
          `nb_frames=${n}:alpha=1[${result}]`,
      );
    } else if (effect === 'slide-left' || effect === 'slide-right') {
      // Lados disjuntos: sobrepor equivale a somar. Progresso pelo TEMPO do quadro
      // (t × fps = índice na janela): o `n` do overlay começa em 1 (medido no FFmpeg 8.1).
      const dir = effect === 'slide-left' ? -1 : 1;
      const p = `(t*${output.fps.num}/${output.fps.den}/${n})`;
      const shiftFrom = `${dir < 0 ? '-' : '+'}${W}*${p}`;
      const shiftTo = `${dir < 0 ? '+' : '-'}${W}*(1-${p})`;
      canvasOf(`cs${id}`);
      let base = `cs${id}`;
      if (from) base = sideOn(base, from, 'a', shiftFrom);
      if (to) base = sideOn(base, to, 'b', shiftTo);
      result = base;
    } else if (effect === 'dip-black' || effect === 'dip-white') {
      const { a, b } = sidesOn();
      canvasOf(`cc${id}`, effect === 'dip-black' ? 'black' : 'white');
      const half = n / 2;
      list.push(
        `[${pm(a)}][${pm(`cc${id}`)}]xfade=transition=fade:duration=${frameSec(half)}:offset=0[x${id}]`,
        // O 2º estágio consome o próximo clipe a partir do meio da janela.
        `[${b}]trim=start_frame=${Math.ceil(half)},setpts=PTS-STARTPTS[bt${id}]`,
        `[x${id}][${pm(`bt${id}`)}]xfade=transition=fade:duration=${frameSec(half)}:` +
          `offset=${frameSec(half)},unpremultiply=inplace=1[d${id}]`,
      );
      result = `d${id}`;
    } else {
      const { a, b } = sidesOn();
      const xf = effect === 'dissolve' ? 'fade' : effect === 'wipe-left' ? 'wipeleft' : 'wiperight';
      list.push(
        `[${pm(a)}][${pm(b)}]xfade=transition=${xf}:duration=${frameSec(n)}:offset=0,` +
          `unpremultiply=inplace=1[d${id}]`,
      );
      result = `d${id}`;
    }
    list.push(
      `[${result}]settb=expr=${output.fps.den}/${output.fps.num},` +
        `trim=start_frame=${layer.offsetFrames}:end_frame=${layer.offsetFrames + sliceFrames},` +
        `setpts=PTS-STARTPTS[${out}]`,
    );
    return list;
  };

  // ---- vídeo ----
  const videoLabels: string[] = [];
  plan.video.forEach((seg, k) => {
    const label = `v${k}`;
    if (seg.kind === 'black') {
      chains.push(
        `color=c=black:s=${W}x${H}:r=${fps},setsar=1,format=${output.pixelFormat},` +
          `trim=end_frame=${seg.frames},setpts=PTS-STARTPTS[${label}]`,
      );
    } else {
      const exact = `format=${output.pixelFormat},trim=end_frame=${seg.frames},setpts=PTS-STARTPTS`;
      const conform = `fps=${fps},tpad=stop_mode=clone:stop=2`;
      const openInput = (
        fragment: Pick<
          ClipFragment,
          'assetId' | 'sourceStartUs' | 'sourceEndUs' | 'speed' | 'matte'
        >,
      ) => {
        // Resultado com alfa: o decodificador nativo de VP9 descartaria a transparência.
        const { matte } = fragment;
        const i = addInput(
          matte ? mattePathOf(matte.resultId) : pathOf(fragment.assetId),
          fragment.sourceStartUs - (matte?.offsetUs ?? 0),
          fragment.sourceEndUs - fragment.sourceStartUs,
          matte ? ['-c:v', 'libvpx-vp9'] : [],
        );
        return (
          `[${i}:v:0]setpts=(PTS-STARTPTS)/${num(fragment.speed)},` +
          // Pixels quadrados (PAR) antes de qualquer conta de proporção.
          `scale=w='if(gt(sar,0),iw*sar,iw)':h=ih,setsar=1,`
        );
      };
      if (seg.kind === 'layers') {
        // O preto define a duração exata; camada mais curta segura o último quadro.
        chains.push(
          `color=c=black:s=${W}x${H}:r=${fps},format=${output.pixelFormat},setsar=1,` +
            `trim=end_frame=${seg.frames},setpts=PTS-STARTPTS[bg${k}]`,
        );
        let under = `bg${k}`;
        seg.layers.forEach((layer, j) => {
          const image = `fg${k}_${j}`;
          const composed = `mix${k}_${j}`;
          if (isTransitionLayer(layer)) {
            chains.push(
              ...transitionChains(layer, `${k}_${j}`, image, openInput, seg.frames),
              `[${under}][${image}]overlay=x=0:y=0:format=yuv420:eval=init[${composed}]`,
            );
            under = composed;
            return;
          }
          chains.push(
            `${openInput(layer)}${fitScale(W, H, layer.transform.scale)},setsar=1,` +
              `${conform},format=${layer.matte ? 'yuva420p' : output.pixelFormat}[${image}]`,
            `[${under}][${image}]${overlayAt(layer.transform)}[${composed}]`,
          );
          under = composed;
        });
        chains.push(`[${under}]setsar=1,${exact}[${label}]`);
        videoLabels.push(`[${label}]`);
        return;
      }
      const retimed = openInput(seg);
      if (isDefaultTransform(seg.transform)) {
        chains.push(
          `${retimed}${fitScale(W, H, 1)},` +
            `pad=w=${W}:h=${H}:x=(ow-iw)/2:y=(oh-ih)/2:color=black,setsar=1,` +
            `${conform},${exact}[${label}]`,
        );
      } else {
        chains.push(
          `color=c=black:s=${W}x${H}:r=${fps},format=${output.pixelFormat}[bg${k}]`,
          `${retimed}${fitScale(W, H, seg.transform.scale)},setsar=1,` +
            `${conform},format=${output.pixelFormat}[fg${k}]`,
          `[bg${k}][fg${k}]${overlayAt(seg.transform)}:shortest=1,setsar=1,${exact}[${label}]`,
        );
      }
    }
    videoLabels.push(`[${label}]`);
  });
  chains.push(`${videoLabels.join('')}concat=n=${videoLabels.length}:v=1:a=0[vout]`);

  // ---- textos: acima de todas as camadas, com a mesma geometria da prévia (doc 21) ----
  // Cada linha vira, em ordem: caixa, sombra e texto. Letra vazada (só contorno) não existe
  // no drawtext: é um anel recortado por máscara (contorno branco, miolo preto) e sobreposto.
  const textFiles: { name: string; content: string }[] = [];
  let current = 'vout';
  let pending: string[] = [];
  let step = 0;
  const flush = () => {
    if (pending.length === 0) return;
    const next = `vt${step++}`;
    chains.push(`[${current}]${pending.join(',')}[${next}]`);
    current = next;
    pending = [];
  };
  plan.captions.forEach((caption, i) => {
    const { style, lines } = caption;
    const { anchorX, baselines } = captionGeometry(style, lines.length, { width: W, height: H });
    const enable = `enable='gte(t,${sec(caption.startUs)})*lt(t,${sec(caption.endUs)})'`;
    const font = filterValue(captionFiles.fontPathOf(captionFont(style.fontId).file));
    const xAt = (dx: number) => {
      const a = num(anchorX + dx);
      return style.align === 'left' ? a : style.align === 'right' ? `${a}-text_w` : `${a}-text_w/2`;
    };
    lines.forEach((line, j) => {
      if (!line.trim()) return;
      const name = `caption-${i}-${j}.txt`;
      textFiles.push({ name, content: line });
      const base = (dx: number, dy: number) =>
        `drawtext=fontfile=${font}:textfile=${filterValue(captionFiles.textPathOf(name))}:` +
        `expansion=none:fontsize=${style.fontSize}:x=${xAt(dx)}:` +
        `y=${num(baselines[j]! + dy)}:y_align=baseline`;
      if (style.box) {
        pending.push(
          `${base(0, 0)}:fontcolor=0x000000@0:box=1:` +
            `boxcolor=${color(style.boxColor)}@${num(style.boxOpacity / 100)}:` +
            `boxborderw=${style.boxPadding}:${enable}`,
        );
      }
      if (style.shadow && style.fill) {
        const off = shadowOffset(style.fontSize);
        pending.push(
          `${base(off, off)}:fontcolor=${color(SHADOW_COLOR)}@${SHADOW_OPACITY}:${enable}`,
        );
      }
      if (style.fill) {
        pending.push(
          `${base(0, 0)}:fontcolor=${color(style.color)}:` +
            `borderw=${style.outlineWidth}:bordercolor=${color(style.outlineColor)}:${enable}`,
        );
      } else if (style.outlineWidth > 0) {
        flush();
        const k = step++;
        chains.push(
          `color=c=black:s=${W}x${H}:r=${fps},${base(0, 0)}:fontcolor=black:` +
            `borderw=${style.outlineWidth}:bordercolor=white,format=gray,` +
            `trim=end_frame=${plan.totalFrames}[mk${k}]`,
          `color=c=${color(style.outlineColor)}:s=${W}x${H}:r=${fps},format=yuva420p,` +
            `trim=end_frame=${plan.totalFrames}[rc${k}]`,
          `[rc${k}][mk${k}]alphamerge[ring${k}]`,
          `[${current}][ring${k}]overlay=x=0:y=0:format=yuv420:shortest=1:${enable}[vt${k}]`,
        );
        current = `vt${k}`;
      }
    });
  });
  flush();
  const finalVideo = current;

  // ---- áudio ----
  const fmt = `aresample=${EXPORT_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  chains.push(
    `anullsrc=r=${EXPORT_SAMPLE_RATE}:cl=stereo,atrim=end_sample=${plan.totalSamples}[abase]`,
  );
  const audioLabels = ['[abase]'];
  plan.audio.forEach((seg, k) => {
    const label = `a${k}`;
    const i = addInput(pathOf(seg.assetId), seg.sourceStartUs, seg.sourceEndUs - seg.sourceStartUs);
    // Transições (docs/22): silêncio antes do material, rampas de ¼ de seno na janela.
    const lead = seg.leadSamples > 0 ? `adelay=delays=${seg.leadSamples}S:all=1,` : '';
    const fades = seg.fades
      .map((f) => `afade=t=${f.type}:ss=${f.startSample}:ns=${f.samples}:curve=qsin,`)
      .join('');
    chains.push(
      `[${i}:a:0]${fmt},asetpts=PTS-STARTPTS,atempo=${num(seg.speed)},${lead}` +
        `apad=whole_len=${seg.samples},atrim=end_sample=${seg.samples},${fades}` +
        `volume=${num(seg.gain)},adelay=delays=${seg.startSample}S:all=1[${label}]`,
    );
    audioLabels.push(`[${label}]`);
  });
  chains.push(
    `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=first:normalize=0:dropout_transition=0,` +
      `alimiter=limit=${EXPORT_LIMITER.limit}:attack=${EXPORT_LIMITER.attackMs}:release=${EXPORT_LIMITER.releaseMs}:level=0:latency=1,` +
      `atrim=end_sample=${plan.totalSamples}[aout]`,
  );

  const outputArgs = (outputPath: string) => [
    '-map',
    `[${finalVideo}]`,
    '-map',
    '[aout]',
    '-c:v',
    output.videoCodec,
    '-preset',
    output.x264Preset,
    '-crf',
    String(output.crf),
    '-pix_fmt',
    output.pixelFormat,
    '-fps_mode',
    'cfr',
    '-c:a',
    output.audioCodec,
    '-b:a',
    `${output.audioBitrateKbps}k`,
    '-ar',
    String(output.sampleRate),
    '-ac',
    String(output.channels),
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    '-y',
    '-f',
    'mp4',
    outputPath,
  ];

  return { inputArgs, filterGraph: chains.join(';\n'), outputArgs, textFiles };
}

/** Lê o bloco de progresso do FFmpeg (`-progress pipe:1`): tempo processado e fim. */
export function parseProgress(chunk: string): { outTimeUs?: number; ended?: boolean } {
  const result: { outTimeUs?: number; ended?: boolean } = {};
  for (const line of chunk.split(/\r?\n/)) {
    const [key, value] = line.split('=', 2);
    if (!key || value === undefined) continue;
    if (key === 'out_time_us' || key === 'out_time_ms') {
      // Ambos vêm em µs no FFmpeg (out_time_ms é nome legado).
      const v = Number(value);
      if (Number.isFinite(v) && v >= 0) result.outTimeUs = v;
    } else if (key === 'progress') {
      result.ended = value.trim() === 'end';
    }
  }
  return result;
}
