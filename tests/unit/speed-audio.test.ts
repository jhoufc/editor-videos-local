import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  setClipSpeed,
  setTrackMuted,
  setTrackVolume,
  splitClip,
  trimClipEnd,
  trimLimits,
} from '../../src/domain/edit';
import { describeInstant, resolveAudioSources, resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  clipTimelineDurationUs,
  clipTimelineEndUs,
  createProject,
  insertClip,
  SPEED_PRESETS,
  validateProject,
  type MediaAsset,
  type Project,
} from '../../src/domain/project';
import { checkRelink, relinkAsset } from '../../src/domain/relink';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { thumbnailTiles } from '../../src/domain/thumbnails';
import {
  currentProject,
  editorReducer,
  type EditorDocument,
} from '../../src/renderer/editor/editor-state';
import {
  CLIPPER_CEILING,
  CLIPPER_KNEE,
  compressorMakeupGain,
  DRIFT,
  LIMITER,
  MAKEUP_COMPENSATION,
  mediaErrorMessage,
  nudgedRate,
  softClipCurve,
} from '../../src/renderer/playback/mix';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const NARR = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-0000000000b1', path: 'C:\\m\\narr.mp4' }); // 10 s, com áudio
const MUTE_VIDEO = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-0000000000b2',
  path: 'C:\\m\\mudo.mp4',
  audio: false,
});
const MUSIC: MediaAsset = {
  id: 'aaaaaaaa-0000-4000-8000-0000000000b3',
  path: 'C:\\m\\musica.wav',
  kind: 'audio',
  durationUs: 8 * S,
  audio: true,
  status: 'ready',
};
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

function setup() {
  let p = createProject({ initialTracks: 'default', name: 'Velocidade', newId: sequentialIds() });
  for (const a of [NARR, MUTE_VIDEO, MUSIC]) p = unwrap(addAsset(p, a));
  const id = (n: string) => p.tracks.find((t) => t.name === n)!.id;
  return { p, V1: id('Vídeo 1'), V2: id('Vídeo 2'), A1: id('Áudio 1'), A2: id('Áudio 2') };
}
const put = (p: Project, trackId: string, assetId: string, startUs: number, clipId: string) =>
  unwrap(insertClip(p, { trackId, assetId, timelineStartUs: startUs, clipId }));

