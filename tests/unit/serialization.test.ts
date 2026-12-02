import { describe, expect, it } from 'vitest';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { sequentialIds, videoAsset } from '../helpers';

function sampleProject(): Project {
  const ids = sequentialIds();
  let project = createProject({
    initialTracks: 'default',
    name: 'Ida e volta',
    now: new Date('2026-11-03T12:00:00Z'),
    newId: ids,
  });
  const added = addAsset(project, videoAsset({ fps: { num: 30000, den: 1001 } }));
  if (!added.ok) throw new Error();
  project = added.value;
  const inserted = insertClip(
    project,
    { trackId: project.tracks[0]!.id, assetId: videoAsset().id, timelineStartUs: 0 },
    ids,
  );
  if (!inserted.ok) throw new Error();
  return inserted.value;
}

describe('serialização do projeto', () => {
  it('ida e volta preserva IDs, metadados, recortes e velocidade (CA-007)', () => {
    const project = sampleProject();
    const parsed = parseProject(serializeProject(project));
    expect(parsed).toEqual({ ok: true, value: project });
  });

  it('grava schemaVersion', () => {
    expect(JSON.parse(serializeProject(sampleProject())).schemaVersion).toBe(7);
  });

  it('preserva campos desconhecidos em vez de descartá-los (D-016)', () => {
    const raw = JSON.parse(serializeProject(sampleProject()));
    raw.extra = { nota: 'x' };
    raw.clips[0].rotulo = 'cena 1';
    raw.tracks[0].cor = '#fff';
    const parsed = parseProject(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const again = JSON.parse(serializeProject(parsed.value));
    expect(again.extra).toEqual({ nota: 'x' });
    expect(again.clips[0].rotulo).toBe('cena 1');
    expect(again.tracks[0].cor).toBe('#fff');
  });

  it('campo conhecido inválido continua rejeitado mesmo com extras', () => {
    const raw = JSON.parse(serializeProject(sampleProject()));
    raw.clips[0].sourceOutUs = -5;
    raw.clips[0].rotulo = 'x';
    expect(parseProject(JSON.stringify(raw))).toMatchObject({ ok: false });
  });

  it('chave __proto__ no arquivo não polui protótipos', () => {
    const text = serializeProject(sampleProject()).replace(
      '"schemaVersion": 3,',
      '"schemaVersion": 3, "__proto__": { "polluted": true },',
    );
    const parsed = parseProject(text);
    expect(parsed.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    ['JSON inválido', '{', 'PROJECT_JSON_INVALID'],
    ['sem schema', '{}', 'PROJECT_SCHEMA_MISSING'],
    ['array', '[]', 'PROJECT_INVALID'],
    ['schema mais novo', JSON.stringify({ schemaVersion: 99 }), 'PROJECT_SCHEMA_NEWER'],
    ['estrutura incompleta', JSON.stringify({ schemaVersion: 1 }), 'PROJECT_INVALID'],
  ])('rejeita %s', (_label, text, code) => {
    expect(parseProject(text)).toMatchObject({ ok: false, error: { code } });
  });

  it('rejeita projeto com velocidade inválida', () => {
    const raw = JSON.parse(serializeProject(sampleProject()));
    raw.clips[0].speed = 0;
    expect(parseProject(JSON.stringify(raw))).toMatchObject({
      ok: false,
      error: { code: 'PROJECT_INVALID' },
    });
  });
});
