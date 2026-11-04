import { describe, expect, it } from 'vitest';
import {
  clipAt,
  moveClip,
  removeClip,
  sequenceDurationUs,
  splitClip,
  trimClipEnd,
  trimClipStart,
  trimLimits,
} from '../../src/domain/edit';
import {
  addAsset,
  clipTimelineDurationUs,
  clipTimelineEndUs,
  createProject,
  insertClip,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const FRAME = 33_333; // 1 quadro a 30 fps (arredondado)
const ASSET = videoAsset(); // 10 s

/** Projeto com um clipe de 10 s em 0 s (id CLIP). */
function base(): { project: Project; trackId: string; clipId: string; ids: () => string } {
  const ids = sequentialIds();
  let project = createProject({ initialTracks: 'default', name: 'Edição', newId: ids });
  const added = addAsset(project, ASSET);
  if (!added.ok) throw new Error(added.error.message);
  const trackId = added.value.tracks[0]!.id;
  const clipId = 'cccccccc-0000-4000-8000-000000000001';
  const inserted = insertClip(added.value, {
    trackId,
    assetId: ASSET.id,
    timelineStartUs: 0,
    clipId,
  });
  if (!inserted.ok) throw new Error(inserted.error.message);
  project = inserted.value;
  return { project, trackId, clipId, ids };
}

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe('splitClip (CA-004, CA-002-04)', () => {
  it('10 s divididos em 4 s geram partes de 4 s e 6 s, contíguas e com mesma mídia', () => {
    const { project, clipId, ids } = base();
    const next = unwrap(splitClip(project, clipId, 4 * S, ids));
    expect(next.clips).toHaveLength(2);
    const [left, right] = [...next.clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    expect(left!.id).toBe(clipId);
    expect(right!.id).not.toBe(clipId);
    expect(clipTimelineDurationUs(left!)).toBe(4 * S);
    expect(clipTimelineDurationUs(right!)).toBe(6 * S);
    expect(left!.sourceOutUs).toBe(right!.sourceInUs);
    expect(clipTimelineEndUs(left!)).toBe(right!.timelineStartUs);
    expect(left!.assetId).toBe(right!.assetId);
    expect(sequenceDurationUs(next)).toBe(10 * S);
    expect(validateProject(next)).toEqual([]);
    expect(project.clips).toHaveLength(1); // original intacto (imutável)
  });

  it.each([
    ['no início', 0],
    ['no fim', 10 * S],
    ['fora do clipe', 12 * S],
    ['a menos de 1 quadro do início', FRAME - 1],
    ['a menos de 1 quadro do fim', 10 * S - FRAME + 1],
    ['em tempo fracionário', 1.5],
    ['em tempo negativo', -1],
  ])('rejeita divisão %s', (_label, at) => {
    const { project, clipId } = base();
    expect(splitClip(project, clipId, at).ok).toBe(false);
  });

  it('divisões repetidas mantêm IDs únicos e a duração total', () => {
    const { project, clipId, ids } = base();
    let p = unwrap(splitClip(project, clipId, 3 * S, ids));
    const right = p.clips.find((c) => c.timelineStartUs === 3 * S)!;
    p = unwrap(splitClip(p, right.id, 7 * S, ids));
    expect(new Set(p.clips.map((c) => c.id)).size).toBe(3);
    const total = p.clips.reduce((sum, c) => sum + clipTimelineDurationUs(c), 0);
    expect(total).toBe(10 * S);
  });

  it('rejeita ID gerado repetido', () => {
    const { project, clipId } = base();
    expect(splitClip(project, clipId, 5 * S, () => clipId)).toMatchObject({ ok: false });
  });
});

describe('moveClip (CA-002-06)', () => {
  it('move preservando duração e pontos de origem, permitindo lacunas', () => {
    const { project, clipId } = base();
    const next = unwrap(moveClip(project, clipId, 3 * S));
    const clip = next.clips[0]!;
    expect(clip).toMatchObject({ timelineStartUs: 3 * S, sourceInUs: 0, sourceOutUs: 10 * S });
    expect(clipAt(next, clip.trackId, 1 * S)).toBeUndefined(); // lacuna intencional
    expect(sequenceDurationUs(next)).toBe(13 * S);
  });

  it('rejeita colisão e tempo negativo sem alterar o projeto', () => {
    const { project, clipId, ids } = base();
    const split = unwrap(splitClip(project, clipId, 4 * S, ids));
    const right = split.clips.find((c) => c.id !== clipId)!;
    expect(moveClip(split, right.id, 2 * S)).toMatchObject({
      ok: false,
      error: { code: 'CLIP_OVERLAP' },
    });
    expect(moveClip(split, clipId, -1)).toMatchObject({ ok: false });
    expect(moveClip(split, 'nao-existe', 0)).toMatchObject({ error: { code: 'CLIP_NOT_FOUND' } });
  });

  it('permite encostar clipes (fim = início do próximo)', () => {
    const { project, clipId, ids } = base();
    const split = unwrap(splitClip(project, clipId, 4 * S, ids));
    const right = split.clips.find((c) => c.id !== clipId)!;
    const moved = unwrap(moveClip(split, right.id, 8 * S));
    const back = unwrap(moveClip(moved, right.id, 4 * S));
    expect(back.clips.find((c) => c.id === right.id)!.timelineStartUs).toBe(4 * S);
  });

  it('mover para a mesma posição é EDIT_NOOP (não entra no histórico)', () => {
    const { project, clipId } = base();
    expect(moveClip(project, clipId, 0)).toMatchObject({ error: { code: 'EDIT_NOOP' } });
  });
});

describe('trim (CA-002-05)', () => {
  it('apara início e fim ajustando entrada e saída da mídia', () => {
    const { project, clipId } = base();
    const a = unwrap(trimClipStart(project, clipId, 2 * S));
    expect(a.clips[0]).toMatchObject({
      timelineStartUs: 2 * S,
      sourceInUs: 2 * S,
      sourceOutUs: 10 * S,
    });
    const b = unwrap(trimClipEnd(a, clipId, 7 * S));
    expect(b.clips[0]).toMatchObject({
      timelineStartUs: 2 * S,
      sourceInUs: 2 * S,
      sourceOutUs: 7 * S,
    });
    // Reabrir o aparo recupera a mídia (não destrutivo).
    const c = unwrap(trimClipStart(b, clipId, 0));
    expect(c.clips[0]).toMatchObject({ sourceInUs: 0 });
  });

  it('não ultrapassa a duração da mídia nem o início dela', () => {
    const { project, clipId } = base();
    expect(trimClipEnd(project, clipId, 10 * S + 1)).toMatchObject({
      error: { code: 'TRIM_OUT_OF_RANGE' },
    });
    const moved = unwrap(moveClip(project, clipId, 5 * S));
    // sourceIn já é 0: recuar o início além de 0 na mídia é inválido.
    expect(trimClipStart(moved, clipId, 4 * S)).toMatchObject({
      error: { code: 'TRIM_OUT_OF_RANGE' },
    });
  });

  it('não deixa duração menor que 1 quadro nem invadir vizinhos', () => {
    const { project, clipId, ids } = base();
    expect(trimClipEnd(project, clipId, FRAME - 1).ok).toBe(false);
    expect(trimClipStart(project, clipId, 10 * S - FRAME + 1).ok).toBe(false);
    const split = unwrap(splitClip(project, clipId, 4 * S, ids));
    const right = split.clips.find((c) => c.id !== clipId)!;
    expect(trimClipEnd(split, clipId, 5 * S)).toMatchObject({ ok: false });
    expect(trimClipStart(split, right.id, 3 * S)).toMatchObject({ ok: false });
  });

  it('trimLimits respeita vizinhos e mídia', () => {
    const { project, clipId, ids } = base();
    const split = unwrap(splitClip(project, clipId, 4 * S, ids));
    const trimmed = unwrap(trimClipEnd(split, clipId, 3 * S)); // lacuna de 3 s a 4 s
    const limits = unwrap(trimLimits(trimmed, clipId));
    expect(limits).toEqual({
      startMinUs: 0,
      startMaxUs: 3 * S - FRAME,
      endMinUs: FRAME,
      endMaxUs: 4 * S, // pode reabrir até o vizinho, não até o fim da mídia
    });
  });
});

describe('removeClip', () => {
  it('remove só o clipe; a mídia continua no projeto', () => {
    const { project, clipId } = base();
    const next = unwrap(removeClip(project, clipId));
    expect(next.clips).toEqual([]);
    expect(next.assets).toHaveLength(1);
  });
});
