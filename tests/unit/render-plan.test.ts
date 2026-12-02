import { describe, expect, it } from 'vitest';
import { buildRenderCommand, parseProgress } from '../../src/adapters/ffmpeg/render-command';
import { setClipSpeed, setTrackMuted, setTrackVolume } from '../../src/domain/edit';
import { resolveAudioSources, resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  createProject,
  insertClip,
  type MediaAsset,
  type Project,
} from '../../src/domain/project';
import {
  buildRenderPlan,
  usToSample,
  type ClipFragment,
  type RenderPlan,
} from '../../src/domain/render-plan';
import { frameToUs } from '../../src/domain/time';
import {
  missingCapabilities,
  parseCodecList,
  parseFilterList,
  validateOutputProbe,
} from '../../src/main/export/ffmpeg-tools';
import { canTransition, renderPercent } from '../../src/shared/export';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const A = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-0000000000e1', path: 'C:\\m\\A.mp4' }); // 10 s, áudio
const B = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-0000000000e2', path: 'C:\\m\\B & "x".mp4' });
const C: MediaAsset = {
  id: 'aaaaaaaa-0000-4000-8000-0000000000e3',
  path: 'C:\\m\\C.wav',
  kind: 'audio',
  durationUs: 6 * S,
  audio: true,
  status: 'ready',
};
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

function project(): Project {
  let p = createProject({ initialTracks: 'default', name: 'plano', newId: sequentialIds() });
  for (const x of [A, B, C]) p = unwrap(addAsset(p, x));
  const t = (n: string) => p.tracks.find((x) => x.name === n)!.id;
  const put = (track: string, asset: string, start: number, id: string) => {
    p = unwrap(
      insertClip(p, { trackId: t(track), assetId: asset, timelineStartUs: start, clipId: id }),
    );
  };
  put('Vídeo 1', A.id, 0, cid(1)); // 0–10 s
  put('Vídeo 2', B.id, 2 * S, cid(2)); // 2–12 s, a 2x → 2–7 s
  p = unwrap(setClipSpeed(p, cid(2), 2));
  put('Áudio 1', C.id, 12 * S, cid(3)); // 12–18 s, depois de uma lacuna 10–12 s
  return p;
}

const sampleTimes = (plan: RenderPlan) =>
  Array.from({ length: plan.totalFrames }, (_, f) => frameToUs(f, plan.output.fps) + 1);

