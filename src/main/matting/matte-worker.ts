/**
 * Worker de IA (CARTA 006, D-084): processo separado, sem Electron, sem rede e sem acesso ao
 * projeto. Recebe UM trabalho validado pelo principal por stdin e responde em JSON por linha.
 *
 *   FFmpeg (decodifica só o trecho) → RVM (ONNX Runtime, CPU, com memória entre quadros)
 *   → FFmpeg (VP9 com alfa) → arquivo no diretório temporário informado.
 *
 * A cor é a do quadro original: o modelo só define o alfa.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import * as ort from 'onnxruntime-node';

export interface WorkerJob {
  ffmpeg: string;
  model: string;
  input: string;
  output: string;
  startUs: number;
  durationUs: number;
  fps: number;
  width: number;
  height: number;
  downsampleRatio: number;
}

const emit = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
const seconds = (us: number) => (us / 1_000_000).toFixed(6);
let canceled = false;
const children: ChildProcessWithoutNullStreams[] = [];

function startTool(ffmpeg: string, args: string[]) {
  const child = spawn(ffmpeg, args, { shell: false, windowsHide: true });
  children.push(child);
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  return { child, stderr: () => stderr };
}

async function run(job: WorkerJob): Promise<number> {
  const { width: W, height: H } = job;
  const threads = Math.max(2, Math.floor(os.cpus().length / 2));
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Sem permissão para mudar prioridade: segue com a padrão.
  }
  const started = Date.now();
  const session = await ort.InferenceSession.create(job.model, {
    executionProviders: ['cpu'],
    intraOpNumThreads: threads,
    // Sem espera ativa: os threads do ONNX disputavam a CPU com o codificador.
    extra: { session: { intra_op: { allow_spinning: '0' } } },
  });
  emit({ type: 'model-loaded', ms: Date.now() - started });

  const decode = startTool(job.ffmpeg, [
    '-v', 'error', '-nostdin',
    '-ss', seconds(job.startUs), '-i', job.input, '-t', seconds(job.durationUs),
    '-map', '0:v:0',
    '-vf', `fps=${job.fps},scale=${W}:${H}:flags=bicubic,format=rgb24`,
    '-f', 'rawvideo', 'pipe:1',
  ]); // prettier-ignore
  const encode = startTool(job.ffmpeg, [
    '-v', 'error', '-nostdin', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(job.fps), '-i', 'pipe:0',
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '20', '-b:v', '0',
    '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-threads', String(threads),
    '-auto-alt-ref', '0', '-g', String(job.fps), '-an', job.output,
  ]); // prettier-ignore
  encode.child.stdin.on('error', () => undefined);

  const frameBytes = W * H * 3;
  const pixels = W * H;
  const rgb = Buffer.alloc(frameBytes);
  const src = new Float32Array(pixels * 3);
  const dims = [1, 3, H, W];
  const ratio = new ort.Tensor('float32', new Float32Array([job.downsampleRatio]), [1]);
  const empty = () => new ort.Tensor('float32', new Float32Array([0]), [1, 1, 1, 1]);
  let rec: ort.Tensor[] = [empty(), empty(), empty(), empty()];
  let filled = 0;
  let frames = 0;

  const processFrame = async () => {
    for (let i = 0; i < pixels; i++) {
      src[i] = rgb[i * 3]! / 255;
      src[i + pixels] = rgb[i * 3 + 1]! / 255;
      src[i + pixels * 2] = rgb[i * 3 + 2]! / 255;
    }
    const out = await session.run({
      src: new ort.Tensor('float32', src, dims),
      r1i: rec[0]!,
      r2i: rec[1]!,
      r3i: rec[2]!,
      r4i: rec[3]!,
      downsample_ratio: ratio,
    });
    rec = [out.r1o!, out.r2o!, out.r3o!, out.r4o!];
    const alpha = out.pha!.data as Float32Array;
    const rgba = Buffer.allocUnsafe(pixels * 4);
    for (let i = 0; i < pixels; i++) {
      rgba[i * 4] = rgb[i * 3]!;
      rgba[i * 4 + 1] = rgb[i * 3 + 1]!;
      rgba[i * 4 + 2] = rgb[i * 3 + 2]!;
      const a = alpha[i]!;
      rgba[i * 4 + 3] = a <= 0 ? 0 : a >= 1 ? 255 : Math.round(a * 255);
    }
    if (!encode.child.stdin.write(rgba)) await once(encode.child.stdin, 'drain');
    frames += 1;
    emit({ type: 'progress', frames });
  };

  for await (const chunk of decode.child.stdout as AsyncIterable<Buffer>) {
    let offset = 0;
    while (offset < chunk.length) {
      if (canceled) return frames;
      const take = Math.min(frameBytes - filled, chunk.length - offset);
      chunk.copy(rgb, filled, offset, offset + take);
      filled += take;
      offset += take;
      if (filled === frameBytes) {
        filled = 0;
        await processFrame();
      }
    }
  }
  const decodeExit = decode.child.exitCode ?? (await once(decode.child, 'close'))[0];
  encode.child.stdin.end();
  const encodeExit = encode.child.exitCode ?? (await once(encode.child, 'close'))[0];
  await session.release();
  if (decodeExit !== 0 || frames === 0) {
    throw Object.assign(new Error('decode'), { code: 'MATTE_DECODE_FAILED' });
  }
  if (encodeExit !== 0) {
    const noSpace = /no space/i.test(encode.stderr());
    throw Object.assign(new Error('encode'), {
      code: noSpace ? 'MATTE_NO_SPACE' : 'MATTE_ENCODE_FAILED',
    });
  }
  return frames;
}

function stopChildren() {
  for (const child of children) if (child.exitCode === null) child.kill();
}

let buffered = '';
let started = false;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (text: string) => {
  buffered += text;
  for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
    const line = buffered.slice(0, at);
    buffered = buffered.slice(at + 1);
    if (line === 'cancel') {
      canceled = true;
      stopChildren();
    } else if (!started) {
      started = true;
      run(JSON.parse(line) as WorkerJob)
        .then((frames) => {
          emit(canceled ? { type: 'canceled' } : { type: 'done', frames });
          process.exit(0);
        })
        .catch((error: NodeJS.ErrnoException) => {
          stopChildren();
          const memory = /alloc|out of memory/i.test(String(error.message));
          emit({
            type: 'error',
            code: memory ? 'MATTE_MEMORY' : (error.code ?? 'MATTE_WORKER_FAILED'),
          });
          process.exit(1);
        });
    }
  }
});
// Principal encerrado: não deixa processos órfãos consumindo CPU.
process.stdin.on('end', () => {
  stopChildren();
  process.exit(1);
});
