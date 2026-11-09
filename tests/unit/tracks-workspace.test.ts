/** Faixas, composição e espaço de trabalho no domínio (CARTA 005.3, T24). */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildRenderCommand } from '../../src/adapters/ffmpeg/render-command';
import {
  aspectLabel,
  canvasSizeProblem,
  formatLabel,
  FORMAT_PRESETS,
  isValidCanvasSize,
  presetOf,
} from '../../src/domain/canvas';
import {
  moveClip,
  removeClip,
  setClipSpeed,
  setClipTransform,
  setProjectFormat,
  setTrackHidden,
  setTrackLocked,
  setTrackMuted,
  setTrackVolume,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from '../../src/domain/edit';
import { closeGap, closeGapAllTracks, globalGapImpact, trackGaps } from '../../src/domain/gaps';
import { guideGeometry, NO_GUIDES, SAFE_MARGIN } from '../../src/domain/guides';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import { insertWithPlacement, planPlacement } from '../../src/domain/placement';
import { resolveAudioSources, resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  clipTimelineEndUs,
  createProject,
  insertClip,
  tracksForDisplay,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { thumbnailTiles } from '../../src/domain/thumbnails';
import {
  addTrackBeside,
  isTrackEmpty,
  moveTrack,
  removableEmptyTracks,
  removeEmptyTracks,
  removeTrack,
  renameTrack,
} from '../../src/domain/tracks';
import {
  MAX_POSITION_X,
  previewCss,
  screenDeltaToCanvas,
  transformedBox,
} from '../../src/domain/transform';
import { isPermissionAllowed } from '../../src/main/permissions';
import { thumbStrideFor } from '../../src/renderer/timeline/types';
import { fullscreenKeyAction } from '../../src/renderer/workspace/fullscreen-keys';
import {
  clampTrackHeight,
  DEFAULT_PREFS,
  DEFAULT_TRACK_HEIGHT,
  MAX_REMEMBERED_PROJECTS,
  MAX_TRACK_HEIGHT,
  MIN_TRACK_HEIGHT,
  parseWorkspacePrefs,
  trackViewOf,
  withAllTrackViews,
  withTrackView,
} from '../../src/renderer/workspace/workspace-prefs';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VIDEO = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-000000000001', audio: true });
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
const idsFrom = (n: number) => () => `eeeeeeee-0000-4000-8000-${String(n++).padStart(12, '0')}`;
const codeOf = (r: { ok: boolean; error?: { code: string } }) => r.error?.code;

function base(): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  p = unwrap(addAsset(p, VIDEO));
  return unwrap(addAsset(p, AUDIO));
}
const trackId = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;
const track = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!;
const put = (p: Project, name: string, startS: number, id: number, assetId = VIDEO.id) =>
  unwrap(
    insertClip(p, {
      trackId: trackId(p, name),
      assetId,
      timelineStartUs: startS * S,
      clipId: cid(id),
    }),
  );
const lock = (p: Project, name: string) => unwrap(setTrackLocked(p, trackId(p, name), true));
const hide = (p: Project, name: string) => unwrap(setTrackHidden(p, trackId(p, name), true));

describe('faixas vazias (T3, CA-0053-01/02)', () => {
  it('vazia é ausência de clipes no modelo, não aparência', () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    expect(isTrackEmpty(p, trackId(p, 'Vídeo 1'))).toBe(false);
    expect(isTrackEmpty(p, trackId(p, 'Vídeo 2'))).toBe(true);
    // Oculta e muda continua ocupada: não vira candidata à remoção.
    const hidden = hide(p, 'Vídeo 1');
    const muted = unwrap(setTrackMuted(hidden, trackId(p, 'Vídeo 1'), true));
    expect(removableEmptyTracks(muted).map((t) => t.name)).not.toContain('Vídeo 1');
  });

  it('remove uma faixa vazia sem tocar nas mídias', () => {
    const p = base();
    const next = unwrap(removeTrack(p, trackId(p, 'Áudio 2')));
    expect(next.tracks.map((t) => t.name)).not.toContain('Áudio 2');
    expect(next.assets).toEqual(p.assets);
  });

  it('remoção em lote preserva ocupadas, configurações e ordem relativa', () => {
    let p = put(base(), 'Vídeo 2', 0, 1);
    p = put(p, 'Áudio 1', 0, 2, AUDIO.id);
    p = unwrap(setTrackVolume(p, trackId(p, 'Vídeo 2'), 0.5));
    p = unwrap(setTrackMuted(p, trackId(p, 'Áudio 1'), true));
    const { project, removed } = unwrap(removeEmptyTracks(p));
    expect(removed).toBe(2);
    expect(tracksForDisplay(project).map((t) => t.name)).toEqual(['Vídeo 2', 'Áudio 1']);
    expect(track(project, 'Vídeo 2').volume).toBe(0.5);
    expect(track(project, 'Áudio 1').muted).toBe(true);
    expect(project.clips).toEqual(p.clips);
    expect(project.assets).toEqual(p.assets);
    expect(validateProject(project)).toEqual([]);
  });

  it('lote é uma entrada do histórico: desfazer devolve todas as faixas', () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    const h = commit(createHistory(p), unwrap(removeEmptyTracks(p)).project);
    expect(h.present.tracks).toHaveLength(1);
    expect(undo(h).present.tracks).toHaveLength(4);
    expect(redo(undo(h)).present.tracks).toHaveLength(1);
  });

  it('sem faixas vazias, informa em vez de mudar o projeto', () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = unwrap(removeEmptyTracks(p)).project;
    expect(codeOf(removeEmptyTracks(p))).toBe('TRACK_NONE_EMPTY');
  });

  it('faixa vazia bloqueada fica de fora e é informada (D-072)', () => {
    const p = lock(put(base(), 'Vídeo 1', 0, 1), 'Áudio 1');
    const { project, removed, keptLocked } = unwrap(removeEmptyTracks(p));
    expect(removed).toBe(2);
    expect(keptLocked).toBe(1);
    expect(project.tracks.map((t) => t.name)).toContain('Áudio 1');
  });
});