describe('plano de renderização (T3, D-043/D-044)', () => {
  it('cobre exatamente todos os quadros e amostras da sequência', () => {
    const plan = unwrap(buildRenderPlan(project()));
    expect(plan.durationUs).toBe(18 * S);
    expect(plan.totalFrames).toBe(540);
    expect(plan.totalSamples).toBe(18 * 48_000);
    let next = 0;
    for (const seg of plan.video) {
      expect(seg.startFrame).toBe(next);
      next += seg.frames;
    }
    expect(next).toBe(plan.totalFrames);
    expect(plan.output).toMatchObject({
      width: 1920,
      height: 1080,
      fps: { num: 30, den: 1 },
      videoCodec: 'libx264',
      audioCodec: 'aac',
    });
  });

  it('equivalência semântica com a prévia: mesma camada e mesma origem em cada quadro (T21)', () => {
    const p = project();
    const plan = unwrap(buildRenderPlan(p));
    for (const t of sampleTimes(plan)) {
      const frame = Math.floor((t * 30) / S);
      const seg = plan.video.find((s) => frame >= s.startFrame && frame < s.startFrame + s.frames)!;
      const preview = resolvePreview(p, t);
      if (preview.kind === 'clip') {
        // A camada superior do plano é a mesma da prévia.
        const top = (
          seg.kind === 'layers' ? seg.layers.at(-1)! : seg.kind === 'clip' ? seg : null
        ) as ClipFragment | null;
        expect(top).toMatchObject({ clipId: preview.clip.id });
        // origem do quadro = início do segmento + quadros decorridos × velocidade
        const expected =
          top!.sourceStartUs +
          Math.round(
            (frameToUs(frame, plan.output.fps) - frameToUs(seg.startFrame, plan.output.fps)) *
              top!.speed,
          );
        expect(Math.abs(expected - preview.sourceUs)).toBeLessThanOrEqual(
          Math.ceil(34_000 * top!.speed),
        );
      } else {
        expect(seg.kind).toBe('black');
      }
    }
    expect(plan.video.map((s) => s.kind)).toEqual(['clip', 'layers', 'clip', 'black']);
  });

  it('áudio: mesmas fontes da prévia em cada instante, incluindo vídeo encoberto (T21)', () => {
    const p = project();
    const plan = unwrap(buildRenderPlan(p));
    for (const t of [0.5, 3, 6.9, 8, 11, 13, 17.9].map((x) => Math.round(x * S))) {
      const preview = resolveAudioSources(p, t)
        .filter((s) => s.gain > 0)
        .map((s) => s.clip.id)
        .sort();
      const planned = plan.audio
        .filter((a) => t >= a.timelineStartUs && t < a.timelineEndUs)
        .map((a) => a.clipId)
        .sort();
      expect([t, planned]).toEqual([t, preview]);
    }
    const covered = plan.audio.find((a) => a.clipId === cid(1))!;
    expect(covered).toMatchObject({ gain: 1, startSample: 0, samples: usToSample(10 * S) });
    expect(plan.audio.find((a) => a.clipId === cid(2))).toMatchObject({
      speed: 2,
      sourceEndUs: 10 * S,
      samples: usToSample(5 * S),
    });
  });

  it('mute e volume entram no plano; faixa muda não gera fonte', () => {
    let p = project();
    const v2 = p.tracks.find((t) => t.name === 'Vídeo 2')!.id;
    const a1 = p.tracks.find((t) => t.name === 'Áudio 1')!.id;
    p = unwrap(setTrackMuted(p, v2, true));
    p = unwrap(setTrackVolume(p, a1, 0.5));
    const plan = unwrap(buildRenderPlan(p));
    expect(plan.audio.map((a) => [a.clipId, a.gain])).toEqual([
      [cid(1), 1],
      [cid(3), 0.5],
    ]);
    const imageClips = plan.video.flatMap((s) =>
      s.kind === 'clip'
        ? [s.clipId]
        : s.kind === 'layers'
          ? s.layers.map((l) => (l as ClipFragment).clipId)
          : [],
    );
    expect(imageClips).toContain(cid(2)); // imagem continua
  });

  it('bloqueia projeto vazio e mídia USADA ausente; ignora mídia ausente não usada (T4)', () => {
    expect(buildRenderPlan(createProject({ initialTracks: 'default', name: 'x' }))).toMatchObject({
      error: { code: 'EXPORT_EMPTY' },
    });
    const p = project();
    const unused: MediaAsset = {
      ...C,
      id: 'aaaaaaaa-0000-4000-8000-0000000000e9',
      path: 'C:\\m\\nao-usada.wav',
      status: 'missing',
    };
    expect(buildRenderPlan({ ...p, assets: [...p.assets, unused] }).ok).toBe(true);
    const r = buildRenderPlan({
      ...p,
      assets: p.assets.map((a) => (a.id === B.id ? { ...a, status: 'missing' as const } : a)),
    });
    expect(r).toMatchObject({ error: { code: 'EXPORT_MEDIA_MISSING' } });
    expect(!r.ok && r.error.message).toContain('B & "x".mp4');
  });
});

