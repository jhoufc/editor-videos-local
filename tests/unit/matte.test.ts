/** Remoção de fundo no domínio, plano e comando (CARTA 006, T20). Sem IA nem arquivos. */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildRenderCommand } from '../../src/adapters/ffmpeg/render-command';
import {
  MATTE_TOO_LONG_MESSAGE,
  matteEligibility,
  setClipMatte,
  setMatteEnabled,
} from '../../src/domain/background-removal';
import {
  moveClip,
  removeClip,
  setClipSpeed,
  setClipTransform,
  setTrackLocked,
  setTrackMuted,
  setTrackVolume,
  splitClip,
  trimClipEnd,
} from '../../src/domain/edit';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import {
  activeMatte,
  isValidClipMatte,
  matteCovers,
  matteDownsampleRatio,
  matteFps,
  matteFrameCount,
  matteFrameSize,
  matteIsStale,
  MATTE_MODEL_ID,
  MATTE_PIPELINE_VERSION,
  type ClipMatte,
} from '../../src/domain/matte';
import {
  addAsset,
  createProject,
  insertClip,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { matteResultId, type MatteIdentity } from '../../src/main/matting/matte-cache';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LONG = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  durationUs: 1200 * S,
  fps: { num: 30, den: 1 },
  audio: true,
});
const AUDIO = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  path: 'C:\\midia\\som.wav',
  kind: 'audio',
  width: undefined,
  height: undefined,
  fps: undefined,
});
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const codeOf = (r: { ok: boolean; error?: { code: string } }) => r.error?.code;
const ID = 'b'.repeat(64);
const matte = (start = 0, end = 30 * S): ClipMatte => ({
  enabled: true,
  resultId: ID,
  modelId: MATTE_MODEL_ID,
  pipelineVersion: MATTE_PIPELINE_VERSION,
  rangeStartUs: start,
  rangeEndUs: end,
});

/** Mídia de 20 min com clipe aparado em [inS, outS). */
function trimmed(inS: number, outS: number, speed = 1): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  p = unwrap(addAsset(p, LONG));
  p = unwrap(addAsset(p, AUDIO));
  p = unwrap(
    insertClip(p, {
      trackId: p.tracks.find((t) => t.name === 'Vídeo 1')!.id,
      assetId: LONG.id,
      timelineStartUs: 0,
      clipId: cid(1),
    }),
  );
  return {
    ...p,
    clips: p.clips.map((c) => ({ ...c, sourceInUs: inS * S, sourceOutUs: outS * S, speed })),
  };
}
const clip = (p: Project) => p.clips.find((c) => c.id === cid(1))!;
const withMatte = () => unwrap(setClipMatte(trimmed(0, 30), cid(1), matte()));

describe('elegibilidade (T4, CA-006-01/02/03)', () => {
  it('30 s de um vídeo de 20 min: processa só o trecho', () => {
    expect(unwrap(matteEligibility(trimmed(600, 630), cid(1)))).toMatchObject({
      rangeStartUs: 600 * S,
      rangeEndUs: 630 * S,
      fps: 30,
      frames: 900,
    });
  });

  it('exatamente 60 s é permitido; um microssegundo a mais não', () => {
    expect(matteEligibility(trimmed(0, 60), cid(1)).ok).toBe(true);
    const over = trimmed(0, 60);
    const p = { ...over, clips: over.clips.map((c) => ({ ...c, sourceOutUs: 60 * S + 1 })) };
    const r = matteEligibility(p, cid(1));
    expect(r).toMatchObject({ error: { code: 'MATTE_TOO_LONG', message: MATTE_TOO_LONG_MESSAGE } });
  });

  it('velocidade não contorna o limite, em nenhum sentido', () => {
    // 90 s de origem a 2x cabem na timeline, mas não na origem.
    expect(codeOf(matteEligibility(trimmed(0, 90, 2), cid(1)))).toBe('MATTE_TOO_LONG');
    // 40 s de origem a 0,5x cabem na origem, mas viram 80 s na timeline.
    expect(codeOf(matteEligibility(trimmed(0, 40, 0.5), cid(1)))).toBe('MATTE_TOO_LONG');
    expect(matteEligibility(trimmed(0, 30, 0.5), cid(1)).ok).toBe(true);
  });

  it('recusa áudio, mídia ausente, faixa bloqueada e clipe inexistente', () => {
    let p = trimmed(0, 10);
    p = unwrap(
      insertClip(p, {
        trackId: p.tracks.find((t) => t.name === 'Áudio 1')!.id,
        assetId: AUDIO.id,
        timelineStartUs: 0,
        clipId: cid(2),
      }),
    );
    expect(codeOf(matteEligibility(p, cid(2)))).toBe('MATTE_NOT_VIDEO');
    expect(codeOf(matteEligibility(p, cid(9)))).toBe('CLIP_NOT_FOUND');
    const missing = {
      ...p,
      assets: p.assets.map((a) => ({ ...a, status: 'missing' as const })),
    };
    expect(codeOf(matteEligibility(missing, cid(1)))).toBe('MATTE_MEDIA_MISSING');
    const locked = unwrap(setTrackLocked(p, clip(p).trackId, true));
    expect(codeOf(matteEligibility(locked, cid(1)))).toBe('TRACK_LOCKED');
  });
});

