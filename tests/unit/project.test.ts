import { describe, expect, it } from 'vitest';
import {
  addAsset,
  clipTimelineDurationUs,
  createProject,
  insertClip,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { sequentialIds, videoAsset } from '../helpers';

const CLIP_ID = 'cccccccc-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-03T12:00:00.000Z');

function projectWithAsset(overrides = {}): Project {
  const project = createProject({
    initialTracks: 'default',
    name: 'Teste',
    now: NOW,
    newId: sequentialIds(),
  });
  const added = addAsset(project, videoAsset(overrides));
  if (!added.ok) throw new Error(added.error.message);
  return added.value;
}

describe('createProject', () => {
  it('cria projeto 1920x1080 com as faixas padrão válidas (D-025)', () => {
    const project = createProject({
      initialTracks: 'default',
      name: '  Meu vídeo ',
      now: NOW,
      newId: sequentialIds(),
    });
    expect(project).toMatchObject({
      schemaVersion: 2,
      name: 'Meu vídeo',
      width: 1920,
      height: 1080,
    });
    expect(project.tracks.map((t) => [t.name, t.kind, t.order])).toEqual([
      ['Vídeo 1', 'video', 0],
      ['Vídeo 2', 'video', 1],
      ['Áudio 1', 'audio', 2],
      ['Áudio 2', 'audio', 3],
    ]);
    expect(project.tracks.every((t) => t.projectId === project.id)).toBe(true);
    expect(project.createdAt).toBe(NOW.toISOString());
    expect(validateProject(project)).toEqual([]);
  });

  it('usa nome padrão quando vazio', () => {
    expect(createProject({ initialTracks: 'default', name: '   ' }).name).toBe(
      'Projeto sem título',
    );
  });
});

describe('clipTimelineDurationUs (CA-005)', () => {
  it('10 s a 2x ocupa 5 s e a 0,5x ocupa 20 s', () => {
    const base = { sourceInUs: 0, sourceOutUs: 10_000_000 };
    expect(clipTimelineDurationUs({ ...base, speed: 2 })).toBe(5_000_000);
    expect(clipTimelineDurationUs({ ...base, speed: 0.5 })).toBe(20_000_000);
  });
});

describe('insertClip', () => {
  it('insere a mídia inteira no tempo zero', () => {
    const project = projectWithAsset();
    const trackId = project.tracks[0]!.id;
    const result = insertClip(
      project,
      { trackId, assetId: videoAsset().id, timelineStartUs: 0 },
      () => CLIP_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.clips).toEqual([
      expect.objectContaining({
        trackId,
        timelineStartUs: 0,
        sourceInUs: 0,
        sourceOutUs: 10_000_000,
        speed: 1,
      }),
    ]);
    expect(validateProject(result.value)).toEqual([]);
    // Imutável: projeto original não muda.
    expect(project.clips).toHaveLength(0);
  });

  it('rejeita sobreposição na mesma faixa', () => {
    const project = projectWithAsset();
    const input = { trackId: project.tracks[0]!.id, assetId: videoAsset().id, timelineStartUs: 0 };
    const first = insertClip(project, input);
    if (!first.ok) throw new Error();
    const second = insertClip(first.value, input);
    expect(second).toMatchObject({ ok: false, error: { code: 'CLIP_OVERLAP' } });
  });

  it('rejeita mídia de áudio em faixa de vídeo (RN-002)', () => {
    const project = projectWithAsset({
      kind: 'audio',
      width: undefined,
      height: undefined,
      fps: undefined,
    });
    const result = insertClip(project, {
      trackId: project.tracks[0]!.id,
      assetId: videoAsset().id,
      timelineStartUs: 0,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'TRACK_KIND_MISMATCH' } });
  });

  it('rejeita mídia ausente e posição inválida', () => {
    const missing = projectWithAsset({ status: 'missing' });
    const trackId = missing.tracks[0]!.id;
    expect(
      insertClip(missing, { trackId, assetId: videoAsset().id, timelineStartUs: 0 }),
    ).toMatchObject({
      error: { code: 'ASSET_UNAVAILABLE' },
    });
    const ready = projectWithAsset();
    for (const start of [-1, 0.5, Number.NaN]) {
      expect(
        insertClip(ready, { trackId, assetId: videoAsset().id, timelineStartUs: start }),
      ).toMatchObject({
        error: { code: 'CLIP_INVALID_START' },
      });
    }
  });
});

describe('validateProject', () => {
  const valid = () => {
    const p = projectWithAsset();
    const r = insertClip(
      p,
      { trackId: p.tracks[0]!.id, assetId: videoAsset().id, timelineStartUs: 0 },
      () => CLIP_ID,
    );
    if (!r.ok) throw new Error();
    return r.value;
  };

  it.each([
    ['velocidade zero', (p: Project) => (p.clips[0]!.speed = 0)],
    ['velocidade NaN', (p: Project) => (p.clips[0]!.speed = Number.NaN)],
    ['velocidade 3x', (p: Project) => (p.clips[0]!.speed = 3)],
    ['sourceOut <= sourceIn', (p: Project) => (p.clips[0]!.sourceInUs = 10_000_000)],
    ['recorte além da mídia', (p: Project) => (p.clips[0]!.sourceOutUs = 10_000_001)],
    ['tempo fracionário', (p: Project) => (p.clips[0]!.timelineStartUs = 1.5)],
    [
      'faixa inexistente',
      (p: Project) => (p.clips[0]!.trackId = 'ffffffff-0000-4000-8000-000000000000'),
    ],
    ['ID duplicado', (p: Project) => (p.clips[0]!.id = p.id)],
    [
      'ordem duplicada',
      (p: Project) =>
        p.tracks.push({ ...p.tracks[0]!, id: 'eeeeeeee-0000-4000-8000-000000000000' }),
    ],
    ['resolução diferente', (p: Project) => ((p as { width: number }).width = 1280)],
  ])('detecta %s', (_label, mutate) => {
    const project = structuredClone(valid());
    mutate(project);
    expect(validateProject(project).length).toBeGreaterThan(0);
  });

  it('detecta sobreposição em projeto carregado', () => {
    const project = structuredClone(valid());
    project.clips.push({
      ...project.clips[0]!,
      id: 'dddddddd-0000-4000-8000-000000000000',
      timelineStartUs: 5_000_000,
    });
    expect(validateProject(project)).toEqual([expect.stringContaining('sobrepostos')]);
  });
});
