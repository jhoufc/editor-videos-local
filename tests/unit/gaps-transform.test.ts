/** Lacunas e transformações no domínio (CARTA 005.2, T20/T21). */
import { describe, expect, it } from 'vitest';
import { buildRenderCommand } from '../../src/adapters/ffmpeg/render-command';
import {
  centerClip,
  moveClip,
  resetClipTransform,
  setClipSpeed,
  setClipTransform,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from '../../src/domain/edit';
import {
  closeGap,
  closeGapAllTracks,
  emptyRegionAt,
  globalGapImpact,
  isGap,
  trackGaps,
} from '../../src/domain/gaps';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import {
  addAsset,
  clipTimelineDurationUs,
  createProject,
  insertClip,
  validateProject,
  type Clip,
  type Project,
} from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import {
  clampScale,
  clampTransform,
  DEFAULT_TRANSFORM,
  fittedSize,
  isValidScale,
  isValidTransform,
  previewCss,
  scaleFromDrag,
  screenDeltaToCanvas,
  transformedBox,
  visibleBox,
} from '../../src/domain/transform';
import {
  currentProject,
  editorReducer,
  selectedClip,
  selectedGap,
  type EditorDocument,
} from '../../src/renderer/editor/editor-state';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const CANVAS = { width: 1920, height: 1080 };
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VIDEO = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-000000000001' });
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

function base(): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  p = unwrap(addAsset(p, VIDEO));
  return unwrap(addAsset(p, AUDIO));
}
const trackId = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;
const put = (p: Project, name: string, startS: number, id: number, assetId = VIDEO.id) =>
  unwrap(
    insertClip(p, {
      trackId: trackId(p, name),
      assetId,
      timelineStartUs: startS * S,
      clipId: cid(id),
    }),
  );
const clip = (p: Project, id: number) => p.clips.find((c) => c.id === cid(id))!;
const shape = (c: Clip) => ({
  in: c.sourceInUs,
  out: c.sourceOutUs,
  speed: c.speed,
  duration: clipTimelineDurationUs(c),
  transform: c.transform,
});

describe('detecção de lacunas (T2, T20)', () => {
  it('detecta lacuna entre dois clipes com vizinhos e duração', () => {
    const p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 13, 2);
    const v1 = trackId(p, 'Vídeo 1');
    expect(trackGaps(p, v1)).toEqual([
      {
        kind: 'between',
        trackId: v1,
        startUs: 10 * S,
        endUs: 13 * S,
        durationUs: 3 * S,
        previousClipId: cid(1),
        nextClipId: cid(2),
        closable: true,
        coveredElsewhere: false,
      },
    ]);
  });

  it('detecta lacuna no início da faixa', () => {
    const p = put(base(), 'Vídeo 1', 4, 1);
    const [gap] = trackGaps(p, trackId(p, 'Vídeo 1'));
    expect(gap).toMatchObject({ kind: 'leading', startUs: 0, endUs: 4 * S, previousClipId: null });
  });

  it('clipes adjacentes não têm lacuna', () => {
    const p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 10, 2);
    expect(trackGaps(p, trackId(p, 'Vídeo 1'))).toEqual([]);
  });

  it('espaço após o último clipe e faixa vazia não são fecháveis', () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    const after = emptyRegionAt(p, trackId(p, 'Vídeo 1'), 20 * S);
    expect(after).toMatchObject({ kind: 'trailing', closable: false, startUs: 10 * S });
    expect(isGap(after)).toBe(false);
    expect(emptyRegionAt(p, trackId(p, 'Vídeo 2'), S)).toMatchObject({
      kind: 'empty-track',
      closable: false,
    });
  });

  it('sobre um clipe não há região; a borda final do clipe já é vazia', () => {
    const p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 13, 2);
    const v1 = trackId(p, 'Vídeo 1');
    expect(emptyRegionAt(p, v1, 5 * S)).toBeNull();
    expect(emptyRegionAt(p, v1, 10 * S)).toMatchObject({ kind: 'between' });
    expect(emptyRegionAt(p, v1, 13 * S)).toBeNull();
  });

  it('marca intervalo vazio aqui mas com conteúdo em outra faixa', () => {
    const p = put(put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 14, 2), 'Vídeo 2', 11, 3);
    expect(trackGaps(p, trackId(p, 'Vídeo 1'))[0]).toMatchObject({ coveredElsewhere: true });
  });

  it('a sequência termina no último clipe, sem espaço arbitrário', () => {
    const p = put(base(), 'Vídeo 1', 2, 1);
    expect(unwrap(buildRenderPlan(p)).durationUs).toBe(12 * S);
  });
});

