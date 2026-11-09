import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  createProject,
  insertClip,
  tracksForDisplay,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { insertWithPlacement, moveWithPlacement, planPlacement } from '../../src/domain/placement';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { anchoredScrollLeft, pxToTime, timeToPx } from '../../src/domain/timeline-scale';
import {
  addTrack,
  clipsInTrack,
  MAX_TRACKS_PER_KIND,
  moveTrack,
  nextTrackName,
  removeTrack,
  renameTrack,
} from '../../src/domain/tracks';
import { RecentProjects, RECENT_LIMIT } from '../../src/main/recent-projects';
import {
  currentProject,
  editorReducer,
  type EditorDocument,
} from '../../src/renderer/editor/editor-state';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const A = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-0000000000f1',
  path: 'C:\\m\\a.mp4',
  durationUs: 4 * S,
});
const B = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-0000000000f2',
  path: 'C:\\m\\b.mp4',
  durationUs: 2 * S,
});
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

function empty(): { p: Project; ids: () => string } {
  const ids = sequentialIds();
  let p = createProject({ name: 'Dinâmico', newId: ids });
  for (const x of [A, B]) p = unwrap(addAsset(p, x));
  return { p, ids };
}

describe('faixas dinâmicas (D-053, CA-0051-01..05)', () => {
  it('projeto novo começa sem faixas e é válido; exportação continua bloqueada', () => {
    const { p } = empty();
    expect(p.tracks).toEqual([]);
    expect(validateProject(p)).toEqual([]);
    expect(buildRenderPlan(p)).toMatchObject({ error: { code: 'EXPORT_EMPTY' } });
  });

  it('cria faixas com ID, tipo, ordem e nome distinguível; vídeo nova vira camada superior', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const v1 = unwrap(addTrack(p, 'video', ids));
    p = v1.project;
    const a1 = unwrap(addTrack(p, 'audio', ids));
    p = a1.project;
    const v2 = unwrap(addTrack(p, 'video', ids));
    p = v2.project;
    expect(tracksForDisplay(p).map((t) => [t.name, t.kind])).toEqual([
      ['Vídeo 2', 'video'],
      ['Vídeo 1', 'video'],
      ['Áudio 1', 'audio'],
    ]);
    expect(new Set(p.tracks.map((t) => t.order)).size).toBe(3);
    expect(p.tracks.every((t) => t.volume === 1 && t.muted === false)).toBe(true);
    // Nome nunca repete, mesmo após remover e renomear.
    p = unwrap(removeTrack(p, v1.trackId));
    expect(nextTrackName(p, 'video')).toBe('Vídeo 3');
  });

  it('limite prático por tipo', () => {
    let { p } = empty();
    for (let i = 0; i < MAX_TRACKS_PER_KIND; i++) p = unwrap(addTrack(p, 'audio')).project;
    expect(addTrack(p, 'audio')).toMatchObject({ error: { code: 'TRACK_LIMIT' } });
  });

  it('renomear: aparar espaços, vazio/duplicado/longo rejeitados', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const v = unwrap(addTrack(p, 'video', ids));
    p = unwrap(addTrack(v.project, 'video', ids)).project;
    p = unwrap(renameTrack(p, v.trackId, '  Entrevista   principal '));
    expect(p.tracks.find((t) => t.id === v.trackId)!.name).toBe('Entrevista principal');
    expect(renameTrack(p, v.trackId, '   ')).toMatchObject({ error: { code: 'TRACK_NAME_EMPTY' } });
    expect(renameTrack(p, v.trackId, 'vídeo 2')).toMatchObject({
      error: { code: 'TRACK_NAME_TAKEN' },
    });
    expect(renameTrack(p, v.trackId, 'x'.repeat(41))).toMatchObject({
      error: { code: 'TRACK_NAME_LONG' },
    });
  });

  it('reordenar vídeo muda a camada visível na prévia e no plano de exportação (CA-0051-03)', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const low = unwrap(addTrack(p, 'video', ids));
    const high = unwrap(addTrack(low.project, 'video', ids));
    p = unwrap(
      insertClip(high.project, {
        trackId: low.trackId,
        assetId: A.id,
        timelineStartUs: 0,
        clipId: cid(1),
      }),
    );
    p = unwrap(
      insertClip(p, { trackId: high.trackId, assetId: B.id, timelineStartUs: 0, clipId: cid(2) }),
    );
    expect(resolvePreview(p, S)).toMatchObject({ clip: { id: cid(2) } }); // B em cima
    const moved = unwrap(moveTrack(p, high.trackId, 'down'));
    expect(resolvePreview(moved, S)).toMatchObject({ clip: { id: cid(1) } }); // agora A em cima
    const plan = unwrap(buildRenderPlan(moved));
    expect(plan.video[0]).toMatchObject({
      kind: 'layers',
      layers: [{ clipId: cid(2) }, { clipId: cid(1) }], // de baixo para cima
    });
    expect(moved.clips).toEqual(p.clips); // clipes intactos
    expect(moveTrack(moved, high.trackId, 'down')).toMatchObject({ error: { code: 'TRACK_EDGE' } });
  });

  it('áudio só se reordena visualmente; vídeos ficam sempre acima', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const a1 = unwrap(addTrack(p, 'audio', ids));
    const a2 = unwrap(addTrack(a1.project, 'audio', ids));
    p = unwrap(addTrack(a2.project, 'video', ids)).project;
    p = unwrap(moveTrack(p, a2.trackId, 'up'));
    expect(tracksForDisplay(p).map((t) => t.name)).toEqual(['Vídeo 1', 'Áudio 2', 'Áudio 1']);
    expect(moveTrack(p, a2.trackId, 'up')).toMatchObject({ error: { code: 'TRACK_EDGE' } });
  });

  it('remover faixa ocupada leva os clipes junto numa operação; desfazer restaura tudo', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const v = unwrap(addTrack(p, 'video', ids));
    p = unwrap(
      insertClip(v.project, {
        trackId: v.trackId,
        assetId: A.id,
        timelineStartUs: 0,
        clipId: cid(1),
      }),
    );
    expect(clipsInTrack(p, v.trackId)).toBe(1);
    let s = editorReducer(null, { type: 'load', project: p, fileName: null }) as EditorDocument;
    s = editorReducer(s, { type: 'apply', project: unwrap(removeTrack(p, v.trackId)) })!;
    expect(currentProject(s).tracks).toHaveLength(0);
    expect(currentProject(s).clips).toHaveLength(0);
    expect(currentProject(s).assets).toHaveLength(2); // biblioteca intacta
    s = editorReducer(s, { type: 'undo' })!;
    expect(currentProject(s)).toBe(p);
  });

  it('persiste nomes, ordens e faixas vazias; projeto antigo de 4 faixas abre igual (CA-0051-16)', () => {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const v = unwrap(addTrack(p, 'video', ids));
    p = unwrap(
      renameTrack(unwrap(addTrack(v.project, 'audio', ids)).project, v.trackId, 'Câmera A'),
    );
    expect(parseProject(serializeProject(p))).toEqual({ ok: true, value: p });
    const old = unwrap(
      parseProject(
        readFileSync(new URL('../fixtures/projeto-carta-001.clarocut', import.meta.url), 'utf8'),
      ),
    );
    expect(old.tracks).toHaveLength(1); // nada é acrescentado ao abrir
  });
});