describe('quadros e tamanho (T9)', () => {
  it('taxa constante, inteira e limitada', () => {
    expect(matteFps({ num: 42480, den: 1417 }, 30)).toBe(30);
    expect(matteFps({ num: 240, den: 1 }, 30)).toBe(60);
    expect(matteFps(undefined, 25)).toBe(25);
    expect(matteFrameCount(47.2 * S, 30)).toBe(1416);
  });

  it('usa o tamanho de exibição: vídeo de celular em pé troca largura e altura', () => {
    expect(matteFrameSize(1024, 576, -90)).toEqual({ width: 576, height: 1024 });
    expect(matteFrameSize(1024, 576, 180)).toEqual({ width: 1024, height: 576 });
    expect(matteFrameSize(720, 576, 0, 16 / 15)).toEqual({ width: 768, height: 576 });
  });

  it('limita o lado maior e mantém dimensões pares', () => {
    expect(matteFrameSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    const odd = matteFrameSize(1001, 563);
    expect(odd.width % 2).toBe(0);
    expect(odd.height % 2).toBe(0);
  });

  it('resolução interna proporcional ao lado maior', () => {
    expect(matteDownsampleRatio(576, 1024)).toBe(0.5);
    expect(matteDownsampleRatio(1920, 1080)).toBeCloseTo(0.2667, 3);
    expect(matteDownsampleRatio(320, 240)).toBe(1);
  });
});

describe('identidade (T5, CA-006-13)', () => {
  const base: MatteIdentity = {
    fingerprint: 'f'.repeat(64),
    rangeStartUs: 0,
    rangeEndUs: 10 * S,
    fps: 30,
    width: 576,
    height: 1024,
    downsampleRatio: 0.5,
    modelSha256: 'a'.repeat(64),
    pipelineVersion: 1,
  };

  it('estável para a mesma entrada', () => {
    expect(matteResultId({ ...base })).toBe(matteResultId(base));
    expect(matteResultId(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['conteúdo da mídia', { fingerprint: 'e'.repeat(64) }],
    ['trecho', { rangeEndUs: 11 * S }],
    ['modelo', { modelSha256: 'c'.repeat(64) }],
    ['versão do processamento', { pipelineVersion: 2 }],
    ['resolução', { width: 288 }],
    ['quadros', { fps: 25 }],
    ['resolução interna', { downsampleRatio: 0.25 }],
  ])('muda com %s', (_label, change) => {
    expect(matteResultId({ ...base, ...change })).not.toBe(matteResultId(base));
  });

  it('não depende de nome de arquivo nem de caminho', async () => {
    const source = await readFile('src/main/matting/matte-cache.ts', 'utf8');
    const start = source.indexOf('export const matteResultId');
    const body = source.slice(start, source.indexOf('export class MatteCache'));
    expect(body).toContain('i.fingerprint');
    expect(body).not.toMatch(/path|name/i);
  });
});

describe('estado do efeito (T6, T15, CA-006-14)', () => {
  it('valida o formato persistido', () => {
    expect(isValidClipMatte(matte())).toBe(true);
    expect(isValidClipMatte({ ...matte(), resultId: '../../etc' })).toBe(false);
    expect(isValidClipMatte({ ...matte(), rangeEndUs: 0 })).toBe(false);
    expect(isValidClipMatte({ ...matte(), enabled: 'sim' })).toBe(false);
  });

  it('liga e desliga sem perder o resultado, com histórico', () => {
    const p = withMatte();
    const off = unwrap(setMatteEnabled(p, cid(1), false));
    expect(clip(off).matte).toMatchObject({ enabled: false, resultId: ID });
    expect(activeMatte(clip(off))).toBeNull();
    const on = unwrap(setMatteEnabled(off, cid(1), true));
    expect(activeMatte(clip(on))?.resultId).toBe(ID);
    const h = commit(createHistory(p), off);
    expect(activeMatte(clip(undo(h).present))).not.toBeNull();
    expect(activeMatte(clip(redo(undo(h)).present))).toBeNull();
    expect(codeOf(setMatteEnabled(trimmed(0, 10), cid(1), true))).toBe('MATTE_NONE');
    expect(codeOf(setMatteEnabled(p, cid(1), true))).toBe('EDIT_NOOP');
  });

  it('respeita o bloqueio da faixa', () => {
    const p = withMatte();
    const locked = unwrap(setTrackLocked(p, clip(p).trackId, true));
    expect(codeOf(setMatteEnabled(locked, cid(1), false))).toBe('TRACK_LOCKED');
  });

  it('não muda áudio, tempo, velocidade nem faixa (R9)', () => {
    const before = trimmed(0, 30);
    const after = unwrap(setClipMatte(before, cid(1), matte()));
    const { matte: _m, ...rest } = clip(after);
    void _m;
    const { matte: _n, ...original } = clip(before);
    void _n;
    expect(rest).toEqual(original);
    expect(after.tracks).toEqual(before.tracks);
    expect(after.assets).toEqual(before.assets);
  });
});

describe('invalidação e reaproveitamento (T11, CA-006-13)', () => {
  it('mover, escalar, velocidade, volume e mute mantêm o resultado válido', () => {
    let p = withMatte();
    p = unwrap(moveClip(p, cid(1), 40 * S));
    p = unwrap(setClipTransform(p, cid(1), { scale: 0.5, x: 10 }));
    p = unwrap(setTrackVolume(p, clip(p).trackId, 0.5));
    p = unwrap(setTrackMuted(p, clip(p).trackId, true));
    p = unwrap(setClipSpeed(p, cid(1), 2));
    expect(activeMatte(clip(p))).not.toBeNull();
  });

  it('cortar por dentro reaproveita; dividir mantém nos dois lados', () => {
    const p = unwrap(trimClipEnd(withMatte(), cid(1), 20 * S));
    expect(matteCovers(clip(p).matte!, clip(p))).toBe(true);
    const parts = unwrap(splitClip(p, cid(1), 10 * S, () => cid(2)));
    expect(parts.clips.every((c) => activeMatte(c)?.resultId === ID)).toBe(true);
  });

  it('ampliar além do trecho processado invalida, sem aplicar máscara velha', () => {
    const narrow = unwrap(setClipMatte(trimmed(10, 20), cid(1), matte(10 * S, 20 * S)));
    const wider = unwrap(trimClipEnd(narrow, cid(1), 15 * S));
    const c = clip(wider);
    expect(matteIsStale(c)).toBe(true);
    expect(activeMatte(c)).toBeNull();
  });

  it('versão antiga do processamento ou outro modelo invalidam', () => {
    const c = clip(withMatte());
    expect(matteIsStale({ ...c, matte: { ...matte(), pipelineVersion: 0 } })).toBe(true);
    expect(matteIsStale({ ...c, matte: { ...matte(), modelId: 'outro' } })).toBe(true);
  });
});

describe('persistência (T6, CA-006-18/25)', () => {
  it('salva só identidade, sem pixels nem detalhes do processo', () => {
    const json = serializeProject(withMatte());
    expect(unwrap(parseProject(json)).clips[0]!.matte).toEqual(matte());
    expect(json.length).toBeLessThan(5000);
    expect(json).not.toMatch(/percent|pid|base64/i);
  });

  it('schema 4 migra sem efeito e preserva o resto', () => {
    const raw = JSON.parse(serializeProject(trimmed(0, 10)));
    raw.schemaVersion = 4;
    for (const c of raw.clips) delete c.matte;
    raw.clips[0].extra = 'mantido';
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p.schemaVersion).toBe(8);
    expect(p.clips[0]).toMatchObject({ matte: null, extra: 'mantido' });
    expect(validateProject(p)).toEqual([]);
  });

  it('rejeita efeito malformado no arquivo', () => {
    const raw = JSON.parse(serializeProject(withMatte()));
    raw.clips[0].matte.resultId = 'x';
    expect(codeOf(parseProject(JSON.stringify(raw)))).toBe('PROJECT_INVALID');
  });

  it('remover o clipe não deixa referências no projeto', () => {
    expect(unwrap(removeClip(withMatte(), cid(1))).clips).toEqual([]);
  });
});

describe('plano e comando de exportação (T18, T19)', () => {
  it('efeito ligado vira camada com alfa lida do resultado, no ponto certo', () => {
    const p = unwrap(setClipMatte(trimmed(10, 20), cid(1), matte(5 * S, 25 * S)));
    const plan = unwrap(buildRenderPlan(p));
    expect(plan.mattes).toEqual([{ resultId: ID, assetId: LONG.id, path: LONG.path }]);
    expect(plan.video[0]).toMatchObject({
      kind: 'layers',
      layers: [{ matte: { resultId: ID, offsetUs: 5 * S } }],
    });
    expect(plan.media.find((m) => m.assetId === LONG.id)?.needsVideo).toBe(false);

    const cmd = buildRenderCommand(
      plan,
      () => 'orig.mp4',
      () => 'cut.webm',
    );
    const at = cmd.inputArgs.indexOf('cut.webm');
    expect(cmd.inputArgs.slice(at - 7, at + 1)).toEqual([
      '-c:v', 'libvpx-vp9', '-ss', '5.000000', '-t', '10.200000', '-i', 'cut.webm',
    ]); // prettier-ignore
    expect(cmd.filterGraph).toContain('format=yuva420p');
    expect(cmd.filterGraph).not.toContain('pad=w=');
  });

  it('efeito desligado volta à mídia original, sem resultado', () => {
    const plan = unwrap(buildRenderPlan(unwrap(setMatteEnabled(withMatte(), cid(1), false))));
    expect(plan.mattes).toEqual([]);
    expect(plan.video[0]).toMatchObject({ kind: 'clip', matte: null });
  });

  it('efeito ligado e desatualizado bloqueia: nunca sai o fundo original em silêncio', () => {
    const narrow = unwrap(setClipMatte(trimmed(10, 20), cid(1), matte(10 * S, 20 * S)));
    const wider = unwrap(trimClipEnd(narrow, cid(1), 15 * S));
    expect(codeOf(buildRenderPlan(wider))).toBe('EXPORT_MATTE_STALE');
    const off = unwrap(setMatteEnabled(wider, cid(1), false));
    expect(buildRenderPlan(off).ok).toBe(true);
  });

  it('áudio do clipe continua vindo da mídia original', () => {
    const plan = unwrap(buildRenderPlan(withMatte()));
    expect(plan.audio).toHaveLength(1);
    expect(plan.media[0]).toMatchObject({ needsAudio: true });
  });
});

describe('segurança (T26)', () => {
  it('nenhum código do app faz rede ou baixa pesos', async () => {
    for (const file of ['matte-service.ts', 'matte-worker.ts', 'matte-cache.ts']) {
      const source = await readFile(`src/main/matting/${file}`, 'utf8');
      expect(source).not.toMatch(/\bfetch\(|https?:\/\/|node:https?|node:net/);
      expect(source).not.toContain('shell: true');
    }
  });

  it('worker fora do renderer e proteções do Electron mantidas', async () => {
    const main = await readFile('src/main/main.ts', 'utf8');
    expect(main).toContain('contextIsolation: true');
    expect(main).toContain('sandbox: true');
    const dialog = await readFile('src/renderer/components/MatteDialog.tsx', 'utf8');
    expect(dialog).not.toContain('onnxruntime');
  });
});
