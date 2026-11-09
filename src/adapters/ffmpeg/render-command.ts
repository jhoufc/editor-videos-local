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
  type ClipFragment,
  type RenderPlan,
} from '../../domain/render-plan';
import { US_PER_SECOND } from '../../domain/time';
import { filterValue } from '../asr/whisper-ffmpeg';
import { captionFont, captionGeometry } from '../../domain/speech';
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
      const openInput = (fragment: ClipFragment) => {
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

  // ---- legendas: acima de todas as camadas, com a mesma geometria da prévia (doc 21) ----
  const textFiles: { name: string; content: string }[] = [];
  const drawtext = plan.captions.flatMap((caption, i) => {
    const { style, lines } = caption;
    const { anchorX, baselines } = captionGeometry(style, lines.length, { width: W, height: H });
    const x =
      style.align === 'left'
        ? num(anchorX)
        : style.align === 'right'
          ? `${num(anchorX)}-text_w`
          : `${num(anchorX)}-text_w/2`;
    return lines.flatMap((line, j) => {
      if (!line.trim()) return [];
      const name = `caption-${i}-${j}.txt`;
      textFiles.push({ name, content: line });
      return [
        `drawtext=fontfile=${filterValue(captionFiles.fontPathOf(captionFont(style.fontId).file))}:` +
          `textfile=${filterValue(captionFiles.textPathOf(name))}:expansion=none:` +
          `fontsize=${style.fontSize}:fontcolor=${color(style.color)}:` +
          `borderw=${style.outlineWidth}:bordercolor=${color(style.outlineColor)}:` +
          `x=${x}:y=${num(baselines[j]!)}:y_align=baseline:` +
          `enable='gte(t,${sec(caption.startUs)})*lt(t,${sec(caption.endUs)})'`,
      ];
    });
  });
  const finalVideo = drawtext.length > 0 ? 'vcap' : 'vout';
  if (drawtext.length > 0) chains.push(`[vout]${drawtext.join(',')}[vcap]`);

  // ---- áudio ----
  const fmt = `aresample=${EXPORT_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  chains.push(
    `anullsrc=r=${EXPORT_SAMPLE_RATE}:cl=stereo,atrim=end_sample=${plan.totalSamples}[abase]`,
  );
  const audioLabels = ['[abase]'];
  plan.audio.forEach((seg, k) => {
    const label = `a${k}`;
    const i = addInput(pathOf(seg.assetId), seg.sourceStartUs, seg.sourceEndUs - seg.sourceStartUs);
    chains.push(
      `[${i}:a:0]${fmt},asetpts=PTS-STARTPTS,atempo=${num(seg.speed)},` +
        `apad=whole_len=${seg.samples},atrim=end_sample=${seg.samples},` +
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