describe('inserção inteligente (D-054, CA-0051-06/07)', () => {
  function withA() {
    const e0 = empty();
    let p = e0.p;
    const ids = e0.ids;
    const v = unwrap(addTrack(p, 'video', ids));
    p = unwrap(
      insertClip(v.project, {
        trackId: v.trackId,
        assetId: A.id,
        timelineStartUs: 0,
        clipId: cid(1),
      }),
    );
    return { p, ids, v1: v.trackId };
  }

  it('destino livre → mesma faixa; ocupado e sem alternativa → nova faixa ao soltar', () => {
    const { p, v1 } = withA();
    expect(
      planPlacement(p, {
        mediaKind: 'video',
        startUs: 5 * S,
        durationUs: 2 * S,
        desiredTrackId: v1,
      }),
    ).toEqual({
      kind: 'existing',
      trackId: v1,
      redirected: false,
    });
    const busy = planPlacement(p, {
      mediaKind: 'video',
      startUs: S,
      durationUs: 2 * S,
      desiredTrackId: v1,
    });
    expect(busy).toEqual({ kind: 'new', trackKind: 'video' });
    expect(p.tracks).toHaveLength(1); // planejar não altera o projeto
  });

  it('ocupado com faixa compatível livre → a mais próxima (empate: de cima)', () => {
    const w = withA();
    let p = w.p;
    const ids = w.ids;
    const v1 = w.v1;
    const v2 = unwrap(addTrack(p, 'video', ids));
    const v3 = unwrap(addTrack(v2.project, 'video', ids));
    p = v3.project; // ordem de exibição: V3, V2, V1
    const plan = planPlacement(p, {
      mediaKind: 'video',
      startUs: S,
      durationUs: S,
      desiredTrackId: v1,
    });
    expect(plan).toEqual({ kind: 'existing', trackId: v2.trackId, redirected: true });
  });

  it('tipo incompatível continua inválido; área sem faixa cria faixa', () => {
    const w = withA();
    let p = w.p;
    const ids = w.ids;
    const a = unwrap(addTrack(p, 'audio', ids));
    p = a.project;
    expect(
      planPlacement(p, {
        mediaKind: 'video',
        startUs: 0,
        durationUs: S,
        desiredTrackId: a.trackId,
      }),
    ).toMatchObject({
      kind: 'invalid',
    });
    expect(
      planPlacement(p, { mediaKind: 'audio', startUs: 0, durationUs: S, desiredTrackId: null }),
    ).toEqual({
      kind: 'new',
      trackKind: 'audio',
    });
  });

  it('inserir com nova faixa é UMA entrada no histórico; desfazer remove faixa e clipe; A intacto', () => {
    const { p, v1 } = withA();
    const plan = planPlacement(p, {
      mediaKind: 'video',
      startUs: S,
      durationUs: 2 * S,
      desiredTrackId: v1,
    });
    const r = unwrap(insertWithPlacement(p, { assetId: B.id, startUs: S, clipId: cid(2) }, plan));
    expect(r.created).toBe(true);
    expect(r.project.clips.find((c) => c.id === cid(2))).toMatchObject({
      trackId: r.trackId,
      timelineStartUs: S,
    });
    expect(r.project.clips.find((c) => c.id === cid(1))).toEqual(p.clips[0]);
    let s = editorReducer(null, { type: 'load', project: p, fileName: null }) as EditorDocument;
    s = editorReducer(s, { type: 'apply', project: r.project })!;
    expect(s.history.past).toHaveLength(1);
    s = editorReducer(s, { type: 'undo' })!;
    expect(currentProject(s).tracks).toHaveLength(1);
    expect(currentProject(s).clips).toEqual(p.clips);
  });

  it('mover sobre clipe na mesma faixa cria faixa e preserva o outro; posição pretendida mantida', () => {
    const w = withA();
    let p = w.p;
    const ids = w.ids;
    const v1 = w.v1;
    p = unwrap(
      insertClip(p, { trackId: v1, assetId: B.id, timelineStartUs: 5 * S, clipId: cid(2) }),
    );
    const plan = planPlacement(p, {
      mediaKind: 'video',
      startUs: S,
      durationUs: 2 * S,
      desiredTrackId: v1,
      ignoreClipId: cid(2),
    });
    expect(plan.kind).toBe('new');
    const r = unwrap(moveWithPlacement(p, cid(2), S, plan, ids));
    expect(r.project.clips.find((c) => c.id === cid(2))).toMatchObject({
      timelineStartUs: S,
      trackId: r.trackId,
    });
    expect(r.project.clips.find((c) => c.id === cid(1))).toEqual(p.clips[0]);
    // O clipe não colide consigo mesmo: deslizar dentro do próprio espaço é na mesma faixa.
    expect(
      planPlacement(p, {
        mediaKind: 'video',
        startUs: 5.5 * S,
        durationUs: 2 * S,
        desiredTrackId: v1,
        ignoreClipId: cid(2),
      }),
    ).toMatchObject({ kind: 'existing', trackId: v1 });
  });
});