describe('setClipSpeed (CA-004-01/02, D-034)', () => {
  it('10 s de origem: 2x ocupa 5 s, 0,5x ocupa 20 s, preservando o trecho de origem', () => {
    const { p, V1 } = setup();
    const a = put(p, V1, NARR.id, 0, cid(1));
    const fast = unwrap(setClipSpeed(a, cid(1), 2)).clips[0]!;
    expect(clipTimelineDurationUs(fast)).toBe(5 * S);
    expect(fast).toMatchObject({ sourceInUs: 0, sourceOutUs: 10 * S, timelineStartUs: 0 });
    const slow = unwrap(setClipSpeed(a, cid(1), 0.5)).clips[0]!;
    expect(clipTimelineDurationUs(slow)).toBe(20 * S);
  });

  it('todos os presets são aceitos e a duração é determinística', () => {
    const { p, V1 } = setup();
    const a = put(p, V1, NARR.id, 0, cid(1));
    const durations = SPEED_PRESETS.filter((s) => s !== 1).map((s) =>
      clipTimelineDurationUs(unwrap(setClipSpeed(a, cid(1), s)).clips[0]!),
    );
    expect(durations).toEqual([20 * S, 13_333_333, 8 * S, 6_666_667, 5 * S]);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.49, 2.01])('rejeita %s', (speed) => {
    const { p, V1 } = setup();
    const a = put(p, V1, NARR.id, 0, cid(1));
    expect(setClipSpeed(a, cid(1), speed)).toMatchObject({
      ok: false,
      error: { code: 'SPEED_INVALID' },
    });
  });

  it('rejeita por inteiro quando a nova duração colide com o próximo clipe (sem ripple)', () => {
    const { p, V1 } = setup();
    const a = put(put(p, V1, NARR.id, 0, cid(1)), V1, MUTE_VIDEO.id, 12 * S, cid(2));
    expect(setClipSpeed(a, cid(1), 0.5)).toMatchObject({ error: { code: 'SPEED_OVERLAP' } });
    expect(setClipSpeed(a, cid(1), 0.75).ok).toBe(false); // 13,3 s > 12 s
    expect(unwrap(setClipSpeed(a, cid(1), 2)).clips.find((c) => c.id === cid(2))).toMatchObject({
      timelineStartUs: 12 * S, // vizinho não se move
    });
    expect(setClipSpeed(a, cid(1), 1)).toMatchObject({ error: { code: 'EDIT_NOOP' } });
  });

  it('dividir e aparar clipe acelerado mantém contiguidade e limites da mídia', () => {
    const { p, V1 } = setup();
    const fast = unwrap(setClipSpeed(put(p, V1, NARR.id, 0, cid(1)), cid(1), 2)); // 0–5 s
    const split = unwrap(splitClip(fast, cid(1), 2 * S, () => cid(2)));
    const [left, right] = split.clips;
    expect(left).toMatchObject({ sourceInUs: 0, sourceOutUs: 4 * S });
    expect(right).toMatchObject({ sourceInUs: 4 * S, sourceOutUs: 10 * S, timelineStartUs: 2 * S });
    expect(clipTimelineEndUs(right!)).toBe(5 * S);
    // Aparo do fim: limite = fim da mídia convertido pela velocidade.
    expect(unwrap(trimLimits(split, cid(2))).endMaxUs).toBe(5 * S);
    const trimmed = unwrap(trimClipEnd(split, cid(2), 4 * S));
    expect(trimmed.clips.find((c) => c.id === cid(2))).toMatchObject({ sourceOutUs: 8 * S });
    // Miniaturas seguem o mapeamento acelerado.
    const tiles = thumbnailTiles(right!, { pxPerSecond: 80 }, 40); // ladrilho = 0,5 s de timeline
    expect(tiles.slice(0, 2).map((t) => t.sourceUs)).toEqual([4 * S, 5 * S]);
  });

  it('desfazer/refazer de velocidade restaura a duração', () => {
    const { p, V1 } = setup();
    const a = put(p, V1, NARR.id, 0, cid(1));
    let s = editorReducer(null, { type: 'load', project: a, fileName: null }) as EditorDocument;
    s = editorReducer(s, { type: 'apply', project: unwrap(setClipSpeed(a, cid(1), 2)) })!;
    s = editorReducer(s, { type: 'undo' })!;
    expect(currentProject(s).clips[0]!.speed).toBe(1);
    s = editorReducer(s, { type: 'redo' })!;
    expect(clipTimelineDurationUs(currentProject(s).clips[0]!)).toBe(5 * S);
  });
});

describe('contrato de reprodução (T2, docs/14)', () => {
  it('imagem da camada superior; som de TODAS as faixas com clipe ativo (áudio encoberto, D-035)', () => {
    const { p, V1, V2, A1 } = setup();
    const a = put(
      put(put(p, V1, NARR.id, 0, cid(1)), V2, MUTE_VIDEO.id, 0, cid(2)),
      A1,
      MUSIC.id,
      0,
      cid(3),
    );
    const at = describeInstant(a, 3 * S);
    expect(at.video).toMatchObject({ kind: 'clip', clip: { id: cid(2) } }); // imagem de cima
    // V2 não tem áudio; V1 (encoberto) e A1 tocam; nada duplicado.
    expect(at.audio.map((s) => s.clip.id)).toEqual([cid(1), cid(3)]);
    expect(new Set(at.audio.map((s) => s.asset.id)).size).toBe(at.audio.length);
  });

  it('mapeia tempo da timeline → mídia pela velocidade e respeita [início, fim)', () => {
    const { p, V1 } = setup();
    const a = unwrap(setClipSpeed(put(p, V1, NARR.id, 2 * S, cid(1)), cid(1), 2)); // 2–7 s
    expect(resolveAudioSources(a, 3 * S)[0]).toMatchObject({
      sourceUs: 2 * S,
      speed: 2,
      clipEndUs: 7 * S,
    });
    expect(resolvePreview(a, 3 * S)).toMatchObject({ kind: 'clip', sourceUs: 2 * S });
    expect(resolveAudioSources(a, 7 * S)).toEqual([]); // fim exclusivo
    expect(resolveAudioSources(a, 2 * S)[0]!.sourceUs).toBe(0); // início inclusivo
  });

  it('borda: clipe que começa onde outro termina vale no instante da borda', () => {
    const { p, A1 } = setup();
    const a = put(put(p, A1, MUSIC.id, 0, cid(1)), A1, MUSIC.id, 8 * S, cid(2));
    expect(resolveAudioSources(a, 8 * S)[0]!.clip.id).toBe(cid(2));
  });

  it('ganho = volume da faixa; mudo = 0', () => {
    const { p, V1 } = setup();
    let a = put(p, V1, NARR.id, 0, cid(1));
    a = unwrap(setTrackVolume(a, V1, 0.5));
    expect(resolveAudioSources(a, S)[0]!.gain).toBe(0.5);
    a = unwrap(setTrackMuted(a, V1, true));
    expect(resolveAudioSources(a, S)[0]!.gain).toBe(0);
  });
});