describe('criar, renomear e reordenar (T2, T21)', () => {
  it('cria acima e abaixo respeitando a exibição e a camada', () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    const above = unwrap(addTrackBeside(p, trackId(p, 'Vídeo 1'), 'above', idsFrom(50)));
    const names = tracksForDisplay(above.project).map((t) => t.name);
    expect(names.slice(0, 3)).toEqual(['Vídeo 2', 'Vídeo 3', 'Vídeo 1']);
    expect(above.project.clips).toEqual(p.clips);

    const below = unwrap(addTrackBeside(p, trackId(p, 'Vídeo 2'), 'below', idsFrom(60)));
    expect(
      tracksForDisplay(below.project)
        .map((t) => t.name)
        .slice(0, 3),
    ).toEqual(['Vídeo 2', 'Vídeo 3', 'Vídeo 1']);
    const audio = unwrap(addTrackBeside(p, trackId(p, 'Áudio 1'), 'below', idsFrom(70)));
    expect(
      tracksForDisplay(audio.project)
        .map((t) => t.name)
        .slice(2),
    ).toEqual(['Áudio 1', 'Áudio 3', 'Áudio 2']);
    expect(validateProject(audio.project)).toEqual([]);
  });

  it('reordenar muda a camada visível e preserva clipes', () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = put(p, 'Vídeo 2', 0, 2);
    expect(resolvePreview(p, 0)).toMatchObject({ clip: { id: cid(2) } });
    const moved = unwrap(moveTrack(p, trackId(p, 'Vídeo 2'), 'down'));
    expect(resolvePreview(moved, 0)).toMatchObject({ clip: { id: cid(1) } });
    expect(moved.clips).toEqual(p.clips);
  });
});