describe('fechar lacuna nesta faixa (T4, CA-0052-02/03/04)', () => {
  const setup = () => {
    let p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 13, 2);
    p = put(p, 'Vídeo 1', 30, 3);
    p = unwrap(setClipSpeed(p, cid(2), 2));
    p = unwrap(trimClipStart(p, cid(2), 14 * S));
    p = unwrap(setClipTransform(p, cid(2), { scale: 1.5, x: 40 }));
    return put(p, 'Vídeo 2', 12, 4);
  };

  it('desloca só os clipes posteriores da faixa, preservando duração, origem e velocidade', () => {
    const p = setup();
    const v1 = trackId(p, 'Vídeo 1');
    const next = unwrap(closeGap(p, v1, 10 * S));
    expect(clip(next, 2).timelineStartUs).toBe(10 * S);
    expect(clip(next, 3).timelineStartUs).toBe(26 * S); // mesmo delta de 4 s
    expect(shape(clip(next, 2))).toEqual(shape(clip(p, 2)));
    expect(shape(clip(next, 3))).toEqual(shape(clip(p, 3)));
    expect(clip(next, 1)).toEqual(clip(p, 1));
    expect(validateProject(next)).toEqual([]);
  });

  it('não altera outras faixas', () => {
    const p = setup();
    const next = unwrap(closeGap(p, trackId(p, 'Vídeo 1'), 10 * S));
    expect(clip(next, 4)).toBe(clip(p, 4));
  });

  it('funciona com lacuna no início', () => {
    const p = put(base(), 'Áudio 1', 3, 1, AUDIO.id);
    const next = unwrap(closeGap(p, trackId(p, 'Áudio 1'), 0));
    expect(clip(next, 1).timelineStartUs).toBe(0);
  });

  it('recusa ponto sem lacuna, fim da faixa e faixa inexistente', () => {
    const p = setup();
    const v1 = trackId(p, 'Vídeo 1');
    expect(closeGap(p, v1, 11 * S)).toMatchObject({ error: { code: 'GAP_NOT_FOUND' } });
    expect(closeGap(p, v1, 100 * S)).toMatchObject({ error: { code: 'GAP_NOT_FOUND' } });
    expect(closeGap(p, cid(999), 0)).toMatchObject({ error: { code: 'TRACK_NOT_FOUND' } });
  });

  it('adjacência é exata mesmo com fim fora da grade de quadros', () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = unwrap(trimClipEnd(p, cid(1), 4 * S));
    p = unwrap(setClipSpeed(p, cid(1), 1.5)); // fim fora da grade
    p = put(p, 'Vídeo 1', 6, 2);
    const v1 = trackId(p, 'Vídeo 1');
    const [gap] = trackGaps(p, v1);
    const next = unwrap(closeGap(p, v1, gap!.startUs));
    expect(clip(next, 2).timelineStartUs).toBe(gap!.startUs);
    expect(trackGaps(next, v1)).toEqual([]);
  });

  it('é uma entrada do histórico: desfazer e refazer restauram exatamente', () => {
    const p = setup();
    const next = unwrap(closeGap(p, trackId(p, 'Vídeo 1'), 10 * S));
    const h = commit(createHistory(p), next);
    expect(h.past).toHaveLength(1);
    expect(undo(h).present).toBe(p);
    expect(redo(undo(h)).present).toBe(next);
  });
});

describe('fechar lacuna em todas as faixas (T5, D-063)', () => {
  it('com o intervalo livre em todas as faixas, preserva o sincronismo relativo', () => {
    let p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 14, 2);
    p = put(p, 'Áudio 1', 16, 3, AUDIO.id);
    p = put(p, 'Vídeo 2', 2, 4);
    const v1 = trackId(p, 'Vídeo 1');
    p = unwrap(moveClip(p, cid(4), 0));
    const gap = trackGaps(p, v1)[0]!;
    expect(globalGapImpact(p, gap)).toEqual({
      allowed: true,
      blockingTrackIds: [],
      lockedTrackIds: [],
      clipsMoved: 2,
      tracksMoved: 2,
    });
    const next = unwrap(closeGapAllTracks(p, v1, gap.startUs));
    const delta = clip(p, 2).timelineStartUs - clip(next, 2).timelineStartUs;
    expect(delta).toBe(4 * S);
    expect(clip(p, 3).timelineStartUs - clip(next, 3).timelineStartUs).toBe(delta);
    expect(clip(next, 4)).toBe(clip(p, 4));
  });

  it('recusa quando um clipe atravessa o intervalo, sem cortar nada', () => {
    const p = put(put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 14, 2), 'Áudio 1', 8, 3, AUDIO.id);
    const v1 = trackId(p, 'Vídeo 1');
    const gap = trackGaps(p, v1)[0]!;
    expect(globalGapImpact(p, gap)).toMatchObject({
      allowed: false,
      blockingTrackIds: [trackId(p, 'Áudio 1')],
    });
    const result = closeGapAllTracks(p, v1, gap.startUs);
    expect(result).toMatchObject({ error: { code: 'GAP_BLOCKED' } });
    if (!result.ok) expect(result.error.message).toContain('Áudio 1');
  });
});