describe('volume e mute de faixa (T8)', () => {
  it('valida intervalo, rejeita sem mudança e é desfazível', () => {
    const { p, V1 } = setup();
    expect(setTrackVolume(p, V1, 2.5)).toMatchObject({ error: { code: 'VOLUME_INVALID' } });
    expect(setTrackVolume(p, V1, -0.1)).toMatchObject({ error: { code: 'VOLUME_INVALID' } });
    expect(setTrackVolume(p, V1, Number.NaN).ok).toBe(false);
    expect(setTrackVolume(p, V1, 1)).toMatchObject({ error: { code: 'EDIT_NOOP' } });
    expect(setTrackMuted(p, 'x', true)).toMatchObject({ error: { code: 'TRACK_NOT_FOUND' } });
    const loud = unwrap(setTrackVolume(p, V1, 2));
    expect(loud.tracks.find((t) => t.id === V1)!.volume).toBe(2);
    let s = editorReducer(null, { type: 'load', project: p, fileName: null }) as EditorDocument;
    s = editorReducer(s, { type: 'apply', project: unwrap(setTrackMuted(p, V1, true)) })!;
    s = editorReducer(s, { type: 'undo' })!;
    expect(currentProject(s).tracks.find((t) => t.id === V1)!.muted).toBe(false);
  });
});

describe('schema 2 e migração (D-036, CA-004-12/13)', () => {
  it('projeto da CARTA 001 (schema 1) migra para 2 com volume 1, sem perder campos', () => {
    const text = readFileSync(
      new URL('../fixtures/projeto-carta-001.clarocut', import.meta.url),
      'utf8',
    );
    const raw = JSON.parse(text);
    raw.extra = 'mantido';
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p.schemaVersion).toBe(7);
    expect(p.tracks.every((t) => t.volume === 1)).toBe(true);
    expect((p as unknown as { extra: string }).extra).toBe('mantido');
    expect(validateProject(p)).toEqual([]);
  });

  it('velocidade, volume e mute sobrevivem a salvar/abrir', () => {
    const { p, V1 } = setup();
    let a = unwrap(setClipSpeed(put(p, V1, NARR.id, 0, cid(1)), cid(1), 1.5));
    a = unwrap(setTrackMuted(unwrap(setTrackVolume(a, V1, 0.25)), V1, true));
    expect(parseProject(serializeProject(a))).toEqual({ ok: true, value: a });
  });

  it('rejeita volume inválido no arquivo e schema futuro', () => {
    const { p } = setup();
    const raw = JSON.parse(serializeProject(p));
    raw.tracks[0].volume = 9;
    expect(parseProject(JSON.stringify(raw))).toMatchObject({ error: { code: 'PROJECT_INVALID' } });
    expect(parseProject(JSON.stringify({ schemaVersion: 99 }))).toMatchObject({
      error: { code: 'PROJECT_SCHEMA_NEWER' },
    });
  });
});