describe('visibilidade e mute (T6, CA-0053-03/04)', () => {
  const layered = () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = put(p, 'Vídeo 2', 0, 2);
    return p;
  };

  it('faixa superior oculta mostra a próxima visível', () => {
    const p = hide(layered(), 'Vídeo 2');
    expect(resolvePreview(p, S)).toMatchObject({ kind: 'clip', clip: { id: cid(1) } });
  });

  it('todas ocultas: preto, sem perder a duração da sequência', () => {
    const p = hide(hide(layered(), 'Vídeo 2'), 'Vídeo 1');
    expect(resolvePreview(p, S)).toMatchObject({ kind: 'gap' });
    const plan = unwrap(buildRenderPlan(p));
    expect(plan.video).toEqual([{ kind: 'black', startFrame: 0, frames: plan.totalFrames }]);
  });

  it('ocultar não muta: o áudio da faixa oculta continua na prévia e na exportação', () => {
    const p = hide(layered(), 'Vídeo 2');
    const ids = resolveAudioSources(p, S).map((s) => s.clip.id);
    expect(ids).toContain(cid(2));
    expect(ids).toContain(cid(1));
    expect(unwrap(buildRenderPlan(p)).audio.map((a) => a.clipId)).toContain(cid(2));
  });

  it('mutar não oculta: a imagem continua e o áudio sai', () => {
    const p = unwrap(setTrackMuted(layered(), trackId(layered(), 'Vídeo 2'), true));
    expect(resolvePreview(p, S)).toMatchObject({ clip: { id: cid(2) } });
    expect(unwrap(buildRenderPlan(p)).audio.map((a) => a.clipId)).not.toContain(cid(2));
  });

  it('exportação segue a mesma regra da prévia', () => {
    const plan = unwrap(buildRenderPlan(hide(layered(), 'Vídeo 2')));
    expect(plan.video).toMatchObject([{ kind: 'clip', clipId: cid(1) }]);
  });

  it('ocultar é só de vídeo, persiste e entra no histórico', () => {
    const p = layered();
    expect(codeOf(setTrackHidden(p, trackId(p, 'Áudio 1'), true))).toBe('TRACK_HIDE_AUDIO');
    expect(codeOf(setTrackHidden(p, trackId(p, 'Vídeo 1'), false))).toBe('EDIT_NOOP');
    const hidden = hide(p, 'Vídeo 2');
    const reopened = unwrap(parseProject(serializeProject(hidden)));
    expect(track(reopened, 'Vídeo 2').hidden).toBe(true);
    expect(track(undo(commit(createHistory(p), hidden)).present, 'Vídeo 2').hidden).toBe(false);
  });

  it('arquivo com faixa de áudio oculta é rejeitado', () => {
    const raw = JSON.parse(serializeProject(base()));
    raw.tracks.find((t: { kind: string }) => t.kind === 'audio').hidden = true;
    expect(codeOf(parseProject(JSON.stringify(raw)))).toBe('PROJECT_INVALID');
  });
});