describe('zoom com âncora (D-055, CA-0051-08)', () => {
  it('o instante sob o cursor fica no mesmo ponto visual após o zoom', () => {
    const cursor = 300;
    const before = { pxPerSecond: 80 };
    const scroll = 1000;
    const t = pxToTime(scroll + cursor, before);
    for (const pps of [96, 400, 600, 5]) {
      const newScroll = anchoredScrollLeft(t, { pxPerSecond: pps }, cursor);
      const after = pxToTime(newScroll + cursor, { pxPerSecond: pps });
      if (timeToPx(t, { pxPerSecond: pps }) >= cursor)
        expect(Math.abs(after - t)).toBeLessThanOrEqual(1);
    }
    expect(anchoredScrollLeft(0, { pxPerSecond: 600 }, 300)).toBe(0); // nunca negativo
  });
});

describe('projetos recentes (D-057, CA-0051-14/15)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'claro-recentes-'));
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('ordem por uso, limite, IDs opacos, indisponível e remoção sem apagar arquivo', async () => {
    const file = path.join(dir, 'recent.json');
    const exists = new Set<string>();
    const recents = new RecentProjects(file, async (p) => exists.has(p));
    for (let i = 0; i < RECENT_LIMIT + 2; i++) {
      const p = path.join(dir, `p${i}.clarocut`);
      exists.add(p);
      await recents.touch(p, `Projeto ${i}`);
    }
    let list = await recents.list();
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]!.name).toBe(`Projeto ${RECENT_LIMIT + 1}`);
    expect(list[0]!.id).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(list.map((r) => r.id))).not.toContain('clarocut');
    exists.delete(path.join(dir, `p${RECENT_LIMIT + 1}.clarocut`));
    list = await recents.list();
    expect(list[0]!.available).toBe(false);
    expect(await recents.remove(list[0]!.id)).toBe(true);
    expect((await recents.list()).map((r) => r.name)).not.toContain(`Projeto ${RECENT_LIMIT + 1}`);
    expect(await recents.pathFor('0'.repeat(24))).toBeUndefined();
  });

  it('arquivo de recentes corrompido não impede uso (lista vazia e reescrita válida)', async () => {
    const file = path.join(dir, 'corrompido.json');
    await writeFile(file, '{ isto não é json');
    const recents = new RecentProjects(file, async () => true);
    expect(await recents.list()).toEqual([]);
    await recents.touch(path.join(dir, 'novo.clarocut'), 'Novo');
    expect(JSON.parse(await readFile(file, 'utf8')).items).toHaveLength(1);
  });
});