describe('comando FFmpeg (D-047)', () => {
  const plan = unwrap(buildRenderPlan(project()));
  const cmd = buildRenderCommand(
    plan,
    (id) => ({ [A.id]: A.path, [B.id]: B.path, [C.id]: C.path })[id]!,
  );

  it('caminhos só como argumentos -i separados, nunca no filtergraph', () => {
    for (const p of [A.path, B.path, C.path]) {
      expect(cmd.filterGraph).not.toContain(p);
      expect(cmd.inputArgs[cmd.inputArgs.indexOf(p) - 1]).toBe('-i');
    }
    expect(cmd.inputArgs.filter((a) => a === '-i')).toHaveLength(
      plan.video.reduce(
        (sum, s) => sum + (s.kind === 'clip' ? 1 : s.kind === 'layers' ? s.layers.length : 0),
        0,
      ) + plan.audio.length,
    );
  });

  it('mixagem sem normalização, limitador sem auto-nível e com latência compensada', () => {
    expect(cmd.filterGraph).toContain('normalize=0');
    expect(cmd.filterGraph).toMatch(/alimiter=limit=0\.708:[^,]*level=0:latency=1/);
    expect(cmd.filterGraph).toContain('atempo=2');
    expect(cmd.filterGraph).toContain(`atrim=end_sample=${plan.totalSamples}[aout]`);
    expect(cmd.filterGraph).toContain('force_original_aspect_ratio=decrease');
    expect(cmd.filterGraph).toContain('pad=w=1920:h=1080');
    expect(cmd.filterGraph).not.toMatch(/crop=/); // sem recorte automático
  });

  it('saída MP4 H.264/AAC com progresso estruturado', () => {
    const args = cmd.outputArgs('C:\\saida\\x.mp4');
    expect(args).toEqual(
      expect.arrayContaining(['libx264', 'aac', 'yuv420p', '-progress', 'pipe:1']),
    );
    expect(args.slice(-3)).toEqual(['-f', 'mp4', 'C:\\saida\\x.mp4']);
  });

  it('parseProgress lê out_time_us e fim', () => {
    expect(parseProgress('frame=10\nout_time_us=1500000\nprogress=continue\n')).toEqual({
      outTimeUs: 1_500_000,
      ended: false,
    });
    expect(parseProgress('out_time_us=N/A\nprogress=end')).toEqual({ ended: true });
  });
});

describe('verificação do arquivo gerado (T17, D-049)', () => {
  const plan = unwrap(buildRenderPlan(project()));
  const probe = (patch: { v?: object; a?: object; f?: object } = {}) =>
    JSON.stringify({
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '18.021333', ...patch.f },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          nb_read_packets: '540',
          ...patch.v,
        },
        { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, ...patch.a },
      ],
    });

  it('aceita o esperado com tolerância de AAC; rejeita divergências', () => {
    expect(validateOutputProbe(probe(), plan).ok).toBe(true);
    for (const bad of [
      { v: { width: 1280 } },
      { v: { r_frame_rate: '25/1' } },
      { v: { nb_read_packets: '530' } },
      { v: { codec_name: 'hevc' } },
      { a: { codec_name: 'mp3' } },
      { f: { duration: '17.5' } },
      { f: { format_name: 'matroska' } },
    ]) {
      expect(validateOutputProbe(probe(bad), plan)).toMatchObject({
        error: { code: 'EXPORT_VERIFY_FAILED' },
      });
    }
  });
});

describe('estados, progresso e capacidades (D-048)', () => {
  it('transições permitidas', () => {
    expect(canTransition('idle', 'validating')).toBe(true);
    expect(canTransition('rendering', 'completed')).toBe(false); // precisa passar pela verificação
    expect(canTransition('completed', 'rendering')).toBe(false);
    expect(canTransition('canceled', 'validating')).toBe(true);
    expect(canTransition('finalizing', 'canceled')).toBe(true);
  });

  it('percentual monotônico e nunca 100 durante a renderização', () => {
    expect(renderPercent(5 * S, 10 * S, null)).toBe(50);
    expect(renderPercent(4 * S, 10 * S, 50)).toBe(50);
    expect(renderPercent(12 * S, 10 * S, 50)).toBe(99.9);
  });

  it('lê listas do FFmpeg e aponta o que falta', () => {
    const enc = parseCodecList(
      ' V..... = Video\n ------\n V....D libx264  H.264\n A....D aac  AAC\n',
    );
    const fil = parseFilterList(' TSC scale  V->V  Scale\n ... amix  N->A  Mix\n');
    expect([...enc]).toEqual(['libx264', 'aac']);
    expect(fil.has('scale') && fil.has('amix')).toBe(true);
    const missing = missingCapabilities({
      version: 'x',
      encoders: enc,
      decoders: new Set(),
      filters: fil,
    });
    expect(missing).toContain('filtro alimiter');
    expect(missing).not.toContain('codificador libx264');
  });
});