describe('bloqueio (T5, CA-0053-05)', () => {
  const setup = () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = put(p, 'Vídeo 1', 20, 2);
    p = put(p, 'Vídeo 2', 0, 3);
    return p;
  };

  it('rejeita toda edição de clipe na faixa bloqueada, sem mudar o projeto', () => {
    const p = lock(setup(), 'Vídeo 1');
    const v1 = trackId(p, 'Vídeo 1');
    const v2 = trackId(p, 'Vídeo 2');
    const results = [
      removeClip(p, cid(1)),
      splitClip(p, cid(1), S),
      trimClipStart(p, cid(1), 100_000),
      trimClipEnd(p, cid(1), S),
      moveClip(p, cid(1), 12 * S),
      moveClip(p, cid(1), 12 * S, v2),
      moveClip(p, cid(3), 12 * S, v1),
      setClipSpeed(p, cid(1), 2),
      setClipTransform(p, cid(1), { scale: 0.5 }),
      insertClip(p, { trackId: v1, assetId: VIDEO.id, timelineStartUs: 12 * S }),
      closeGap(p, v1, trackGaps(p, v1)[0]!.startUs),
      removeTrack(p, v1),
    ];
    for (const r of results) expect(codeOf(r)).toBe('TRACK_LOCKED');
  });

  it('o teclado usa as mesmas funções: Delete e dividir não têm caminho próprio', async () => {
    const app = await readFile('src/renderer/App.tsx', 'utf8');
    expect(app).toContain('removeClip(project, selected.id)');
    expect(app).toContain('splitClip(project, selected.id, t)');
    expect(app).not.toMatch(/clips:\s*project\.clips\.(filter|map)/);
  });

  it('propriedades administrativas continuam acessíveis', () => {
    const p = lock(setup(), 'Vídeo 1');
    const id = trackId(p, 'Vídeo 1');
    expect(track(unwrap(setTrackLocked(p, id, false)), 'Vídeo 1').locked).toBe(false);
    expect(unwrap(setTrackMuted(p, id, true)).clips).toEqual(p.clips);
    expect(unwrap(setTrackVolume(p, id, 0.5)).clips).toEqual(p.clips);
    expect(unwrap(setTrackHidden(p, id, true)).clips).toEqual(p.clips);
    expect(track(unwrap(renameTrack(p, id, 'Câmera')), 'Câmera').locked).toBe(true);
    expect(unwrap(moveTrack(p, id, 'up')).clips).toEqual(p.clips);
  });

  it('desbloquear libera a edição', () => {
    const p = lock(setup(), 'Vídeo 1');
    const unlocked = unwrap(setTrackLocked(p, trackId(p, 'Vídeo 1'), false));
    expect(removeClip(unlocked, cid(1)).ok).toBe(true);
  });

  it('operação em várias faixas é rejeitada por inteiro e explica o motivo', () => {
    let p = put(base(), 'Vídeo 1', 5, 1);
    p = put(p, 'Vídeo 2', 5, 2);
    const v1 = trackId(p, 'Vídeo 1');
    const gap = trackGaps(p, v1)[0]!;
    const locked = lock(p, 'Vídeo 2');
    expect(globalGapImpact(locked, gap)).toMatchObject({
      allowed: false,
      lockedTrackIds: [trackId(p, 'Vídeo 2')],
    });
    const r = closeGapAllTracks(locked, v1, gap.startUs);
    expect(r).toMatchObject({ ok: false, error: { code: 'TRACK_LOCKED' } });
    expect(r.ok ? '' : r.error.message).toContain('Vídeo 2');
  });

  it('bloqueada que não seria deslocada não impede o fechamento global', () => {
    let p = put(base(), 'Vídeo 1', 5, 1);
    p = lock(p, 'Vídeo 2');
    expect(closeGapAllTracks(p, trackId(p, 'Vídeo 1'), 0).ok).toBe(true);
  });

  it('inserção inteligente nunca usa faixa bloqueada', () => {
    const p = lock(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 2');
    const request = { mediaKind: 'video' as const, startUs: 0, durationUs: S };
    expect(planPlacement(p, { ...request, desiredTrackId: trackId(p, 'Vídeo 2') })).toMatchObject({
      kind: 'invalid',
    });
    // Destino ocupado: a única outra faixa está bloqueada, então cria uma nova.
    expect(planPlacement(p, { ...request, desiredTrackId: trackId(p, 'Vídeo 1') })).toEqual({
      kind: 'new',
      trackKind: 'video',
    });
    const movingLocked = lock(p, 'Vídeo 1');
    expect(
      planPlacement(movingLocked, {
        ...request,
        desiredTrackId: null,
        ignoreClipId: cid(1),
      }),
    ).toMatchObject({ kind: 'invalid' });
    const forced = insertWithPlacement(
      p,
      { assetId: VIDEO.id, startUs: 0 },
      {
        kind: 'existing',
        trackId: trackId(p, 'Vídeo 2'),
        redirected: false,
      },
    );
    expect(codeOf(forced)).toBe('TRACK_LOCKED');
  });

  it('desfazer respeita a ordem: primeiro volta o bloqueio', () => {
    const p = setup();
    const removed = unwrap(removeClip(p, cid(1)));
    const locked = lock(removed, 'Vídeo 1');
    const h = commit(commit(createHistory(p), removed), locked);
    expect(track(undo(h).present, 'Vídeo 1').locked).toBe(false);
    expect(undo(undo(h)).present.clips).toHaveLength(3);
  });
});

