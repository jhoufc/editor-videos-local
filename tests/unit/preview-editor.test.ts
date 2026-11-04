import { describe, expect, it } from 'vitest';
import { moveClip, splitClip } from '../../src/domain/edit';
import { resolvePreview } from '../../src/domain/preview';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import {
  currentProject,
  editorReducer,
  isDirty,
  selectedClip,
  type EditorDocument,
} from '../../src/renderer/editor/editor-state';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;

function project(): Project {
  const ids = sequentialIds();
  const p = createProject({ initialTracks: 'default', name: 'P', newId: ids });
  const a = addAsset(p, videoAsset());
  if (!a.ok) throw new Error();
  const i = insertClip(a.value, {
    trackId: a.value.tracks[0]!.id,
    assetId: videoAsset().id,
    timelineStartUs: 0,
    clipId: 'cccccccc-0000-4000-8000-000000000001',
  });
  if (!i.ok) throw new Error();
  return i.value;
}

describe('resolvePreview (sincronização playhead → mídia)', () => {
  it('mapeia tempo da timeline para tempo da mídia respeitando entrada', () => {
    const p = project();
    const split = splitClip(p, p.clips[0]!.id, 4 * S, () => 'dddddddd-0000-4000-8000-000000000001');
    if (!split.ok) throw new Error();
    const moved = moveClip(split.value, 'dddddddd-0000-4000-8000-000000000001', 6 * S);
    if (!moved.ok) throw new Error();
    // Parte direita (mídia 4–10 s) agora em 6–12 s: t=7 s → mídia 5 s.
    expect(resolvePreview(moved.value, 7 * S)).toMatchObject({
      kind: 'clip',
      sourceUs: 5 * S,
      clipEndUs: 12 * S,
    });
    // Lacuna 4–6 s aponta o próximo clipe.
    expect(resolvePreview(moved.value, 5 * S)).toEqual({ kind: 'gap', nextStartUs: 6 * S });
    expect(resolvePreview(moved.value, 12 * S)).toEqual({ kind: 'end' });
  });

  it('nunca pede tempo de mídia fora do intervalo editado', () => {
    const p = project();
    const target = resolvePreview(p, 10 * S - 1);
    expect(target.kind).toBe('clip');
    if (target.kind === 'clip') expect(target.sourceUs).toBeLessThan(10 * S);
  });

  it('mídia ausente vira trecho indisponível, sem remover o clipe', () => {
    const p = project();
    const missing: Project = {
      ...p,
      assets: p.assets.map((a) => ({ ...a, status: 'missing' as const })),
    };
    expect(resolvePreview(missing, 1 * S)).toMatchObject({ kind: 'missing', clipEndUs: 10 * S });
  });
});

describe('editorReducer (estado após operações)', () => {
  const load = (): EditorDocument =>
    editorReducer(null, { type: 'load', project: project(), fileName: 'a.clarocut' })!;

  it('marca alterado após edição e limpa ao desfazer até o salvo', () => {
    let s = load();
    expect(isDirty(s)).toBe(false);
    const moved = moveClip(currentProject(s), s.history.present.clips[0]!.id, 2 * S);
    if (!moved.ok) throw new Error();
    s = editorReducer(s, { type: 'apply', project: moved.value })!;
    expect(isDirty(s)).toBe(true);
    s = editorReducer(s, { type: 'undo' })!;
    expect(isDirty(s)).toBe(false);
    s = editorReducer(s, { type: 'redo' })!;
    expect(isDirty(s)).toBe(true);
    const saved = { ...currentProject(s), updatedAt: new Date().toISOString() };
    s = editorReducer(s, { type: 'saved', project: saved, fileName: 'b.clarocut' })!;
    expect(isDirty(s)).toBe(false);
    expect(s.history.past).toHaveLength(1); // salvar não cria entrada
  });

  it('seleção por ID sobrevive a divisões e some se o clipe deixa de existir', () => {
    let s = load();
    const id = currentProject(s).clips[0]!.id;
    s = editorReducer(s, { type: 'select', clipId: id })!;
    const split = splitClip(currentProject(s), id, 3 * S);
    if (!split.ok) throw new Error();
    s = editorReducer(s, { type: 'apply', project: split.value })!;
    expect(selectedClip(s)?.id).toBe(id);
    const other = currentProject(s).clips.find((c) => c.id !== id)!;
    s = editorReducer(s, { type: 'select', clipId: other.id })!;
    s = editorReducer(s, { type: 'undo' })!; // desfaz a divisão: `other` não existe mais
    expect(selectedClip(s)).toBeUndefined();
  });
});
