/**
 * Auxiliares de FFmpeg/FFprobe para a exportação (D-047/D-049): capacidades da
 * compilação instalada, sonda do arquivo gerado e decodificação de amostras.
 * Tudo com `spawn` sem shell, saída limitada e timeout.
 */
import { spawn } from 'node:child_process';
import type { RenderPlan } from '../../domain/render-plan';
import { frameDurationUs, US_PER_SECOND } from '../../domain/time';
import { fail, ok, type Result } from '../../shared/result';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  spawnError?: string;
  timedOut?: boolean;
}

export function runTool(
  exe: string,
  args: string[],
  timeoutMs: number,
  maxBytes = 2_000_000,
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (r: Omit<RunResult, 'stdout' | 'stderr'>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, stdout, stderr });
    };
    const child = spawn(exe, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: null, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < maxBytes) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 16_384) stderr += d.toString('utf8');
    });
    child.on('error', (e: NodeJS.ErrnoException) =>
      finish({ code: null, spawnError: e.code ?? 'ERR' }),
    );
    child.on('close', (code) => finish({ code }));
  });
}

export const REQUIRED_ENCODERS = ['libx264', 'aac'] as const;
export const REQUIRED_FILTERS = [
  'color',
  'setsar',
  'format',
  'trim',
  'setpts',
  'scale',
  'pad',
  'overlay',
  'alphamerge',
  'fps',
  'tpad',
  'concat',
  'anullsrc',
  'atrim',
  'aresample',
  'aformat',
  'asetpts',
  'atempo',
  'apad',
  'volume',
  'adelay',
  'amix',
  'alimiter',
] as const;

export interface Capabilities {
  version: string;
  encoders: Set<string>;
  decoders: Set<string>;
  filters: Set<string>;
}

/** Linhas do tipo " V....D libx264  descrição" → nome. */
export function parseCodecList(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s[A-Z.]{6}\s+(\S+)/.exec(line);
    if (m && m[1] !== '=') names.add(m[1]!);
  }
  return names;
}

/** Linhas do tipo " T.C scale  V->V  descrição" → nome. */
export function parseFilterList(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s[A-Z.|]{2,4}\s+(\S+)\s+\S+->\S+/.exec(line);
    if (m) names.add(m[1]!);
  }
  return names;
}

export async function readCapabilities(ffmpeg: string): Promise<Result<Capabilities>> {
  const [version, enc, dec, fil] = await Promise.all(
    [
      ['-hide_banner', '-version'],
      ['-hide_banner', '-encoders'],
      ['-hide_banner', '-decoders'],
      ['-hide_banner', '-filters'],
    ].map((args) => runTool(ffmpeg, args, 15_000)),
  );
  if (version!.spawnError === 'ENOENT') {
    return fail(
      'FFMPEG_NOT_FOUND',
      'FFmpeg não encontrado. Instale-o no PATH ou defina CLARO_FFMPEG_PATH para exportar.',
    );
  }
  if (version!.code !== 0) return fail('FFMPEG_UNUSABLE', 'Não foi possível executar o FFmpeg.');
  return ok({
    version: version!.stdout.split(/\r?\n/)[0] ?? 'desconhecida',
    encoders: parseCodecList(enc!.stdout),
    decoders: parseCodecList(dec!.stdout),
    filters: parseFilterList(fil!.stdout),
  });
}

export function missingCapabilities(c: Capabilities): string[] {
  return [
    ...REQUIRED_ENCODERS.filter((e) => !c.encoders.has(e)).map((e) => `codificador ${e}`),
    ...REQUIRED_FILTERS.filter((f) => !c.filters.has(f)).map((f) => `filtro ${f}`),
  ];
}

type Raw = Record<string, unknown>;

export interface OutputCheck {
  durationUs: number;
  frames: number;
  fps: string;
  width: number;
  height: number;
}

/**
 * Valida a sonda (`-show_format -show_streams -count_packets`) do arquivo gerado
 * contra o plano: MP4, H.264 nas dimensões e no fps do projeto, quadros = total ± 1,
 * AAC 48 kHz estéreo e duração dentro da tolerância (D-049).
 */
export function validateOutputProbe(json: string, plan: RenderPlan): Result<OutputCheck> {
  let data: Raw;
  try {
    data = JSON.parse(json) as Raw;
  } catch {
    return fail('EXPORT_VERIFY_FAILED', 'Não foi possível ler os metadados do arquivo gerado.');
  }
  const format = (data.format ?? {}) as Raw;
  const streams = (Array.isArray(data.streams) ? data.streams : []) as Raw[];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  const fps = `${plan.output.fps.num}/${plan.output.fps.den}`;
  const problems: string[] = [];
  if (!String(format.format_name ?? '').includes('mp4')) problems.push('contêiner não é MP4');
  if (!v) problems.push('sem vídeo');
  if (!a) problems.push('sem áudio');
  if (v) {
    if (v.codec_name !== 'h264') problems.push(`vídeo ${String(v.codec_name)} (esperado h264)`);
    if (v.width !== plan.output.width || v.height !== plan.output.height) {
      problems.push(`resolução ${String(v.width)}×${String(v.height)}`);
    }
    if (v.r_frame_rate !== fps) problems.push(`fps ${String(v.r_frame_rate)} (esperado ${fps})`);
    const frames = Number(v.nb_read_packets);
    if (!Number.isFinite(frames) || Math.abs(frames - plan.totalFrames) > 1) {
      problems.push(`${String(v.nb_read_packets)} quadros (esperado ${plan.totalFrames})`);
    }
  }
  if (a) {
    if (a.codec_name !== 'aac') problems.push(`áudio ${String(a.codec_name)} (esperado aac)`);
    if (Number(a.sample_rate) !== plan.output.sampleRate) problems.push('taxa de amostragem');
    if (a.channels !== plan.output.channels) problems.push('canais');
  }
  const durationUs = Math.round(Number(format.duration) * US_PER_SECOND);
  // Tolerância: 1 quadro ou 50 ms (atraso/priming do AAC), o maior.
  const tolerance = Math.max(frameDurationUs(plan.output.fps), 50_000);
  if (!Number.isFinite(durationUs) || Math.abs(durationUs - plan.durationUs) > tolerance) {
    problems.push(
      `duração ${(durationUs / 1e6).toFixed(3)} s (esperado ${(plan.durationUs / 1e6).toFixed(3)} s)`,
    );
  }
  if (problems.length > 0) {
    return fail(
      'EXPORT_VERIFY_FAILED',
      `O arquivo gerado não passou na verificação: ${problems.join('; ')}.`,
    );
  }
  return ok({
    durationUs,
    frames: Number(v!.nb_read_packets),
    fps: String(v!.r_frame_rate),
    width: Number(v!.width),
    height: Number(v!.height),
  });
}