describe('composição (T11–T13, CA-0053-09 a 13)', () => {
  it('aceita os formatos previstos e rótulos corretos', () => {
    expect(FORMAT_PRESETS.map((p) => aspectLabel(p.width, p.height))).toEqual([
      '16:9',
      '9:16',
      '1:1',
      '4:3',
    ]);
    for (const preset of FORMAT_PRESETS) {
      expect(isValidCanvasSize(preset.width, preset.height)).toBe(true);
    }
    expect(formatLabel(1080, 1920)).toBe('9:16 · 1080×1920');
    expect(presetOf(1080, 1080)?.id).toBe('square');
    expect(presetOf(1620, 1080)).toBeUndefined();
    // 9:6 é outra proporção, disponível como personalizado.
    expect(aspectLabel(1620, 1080)).toBe('3:2');
    expect(isValidCanvasSize(1620, 1080)).toBe(true);
  });

  it.each([
    [1921, 1080, 'pares'],
    [1920, 1081, 'pares'],
    [100, 1080, 'entre'],
    [4000, 2000, 'entre'],
    [3840, 3840, 'área'],
    [3840, 800, 'proporção'],
    [1920.5, 1080, 'inteiros'],
    [Number.NaN, 1080, 'inteiros'],
    ['1920', 1080, 'inteiros'],
  ])('rejeita %s×%s com mensagem clara', (w, h, word) => {
    expect(canvasSizeProblem(w, h)).toContain(word);
  });

  it('muda o formato preservando clipes, áudio, cortes, velocidades e transformações', () => {
    let p = put(base(), 'Vídeo 1', 0, 1);
    p = put(p, 'Áudio 1', 0, 2, AUDIO.id);
    p = unwrap(setClipTransform(p, cid(1), { scale: 0.5, x: 100, y: -40 }));
    p = unwrap(setClipSpeed(p, cid(1), 2));
    const next = unwrap(setProjectFormat(p, { width: 1080, height: 1920 }));
    expect(next).toMatchObject({ width: 1080, height: 1920, fps: p.fps });
    expect(next.clips).toEqual(p.clips);
    expect(next.tracks).toEqual(p.tracks);
    expect(next.assets).toEqual(p.assets);
    expect(undo(commit(createHistory(p), next)).present).toBe(p);
  });

  it('vale com faixa bloqueada: o formato não altera os clipes', () => {
    const p = lock(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 1');
    expect(setProjectFormat(p, { width: 1080, height: 1080 }).ok).toBe(true);
  });

  it('rejeita formato inválido e nada-mudou; FPS só da lista', () => {
    const p = base();
    expect(codeOf(setProjectFormat(p, { width: 1081, height: 1920 }))).toBe('FORMAT_INVALID');
    expect(codeOf(setProjectFormat(p, { width: 1920, height: 1080 }))).toBe('EDIT_NOOP');
    expect(
      codeOf(setProjectFormat(p, { width: 1920, height: 1080, fps: { num: 7, den: 1 } })),
    ).toBe('FORMAT_FPS_INVALID');
    expect(setProjectFormat(p, { width: 1920, height: 1080, fps: { num: 25, den: 1 } }).ok).toBe(
      true,
    );
  });

  it('arquivo com canvas inválido é rejeitado; válido persiste', () => {
    const raw = JSON.parse(serializeProject(base()));
    expect(codeOf(parseProject(JSON.stringify({ ...raw, width: 999 })))).toBe('PROJECT_INVALID');
    expect(codeOf(parseProject(JSON.stringify({ ...raw, width: '1920; rm' })))).toBe(
      'PROJECT_INVALID',
    );
    const vertical = unwrap(setProjectFormat(base(), { width: 1080, height: 1920 }));
    expect(unwrap(parseProject(serializeProject(vertical)))).toMatchObject({
      width: 1080,
      height: 1920,
    });
  });

  it('plano e filtergraph usam as dimensões do projeto, sem 1920×1080 fixo', () => {
    const p = unwrap(setProjectFormat(put(base(), 'Vídeo 1', 0, 1), { width: 1080, height: 1920 }));
    const plan = unwrap(buildRenderPlan(p));
    expect(plan.output).toMatchObject({ width: 1080, height: 1920 });
    const { filterGraph } = buildRenderCommand(plan, () => 'x.mp4');
    expect(filterGraph).toContain('pad=w=1080:h=1920');
    expect(filterGraph).not.toContain('1920:h=1080');
  });

  it('exportador não confia em dimensões vindas de fora', () => {
    const bad = { ...put(base(), 'Vídeo 1', 0, 1), width: 1081 };
    expect(codeOf(buildRenderPlan(bad))).toBe('EXPORT_PROJECT_INVALID');
    const injected = { ...bad, width: '1920:h=1;drawtext' as unknown as number };
    expect(codeOf(buildRenderPlan(injected))).toBe('EXPORT_PROJECT_INVALID');
  });

  it('transformação no novo canvas: mesmos valores, nova apresentação', () => {
    const t = { scale: 1, x: 0, y: 0 };
    expect(transformedBox(16 / 9, t, { width: 1080, height: 1920 })).toMatchObject({
      x: 0,
      width: 1080,
      height: 607.5,
      y: 656.25,
    });
    // O CSS é relativo ao canvas: 108 px em 1080 = 10%; 192 px em 1920 = 10%.
    expect(previewCss({ scale: 1, x: 108, y: 192 }, { width: 1080, height: 1920 })).toBe(
      'translate(10.0000%, 10.0000%) scale(1)',
    );
  });

  it('conversão tela → canvas considera o canvas lógico atual', () => {
    expect(screenDeltaToCanvas(27, 270, 1080)).toBe(108);
    expect(screenDeltaToCanvas(27, 540, 1920)).toBe(96);
  });

  it('o limite de posição percorre a imagem a 400% no maior canvas', () => {
    expect(MAX_POSITION_X).toBeGreaterThanOrEqual(3840 * 2 + 1920);
  });
});

describe('migração e compatibilidade (CA-0053-20)', () => {
  const schema3 = () => {
    const raw = JSON.parse(serializeProject(put(base(), 'Vídeo 1', 0, 1)));
    raw.schemaVersion = 3;
    for (const t of raw.tracks) {
      delete t.hidden;
      delete t.locked;
    }
    return raw;
  };

  it('schema 3 migra com hidden/locked falsos e mantém o formato', () => {
    const p = unwrap(parseProject(JSON.stringify(schema3())));
    expect(p.schemaVersion).toBe(6);
    expect(p.tracks.every((t) => t.hidden === false && t.locked === false)).toBe(true);
    expect(p).toMatchObject({ width: 1920, height: 1080 });
  });

  it('preserva campos desconhecidos e não altera o enquadramento', () => {
    const raw = schema3();
    raw.tracks[0].cor = 'azul';
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect((p.tracks[0] as unknown as { cor: string }).cor).toBe('azul');
    expect(p.clips[0]!.transform).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('mantém o estado se o campo já existir', () => {
    const raw = schema3();
    raw.tracks[0].locked = true;
    expect(unwrap(parseProject(JSON.stringify(raw))).tracks[0]!.locked).toBe(true);
  });

  it('rejeita indicador inválido no schema atual', () => {
    const raw = JSON.parse(serializeProject(base()));
    raw.tracks[0].locked = 'sim';
    expect(codeOf(parseProject(JSON.stringify(raw)))).toBe('PROJECT_INVALID');
  });
});

describe('guias (T16, T17, CA-0053-14/15)', () => {
  const all = { thirds: true, centerHorizontal: true, centerVertical: true, safeArea: true };

  it('geometria acompanha cada formato', () => {
    const horizontal = guideGeometry({ width: 1920, height: 1080 }, all);
    expect(horizontal.lines).toContainEqual({ x1: 640, y1: 0, x2: 640, y2: 1080 });
    expect(horizontal.lines).toContainEqual({ x1: 0, y1: 540, x2: 1920, y2: 540 });
    const vertical = guideGeometry({ width: 1080, height: 1920 }, all);
    expect(vertical.lines).toContainEqual({ x1: 360, y1: 0, x2: 360, y2: 1920 });
    expect(vertical.safeArea).toMatchObject({ x: 54, y: 96 });
    expect(vertical.safeArea!.width).toBeCloseTo(1080 * (1 - 2 * SAFE_MARGIN));
  });

  it('nenhuma guia = geometria vazia', () => {
    expect(guideGeometry({ width: 1080, height: 1080 }, NO_GUIDES)).toEqual({
      lines: [],
      safeArea: null,
    });
  });

  it('guias não existem no projeto, no plano nem no comando', async () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    expect(serializeProject(p)).not.toMatch(/guide|guia/i);
    const before = buildRenderCommand(unwrap(buildRenderPlan(p)), () => 'x.mp4').filterGraph;
    const prefs = { ...DEFAULT_PREFS, guides: { ...all, visible: true } };
    expect(JSON.stringify(prefs)).toContain('thirds');
    expect(buildRenderCommand(unwrap(buildRenderPlan(p)), () => 'x.mp4').filterGraph).toBe(before);
    for (const file of [
      'src/domain/render-plan.ts',
      'src/adapters/ffmpeg/render-command.ts',
      'src/main/export/export-service.ts',
      'src/domain/project.ts',
      'src/domain/serialization.ts',
    ]) {
      const source = await readFile(file, 'utf8');
      expect(source).not.toMatch(/guides'|workspace-prefs/);
    }
  });
});

describe('altura e recolhimento (T7–T10, CA-0053-06/07/08)', () => {
  const PID = 'bbbbbbbb-0000-4000-8000-000000000001';
  const TID = 'bbbbbbbb-0000-4000-8000-000000000002';

  it('limita a altura', () => {
    expect(clampTrackHeight(10)).toBe(MIN_TRACK_HEIGHT);
    expect(clampTrackHeight(9999)).toBe(MAX_TRACK_HEIGHT);
    expect(clampTrackHeight(Number.NaN)).toBe(DEFAULT_TRACK_HEIGHT);
    expect(clampTrackHeight(90.4)).toBe(90);
  });

  it('altura e recolhimento são independentes e o padrão não ocupa espaço', () => {
    let prefs = withTrackView(DEFAULT_PREFS, PID, TID, { height: 120 });
    prefs = withTrackView(prefs, PID, TID, { collapsed: true });
    expect(trackViewOf(prefs, PID, TID)).toEqual({ height: 120, collapsed: true });
    prefs = withTrackView(prefs, PID, TID, { collapsed: false, height: DEFAULT_TRACK_HEIGHT });
    expect(prefs.projects).toEqual({});
  });

  it('comandos em lote afetam só a aparência', () => {
    const ids = [TID, 'bbbbbbbb-0000-4000-8000-000000000003'];
    let prefs = withAllTrackViews(DEFAULT_PREFS, PID, ids, 'collapse-all');
    expect(ids.every((id) => trackViewOf(prefs, PID, id).collapsed)).toBe(true);
    prefs = withTrackView(prefs, PID, TID, { height: 150 });
    prefs = withAllTrackViews(prefs, PID, ids, 'reset-heights');
    expect(trackViewOf(prefs, PID, TID)).toEqual({ height: 64, collapsed: true });
    prefs = withAllTrackViews(prefs, PID, ids, 'expand-all');
    expect(prefs.projects).toEqual({});
  });

  it('preferências nunca alteram o projeto nem o plano', () => {
    const p = put(base(), 'Vídeo 1', 0, 1);
    const json = serializeProject(p);
    const plan = unwrap(buildRenderPlan(p));
    withTrackView(DEFAULT_PREFS, p.id, p.tracks[0]!.id, { height: 180, collapsed: true });
    expect(serializeProject(p)).toBe(json);
    expect(unwrap(buildRenderPlan(p))).toEqual(plan);
    expect(clipTimelineEndUs(p.clips[0]!)).toBe(p.clips[0]!.sourceOutUs);
  });

  it('guarda um número limitado de projetos, descartando os menos recentes', () => {
    let prefs = DEFAULT_PREFS;
    const id = (n: number) => `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
    for (let n = 0; n < MAX_REMEMBERED_PROJECTS + 5; n++) {
      prefs = withTrackView(prefs, id(n), TID, { height: 100 });
    }
    expect(Object.keys(prefs.projects)).toHaveLength(MAX_REMEMBERED_PROJECTS);
    expect(prefs.projects[id(0)]).toBeUndefined();
  });

  it('lê com segurança: lixo vira padrão e chaves perigosas são ignoradas', () => {
    expect(parseWorkspacePrefs(null)).toBe(DEFAULT_PREFS);
    expect(parseWorkspacePrefs('{')).toBe(DEFAULT_PREFS);
    expect(parseWorkspacePrefs('[1]')).toBe(DEFAULT_PREFS);
    const prefs = parseWorkspacePrefs(
      `{"guides":{"thirds":"<script>","safeArea":true},"showProperties":false,` +
        `"projects":{"__proto__":{"x":{"height":100}},"${PID}":{"${TID}":{"height":9999,"onload":"x"},` +
        `"nao-uuid":{"height":100}}}}`,
    );
    expect(prefs.guides.thirds).toBe(true);
    expect(prefs.guides.safeArea).toBe(true);
    expect(prefs.showProperties).toBe(false);
    expect(prefs.projects).toEqual({ [PID]: { [TID]: { height: 200, collapsed: false } } });
    expect(({} as Record<string, unknown>).height).toBeUndefined();
  });

  it('faixa mais alta reaproveita os tempos de miniatura da grade base (T9, T26)', () => {
    const clip = { timelineStartUs: 0, sourceInUs: 0, sourceOutUs: 20 * S, speed: 1 };
    const scale = { pxPerSecond: 60 };
    const baseTimes = new Set(thumbnailTiles(clip, scale, 60).map((t) => t.sourceUs));
    const tall = thumbnailTiles(clip, scale, 60, undefined, 60, thumbStrideFor(120));
    expect(thumbStrideFor(64)).toBe(1);
    expect(thumbStrideFor(120)).toBe(3);
    expect(tall[0]!.widthPx).toBe(180);
    expect(tall.length).toBeLessThan(baseTimes.size);
    expect(tall.every((t) => baseTimes.has(t.sourceUs))).toBe(true);
  });
});

describe('tela cheia e permissões (T19, T27)', () => {
  const key = (k: string, mods: Partial<Record<'ctrlKey' | 'shiftKey', boolean>> = {}) =>
    fullscreenKeyAction({
      key: k,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...mods,
    });

  it('permite só reprodução, navegação e saída', () => {
    expect(key(' ')).toBe('toggle-play');
    expect(key('ArrowLeft')).toBe('step-back');
    expect(key('ArrowRight', { shiftKey: true })).toBe('second-forward');
    expect(key('Home')).toBe('go-start');
    expect(key('Escape')).toBe('exit');
  });

  it.each([
    ['s', {}],
    ['Delete', {}],
    ['Backspace', {}],
    ['b', { ctrlKey: true }],
    ['z', { ctrlKey: true }],
    ['y', { ctrlKey: true }],
    ['s', { ctrlKey: true }],
    ['g', {}],
  ])('ignora o atalho de edição %s %j', (k, mods) => {
    expect(key(k, mods)).toBe('ignore');
  });

  it('só a permissão de tela cheia é concedida', () => {
    expect(isPermissionAllowed('fullscreen')).toBe(true);
    for (const p of ['media', 'geolocation', 'notifications', 'openExternal', 'clipboard-read']) {
      expect(isPermissionAllowed(p)).toBe(false);
    }
  });

  it('proteções do Electron continuam no processo principal', async () => {
    const main = await readFile('src/main/main.ts', 'utf8');
    expect(main).toContain('contextIsolation: true');
    expect(main).toContain('nodeIntegration: false');
    expect(main).toContain('sandbox: true');
    expect(main).not.toContain('webSecurity: false');
  });
});