describe('seleção de lacuna (T19)', () => {
  const load = () => {
    const project = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1', 13, 2);
    const state = editorReducer(null, { type: 'load', project, fileName: null })!;
    return { project, state, v1: trackId(project, 'Vídeo 1') };
  };
  const pick = (s: EditorDocument, trackIdValue: string, atUs: number) =>
    editorReducer(s, { type: 'selectGap', gap: { trackId: trackIdValue, atUs } })!;

  it('lacuna e clipe nunca ficam selecionados juntos', () => {
    const { state, v1 } = load();
    const withClip = editorReducer(state, { type: 'select', clipId: cid(1) })!;
    const withGap = pick(withClip, v1, 11 * S);
    expect(selectedClip(withGap)).toBeUndefined();
    expect(selectedGap(withGap)).toMatchObject({ startUs: 10 * S, endUs: 13 * S });
    const back = editorReducer(withGap, { type: 'select', clipId: cid(2) })!;
    expect(selectedGap(back)).toBeNull();
    expect(selectedClip(back)?.id).toBe(cid(2));
  });

  it('fechar limpa a seleção; desfazer não reativa lacuna antiga', () => {
    const { project, state, v1 } = load();
    const selected = pick(state, v1, 11 * S);
    const closed = editorReducer(selected, {
      type: 'apply',
      project: unwrap(closeGap(project, v1, 10 * S)),
    })!;
    expect(selectedGap(closed)).toBeNull();
    const undone = editorReducer(closed, { type: 'undo' })!;
    expect(currentProject(undone)).toBe(project);
    expect(selectedGap(undone)).toBeNull();
  });

  it('ponto selecionado que deixou de ser lacuna não devolve lacuna', () => {
    const { state, v1 } = load();
    expect(selectedGap(pick(state, v1, 5 * S))).toBeNull();
    expect(selectedGap(pick(state, v1, 99 * S))).toBeNull();
  });
});