describe('religação (T12, D-038)', () => {
  const probed = {
    kind: 'video' as const,
    durationUs: 10 * S,
    width: 1920,
    height: 1080,
    audio: true,
  };
  const used = () => {
    const { p, V1 } = setup();
    const a = put(p, V1, NARR.id, 0, cid(1));
    return {
      ...a,
      assets: a.assets.map((x) => (x.id === NARR.id ? { ...x, status: 'missing' as const } : x)),
    };
  };

  it('aceita substituto compatível com outro nome e preserva os clipes', () => {
    const a = used();
    const next = unwrap(
      relinkAsset(a, NARR.id, 'D:\\novo\\outro nome.mov', { ...probed, durationUs: 12 * S }),
    );
    expect(next.assets.find((x) => x.id === NARR.id)).toMatchObject({
      path: 'D:\\novo\\outro nome.mov',
      status: 'ready',
      durationUs: 12 * S,
    });
    expect(next.clips).toEqual(a.clips);
    expect(
      unwrap(checkRelink(a, NARR.id, 'D:\\x.mp4', { ...probed, width: 640, height: 360 })).warnings,
    ).toHaveLength(1);
  });

  it.each([
    ['tipo diferente', { ...probed, kind: 'audio' as const }, 'RELINK_KIND'],
    ['mais curto que o trecho usado', { ...probed, durationUs: 9 * S }, 'RELINK_TOO_SHORT'],
    ['sem áudio quando o original tinha', { ...probed, audio: false }, 'RELINK_NO_AUDIO'],
  ])('rejeita %s sem alterar o projeto', (_l, p2, code) => {
    const a = used();
    expect(relinkAsset(a, NARR.id, 'D:\\x.mp4', p2)).toMatchObject({ ok: false, error: { code } });
  });

  it('rejeita arquivo que já é outra mídia do projeto', () => {
    const a = used();
    expect(checkRelink(a, NARR.id, MUSIC.path, probed)).toMatchObject({
      error: { code: 'RELINK_DUPLICATE' },
    });
  });
});

describe('mixagem: curva de segurança, makeup e desvio (D-037, D-039)', () => {
  it('clipper: identidade abaixo do joelho, nunca alcança 1,0, monotônico', () => {
    const curve = softClipCurve(4097);
    const at = (x: number) => curve[Math.round(((x + 1) / 2) * 4096)]!;
    expect(at(0.5)).toBeCloseTo(0.5, 3);
    expect(at(-0.85)).toBeCloseTo(-0.85, 3);
    expect(Math.max(...curve.map(Math.abs))).toBeLessThan(CLIPPER_CEILING);
    expect(Math.max(...curve.map(Math.abs))).toBeGreaterThan(CLIPPER_KNEE);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
  });

  it('compensação anula o makeup automático do compressor (+1,71 dB)', () => {
    const makeup = compressorMakeupGain(LIMITER.thresholdDb, LIMITER.ratio);
    expect(makeup).toBeCloseTo(1.2176, 3); // medido no app: 0,609 / 0,500 = 1,218
    expect(makeup * MAKEUP_COMPENSATION).toBeCloseTo(1, 10);
  });

  it('correção suave de desvio: sem ajuste na tolerância, limitada a ±4%', () => {
    expect(nudgedRate(1.5, 0.03)).toBe(1.5);
    expect(nudgedRate(1, 0.1)).toBeCloseTo(0.96, 5); // voz adiantada → desacelera
    expect(nudgedRate(1, -0.06)).toBeCloseTo(1.03, 5);
    expect(nudgedRate(2, -5)).toBeCloseTo(2 * (1 + DRIFT.maxNudge), 5);
  });

  it('mensagens distinguem codec, decodificação e leitura', () => {
    expect(mediaErrorMessage('audio', 4)).toContain('não suporta o áudio');
    expect(mediaErrorMessage('video', 3)).toContain('decodificar o vídeo');
    expect(mediaErrorMessage('audio', 2)).toContain('sem permissão');
  });
});
