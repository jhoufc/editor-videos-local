/**
 * Converte um RenderPlan em argumentos do FFmpeg + texto do filtergraph (D-047).
 * Puro e testável. Caminhos de mídia só aparecem como argumentos `-i` separados
 * (nunca dentro do filtergraph nem de um shell). O filtergraph é gravado pelo
 * chamador num arquivo temporário próprio e passado com `-/filter_complex`.
 *
 * Imagem: cada segmento vira uma cadeia (entrada recortada → velocidade → pixels
 * quadrados → encaixe 1920×1080 com barras pretas → fps do projeto → N quadros
 * exatos); segmentos pretos vêm de `color`; tudo é concatenado em ordem.
 * Som: cada fonte → 48 kHz estéreo → atempo (tom preservado) → N amostras exatas →
 * ganho → atraso até o início; soma com `amix normalize=0` sobre uma base de
 * silêncio da duração total; `alimiter` (sem auto-nível, latência compensada).
 */
import { EXPORT_LIMITER, EXPORT_SAMPLE_RATE, type RenderPlan } from '../../domain/render-plan';
import { US_PER_SECOND } from '../../domain/time';

const sec = (us: number) => (us / US_PER_SECOND).toFixed(6);
const num = (n: number) => Number(n.toFixed(6)).toString();
/** Margem lida além do trecho para garantir quadros/amostras suficientes antes do corte exato. */
const READ_MARGIN_US = 200_000;

export interface FfmpegRenderCommand {
  /** Argumentos SEM o filtergraph; o chamador insere `-/filter_complex <arquivo>`. */
  inputArgs: string[];
  filterGraph: string;
  outputArgs: (outputPath: string) => string[];
}

export function buildRenderCommand(
  plan: RenderPlan,
  pathOf: (assetId: string) => string,
): FfmpegRenderCommand {
  const { output } = plan;
  const fps = `${output.fps.num}/${output.fps.den}`;
  const W = output.width;
  const H = output.height;
  const inputArgs: string[] = ['-hide_banner', '-nostdin', '-v', 'error'];
  const chains: string[] = [];
  let inputIndex = 0;

  const addInput = (path: string, startUs: number, durationUs: number) => {
    inputArgs.push('-ss', sec(startUs), '-t', sec(durationUs + READ_MARGIN_US), '-i', path);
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
      const i = addInput(
        pathOf(seg.assetId),
        seg.sourceStartUs,
        seg.sourceEndUs - seg.sourceStartUs,
      );
      chains.push(
        `[${i}:v:0]setpts=(PTS-STARTPTS)/${num(seg.speed)},` +
          // Pixels quadrados (PAR), depois encaixe sem distorção e barras pretas.
          `scale=w='if(gt(sar,0),iw*sar,iw)':h=ih,setsar=1,` +
          `scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
          `pad=w=${W}:h=${H}:x=(ow-iw)/2:y=(oh-ih)/2:color=black,setsar=1,` +
          `fps=${fps},tpad=stop_mode=clone:stop=2,format=${output.pixelFormat},` +
          `trim=end_frame=${seg.frames},setpts=PTS-STARTPTS[${label}]`,
      );
    }
    videoLabels.push(`[${label}]`);
  });
  chains.push(`${videoLabels.join('')}concat=n=${videoLabels.length}:v=1:a=0[vout]`);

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
    '[vout]',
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

  return { inputArgs, filterGraph: chains.join(';\n'), outputArgs };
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