describe('escala e posição (T8, T9, T21)', () => {
  it.each([0.1, 0.5, 1, 2.5, 4])('aceita escala %s', (scale) => {
    expect(isValidScale(scale)).toBe(true);
  });

  it.each([0, -1, 0.09, 4.01, NaN, Infinity, -Infinity, '1', null, undefined])(
    'rejeita escala %s',
    (scale) => {
      expect(isValidScale(scale)).toBe(false);
    },
  );

  it('rejeita transformação incompleta, posição fracionária ou fora do limite', () => {
    expect(isValidTransform({ scale: 1, x: 0 })).toBe(false);
    expect(isValidTransform({ scale: 1, x: 0.5, y: 0 })).toBe(false);
    expect(isValidTransform({ scale: 1, x: 9601, y: 0 })).toBe(false);
    expect(isValidTransform({ scale: 1, x: 0, y: -9601 })).toBe(false);
    expect(isValidTransform({ scale: 1, x: 0, y: NaN })).toBe(false);
  });

  it('limita valores contínuos de arraste a um estado sempre válido', () => {
    expect(clampScale(9)).toBe(4);
    expect(clampScale(0.001)).toBe(0.1);
    expect(clampScale(NaN)).toBe(1);
    expect(clampScale(1.23456)).toBe(1.2346);
    const t = clampTransform({ scale: 99, x: -9999.6, y: Infinity });
    expect(t).toEqual({ scale: 4, x: -9600, y: 0 });
    expect(Object.is(clampTransform({ scale: 1, x: -0.2, y: 0 }).x, 0)).toBe(true);
    expect(isValidTransform(t)).toBe(true);
  });

  it('escala 1 é o encaixe sem distorção, para qualquer proporção', () => {
    expect(fittedSize(16 / 9, CANVAS)).toEqual({ width: 1920, height: 1080 });
    expect(fittedSize(4 / 3, CANVAS)).toEqual({ width: 1440, height: 1080 });
    expect(fittedSize(9 / 16, CANVAS).height).toBe(1080);
    expect(fittedSize(9 / 16, CANVAS).width).toBeCloseTo(607.5);
    expect(fittedSize(21 / 9, CANVAS).width).toBe(1920);
  });

  it('a caixa resultante preserva a proporção e segue a posição', () => {
    const aspect = 4 / 3;
    const box = transformedBox(aspect, { scale: 0.5, x: 100, y: -50 }, CANVAS);
    expect(box.width / box.height).toBeCloseTo(aspect);
    expect(box).toEqual({ x: 700, y: 220, width: 720, height: 540 });
  });

  it('calcula a parte visível; totalmente fora resulta em nada', () => {
    const box = transformedBox(16 / 9, { scale: 0.5, x: -700, y: 0 }, CANVAS);
    expect(visibleBox(box, CANVAS)).toEqual({ x: 0, y: 270, width: 740, height: 540 });
    const out = transformedBox(16 / 9, { scale: 0.1, x: 3000, y: 0 }, CANVAS);
    expect(visibleBox(out, CANVAS)).toBeNull();
  });

  it('prévia usa percentuais do canvas: mesmo enquadramento em qualquer janela', () => {
    expect(previewCss(DEFAULT_TRANSFORM, CANVAS)).toBe('');
    expect(previewCss({ scale: 2, x: 192, y: -108 }, CANVAS)).toBe(
      'translate(10.0000%, -10.0000%) scale(2)',
    );
  });

  it('arraste de alça é proporcional à distância e tolera centro exato', () => {
    expect(scaleFromDrag(1, 100, 200)).toBe(2);
    expect(scaleFromDrag(2, 100, 50)).toBe(1);
    expect(scaleFromDrag(1, 100, 100_000)).toBe(4);
    expect(scaleFromDrag(1, 0, 50)).toBe(1);
  });

  it('o mesmo gesto em monitores de tamanhos diferentes dá a mesma posição lógica', () => {
    expect(screenDeltaToCanvas(48, 960, 1920)).toBe(96);
    expect(screenDeltaToCanvas(24, 480, 1920)).toBe(96);
    expect(screenDeltaToCanvas(10, 0, 1920)).toBe(0);
  });
});

describe('transformação no projeto (T12, T21)', () => {
  const setup = () => put(base(), 'Vídeo 1', 0, 1);
  const T = { scale: 1.5, x: 120, y: -80 };

  it('clipe novo nasce no padrão e clipes não compartilham o objeto padrão', () => {
    const p = setup();
    expect(clip(p, 1).transform).toEqual({ scale: 1, x: 0, y: 0 });
    expect(clip(p, 1).transform).not.toBe(DEFAULT_TRANSFORM);
  });

  it('aplica sem alterar tempo, origem nem velocidade', () => {
    const p = setup();
    const next = unwrap(setClipTransform(p, cid(1), T));
    expect(clip(next, 1).transform).toEqual(T);
    expect({ ...clip(next, 1), transform: null }).toEqual({ ...clip(p, 1), transform: null });
  });

  it('atualiza um campo mantendo os outros; igual é EDIT_NOOP', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), T));
    expect(clip(unwrap(setClipTransform(p, cid(1), { x: 5 })), 1).transform).toEqual({
      ...T,
      x: 5,
    });
    expect(setClipTransform(p, cid(1), T)).toMatchObject({ error: { code: 'EDIT_NOOP' } });
  });

  it.each([
    [{ scale: 0 }, 'TRANSFORM_SCALE_INVALID'],
    [{ scale: -1 }, 'TRANSFORM_SCALE_INVALID'],
    [{ scale: NaN }, 'TRANSFORM_SCALE_INVALID'],
    [{ scale: 5 }, 'TRANSFORM_SCALE_INVALID'],
    [{ x: 1.5 }, 'TRANSFORM_POSITION_INVALID'],
    [{ y: 99999 }, 'TRANSFORM_POSITION_INVALID'],
  ])('rejeita %j sem alterar o projeto', (change, code) => {
    const p = setup();
    expect(setClipTransform(p, cid(1), change)).toMatchObject({ error: { code } });
  });

  it('recusa clipe de áudio e clipe inexistente', () => {
    const p = put(base(), 'Áudio 1', 0, 1, AUDIO.id);
    expect(setClipTransform(p, cid(1), { scale: 2 })).toMatchObject({
      error: { code: 'TRANSFORM_NOT_VIDEO' },
    });
    expect(setClipTransform(p, cid(9), { scale: 2 })).toMatchObject({
      error: { code: 'CLIP_NOT_FOUND' },
    });
  });

  it('centralizar mantém a escala; restaurar volta ao padrão', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), T));
    expect(clip(unwrap(centerClip(p, cid(1))), 1).transform).toEqual({ scale: 1.5, x: 0, y: 0 });
    expect(clip(unwrap(resetClipTransform(p, cid(1))), 1).transform).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });
  });

  it('sobrevive a divisão, aparo, movimentação e velocidade', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), T));
    const split = unwrap(splitClip(p, cid(1), 4 * S, () => cid(2)));
    expect(clip(split, 1).transform).toEqual(T);
    expect(clip(split, 2).transform).toEqual(T);
    expect(clip(unwrap(trimClipEnd(p, cid(1), 5 * S)), 1).transform).toEqual(T);
    expect(clip(unwrap(trimClipStart(p, cid(1), 2 * S)), 1).transform).toEqual(T);
    expect(clip(unwrap(moveClip(p, cid(1), 20 * S)), 1).transform).toEqual(T);
    expect(clip(unwrap(setClipSpeed(p, cid(1), 2)), 1).transform).toEqual(T);
    const other = trackId(p, 'Vídeo 2');
    expect(clip(unwrap(moveClip(p, cid(1), 0, other)), 1).transform).toEqual(T);
  });

  it('histórico: uma entrada lógica por confirmação', () => {
    const p = setup();
    const next = unwrap(setClipTransform(p, cid(1), T));
    const h = commit(createHistory(p), next);
    expect(undo(h).present).toBe(p);
    expect(clip(redo(undo(h)).present, 1).transform).toEqual(T);
  });

  it('persiste ao salvar e abrir', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), T));
    expect(parseProject(serializeProject(p))).toEqual({ ok: true, value: p });
  });

  it('arquivo com transformação inválida é rejeitado', () => {
    const raw = JSON.parse(serializeProject(setup()));
    raw.clips[0].transform.scale = 0;
    expect(parseProject(JSON.stringify(raw))).toMatchObject({ error: { code: 'PROJECT_INVALID' } });
  });

  it('migra schema 2 para o padrão, preservando campos desconhecidos', () => {
    const raw = JSON.parse(serializeProject(setup()));
    raw.schemaVersion = 2;
    delete raw.clips[0].transform;
    raw.clips[0].extra = 'mantido';
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p.schemaVersion).toBe(8);
    expect(p.clips[0]!.transform).toEqual({ scale: 1, x: 0, y: 0 });
    expect((p.clips[0] as unknown as { extra: string }).extra).toBe('mantido');
  });
});

describe('transformação no comando FFmpeg (T14)', () => {
  const graph = (p: Project) =>
    buildRenderCommand(unwrap(buildRenderPlan(p)), (id) => `C:\\m\\${id}.mp4`).filterGraph;
  const setup = () => put(base(), 'Vídeo 1', 0, 1);

  it('padrão mantém a cadeia anterior, sem overlay', () => {
    const g = graph(setup());
    expect(g).toContain('scale=w=1920:h=1080:force_original_aspect_ratio=decrease');
    expect(g).toContain('pad=w=1920:h=1080');
    expect(g).not.toContain('overlay');
  });

  it('transformado compõe sobre canvas preto na posição do domínio', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), { scale: 0.5, x: 300, y: -200 }));
    const g = graph(p);
    expect(g).toContain('scale=w=960:h=540:force_original_aspect_ratio=decrease');
    expect(g).toContain('color=c=black:s=1920x1080');
    expect(g).toContain('overlay=x=(W-w)/2+300:y=(H-h)/2-200:');
    expect(g).not.toContain('pad=w=');
  });

  it('o plano leva a transformação dos dois segmentos após dividir', () => {
    let p = unwrap(setClipTransform(setup(), cid(1), { scale: 2 }));
    p = unwrap(splitClip(p, cid(1), 4 * S, () => cid(2)));
    p = unwrap(setClipTransform(p, cid(2), { x: 10 }));
    const segments = unwrap(buildRenderPlan(p)).video;
    expect(segments.map((s) => (s.kind === 'clip' ? s.transform : null))).toEqual([
      { scale: 2, x: 0, y: 0 },
      { scale: 2, x: 10, y: 0 },
    ]);
  });

  it('o filtergraph não contém caminhos de mídia', () => {
    const p = unwrap(setClipTransform(setup(), cid(1), { scale: 2 }));
    expect(graph(p)).not.toContain('C:\\m\\');
  });
});
