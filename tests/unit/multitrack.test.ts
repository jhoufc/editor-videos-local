import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  magnetStart,
  moveClip,
  rangeIsFree,
  removeClip,
  splitClip,
  trimClipStart,
} from '../../src/domain/edit';
import { resolveAudioSources, resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  clipTimelineDurationUs,
  createProject,
  ensureDefaultTracks,
  insertClip,
  tracksForDisplay,
  validateProject,
  type MediaAsset,
  type Project,
} from '../../src/domain/project';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { thumbnailTiles } from '../../src/domain/thumbnails';
import {
  currentProject,
  editorReducer,
  type EditorDocument,
} from '../../src/renderer/editor/editor-state';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const RED = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-0000000000a1', path: 'C:\\m\\red.mp4' });
const BLUE = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-0000000000a2',
  path: 'C:\\m\\blue.mp4',
  durationUs: 2 * S,
});
const TONE: MediaAsset = {
  id: 'aaaaaaaa-0000-4000-8000-0000000000a3',
  path: 'C:\\m\\tom.wav',
  kind: 'audio',
  durationUs: 3 * S,
  audio: true,
  status: 'ready',
};

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

function setup() {
  const ids = sequentialIds();
  let p = createProject({ initialTracks: 'default', name: 'Multi', newId: ids });
  for (const a of [RED, BLUE, TONE]) p = unwrap(addAsset(p, a));
  const byName = (n: string) => p.tracks.find((t) => t.name === n)!.id;
  return {
    p,
    ids,
    V1: byName('Vídeo 1'),
    V2: byName('Vídeo 2'),
    A1: byName('Áudio 1'),
    A2: byName('Áudio 2'),
  };
}

const insert = (p: Project, trackId: string, assetId: string, startUs: number, clipId: string) =>
  unwrap(insertClip(p, { trackId, assetId, timelineStartUs: startUs, clipId }));
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('faixas padrão (D-025/D-026)', () => {
  it('projeto antigo de 1 faixa ganha as faixas que faltam sem perder IDs', () => {
    const text = readFileSync(
      new URL('../fixtures/projeto-carta-001.clarocut', import.meta.url),
      'utf8',
    );
    const old = unwrap(parseProject(text));
    const upgraded = ensureDefaultTracks(old, sequentialIds());
    expect(upgraded.tracks[0]).toEqual(old.tracks[0]);
    expect(upgraded.tracks.map((t) => t.name)).toEqual([
      'Vídeo 1',
      'Vídeo 2',
      'Áudio 1',
      'Áudio 2',
    ]);
    expect(upgraded.clips).toEqual(old.clips);
    expect(validateProject(upgraded)).toEqual([]);
    expect(ensureDefaultTracks(upgraded)).toBe(upgraded); // idempotente
  });

  it('ordem visual: vídeos do topo (maior order) para baixo, depois áudios', () => {
    const { p } = setup();
    expect(tracksForDisplay(p).map((t) => t.name)).toEqual([
      'Vídeo 2',
      'Vídeo 1',
      'Áudio 1',
      'Áudio 2',
    ]);
  });
});

describe('compatibilidade e colisões entre faixas (R5)', () => {
  it('insere áudio só em faixa de áudio e vídeo só em faixa de vídeo', () => {
    const { p, V1, A1 } = setup();
    expect(insertClip(p, { trackId: A1, assetId: TONE.id, timelineStartUs: 0 }).ok).toBe(true);
    expect(insertClip(p, { trackId: V1, assetId: TONE.id, timelineStartUs: 0 })).toMatchObject({
      error: { code: 'TRACK_KIND_MISMATCH' },
    });
    expect(insertClip(p, { trackId: A1, assetId: RED.id, timelineStartUs: 0 })).toMatchObject({
      error: { code: 'TRACK_KIND_MISMATCH' },
    });
  });

  it('sobreposição permitida entre faixas diferentes, proibida na mesma', () => {
    const { p, V1, V2 } = setup();
    const a = insert(p, V1, RED.id, 0, cid(1));
    const b = insert(a, V2, BLUE.id, 1 * S, cid(2));
    expect(validateProject(b)).toEqual([]);
    expect(insertClip(b, { trackId: V1, assetId: BLUE.id, timelineStartUs: 9 * S })).toMatchObject({
      error: { code: 'CLIP_OVERLAP' },
    });
    expect(rangeIsFree(b, V1, 10 * S, 1 * S)).toBe(true);
    expect(rangeIsFree(b, V1, 9 * S, 1 * S)).toBe(false);
    expect(rangeIsFree(b, V1, 0, 10 * S, cid(1))).toBe(true);
  });
});

describe('moveClip entre faixas (CA-003-08)', () => {
  it('muda faixa e posição numa transação, preservando ID, duração e origem', () => {
    const { p, V1, V2 } = setup();
    const a = insert(p, V1, RED.id, 0, cid(1));
    const split = unwrap(splitClip(a, cid(1), 4 * S, () => cid(2)));
    const moved = unwrap(moveClip(split, cid(2), 5 * S, V2));
    const clip = moved.clips.find((c) => c.id === cid(2))!;
    expect(clip).toMatchObject({
      trackId: V2,
      timelineStartUs: 5 * S,
      sourceInUs: 4 * S,
      sourceOutUs: 10 * S,
    });
    expect(clipTimelineDurationUs(clip)).toBe(6 * S);
    expect(moved.clips).toHaveLength(2); // mover não copia
  });

  it('rejeita faixa incompatível, colisão no destino e faixa inexistente sem alterar nada', () => {
    const { p, V1, V2, A1 } = setup();
    const a = insert(insert(p, V1, RED.id, 0, cid(1)), V2, BLUE.id, 0, cid(2));
    expect(moveClip(a, cid(1), 0, A1)).toMatchObject({ error: { code: 'TRACK_KIND_MISMATCH' } });
    expect(moveClip(a, cid(1), 1 * S, V2)).toMatchObject({ error: { code: 'CLIP_OVERLAP' } });
    expect(moveClip(a, cid(1), 0, 'ffffffff-0000-4000-8000-000000000000')).toMatchObject({
      error: { code: 'TRACK_NOT_FOUND' },
    });
    expect(moveClip(a, cid(1), 0, V1)).toMatchObject({ error: { code: 'EDIT_NOOP' } });
  });

  it('dividir, aparar e remover funcionam em faixas de áudio', () => {
    const { p, A2 } = setup();
    const a = insert(p, A2, TONE.id, 1 * S, cid(1));
    const split = unwrap(splitClip(a, cid(1), 2 * S, () => cid(2)));
    const trimmed = unwrap(trimClipStart(split, cid(2), 2.5 * S));
    expect(trimmed.clips.find((c) => c.id === cid(2))).toMatchObject({ sourceInUs: 1.5 * S });
    expect(unwrap(removeClip(trimmed, cid(1))).clips).toHaveLength(1);
  });

  it('desfazer/refazer de movimento entre faixas restaura a faixa', () => {
    const { p, V1, V2 } = setup();
    const a = insert(p, V1, RED.id, 0, cid(1));
    let s = editorReducer(null, { type: 'load', project: a, fileName: null }) as EditorDocument;
    s = editorReducer(s, { type: 'apply', project: unwrap(moveClip(a, cid(1), 2 * S, V2)) })!;
    expect(currentProject(s).clips[0]).toMatchObject({ trackId: V2, timelineStartUs: 2 * S });
    s = editorReducer(s, { type: 'undo' })!;
    expect(currentProject(s).clips[0]).toMatchObject({ trackId: V1, timelineStartUs: 0 });
    s = editorReducer(s, { type: 'redo' })!;
    expect(currentProject(s).clips[0]).toMatchObject({ trackId: V2 });
  });
});

describe('magnetStart', () => {
  it('encosta em bordas da faixa de destino, playhead e zero dentro da tolerância', () => {
    const { p, V1 } = setup();
    const a = insert(p, V1, BLUE.id, 3 * S, cid(1)); // 3–5 s
    const tol = 100_000;
    expect(magnetStart(a, V1, 5.05 * S, 1 * S, tol, 0)).toBe(5 * S); // início no fim do clipe
    expect(magnetStart(a, V1, 1.95 * S, 1 * S, tol, 0)).toBe(2 * S); // fim no início do clipe
    expect(magnetStart(a, V1, 0.04 * S, 1 * S, tol, 9 * S)).toBe(0);
    expect(magnetStart(a, V1, 8.97 * S, 1 * S, tol, 9 * S)).toBe(9 * S);
    expect(magnetStart(a, V1, 7 * S, 1 * S, tol, 0)).toBeNull();
  });
});

describe('composição (D-027, CA-003-09/10)', () => {
  it('camada superior cobre a inferior; lacuna no topo mostra a de baixo; nada → preto', () => {
    const { p, V1, V2 } = setup();
    const a = insert(insert(p, V1, RED.id, 0, cid(1)), V2, BLUE.id, 2 * S, cid(2)); // RED 0–10, BLUE 2–4
    expect(resolvePreview(a, 1 * S)).toMatchObject({ kind: 'clip', asset: { id: RED.id } });
    expect(resolvePreview(a, 3 * S)).toMatchObject({
      kind: 'clip',
      asset: { id: BLUE.id },
      sourceUs: 1 * S,
    });
    expect(resolvePreview(a, 5 * S)).toMatchObject({
      kind: 'clip',
      asset: { id: RED.id },
      sourceUs: 5 * S,
    });
    const gap = unwrap(moveClip(a, cid(1), 6 * S)); // RED 6–16, BLUE 2–4
    expect(resolvePreview(gap, 1 * S)).toEqual({ kind: 'gap', nextStartUs: 2 * S });
    expect(resolvePreview(gap, 5 * S)).toEqual({ kind: 'gap', nextStartUs: 6 * S });
  });

  it('mídia ausente na camada visível não é transparente', () => {
    const { p, V1, V2 } = setup();
    let a = insert(insert(p, V1, RED.id, 0, cid(1)), V2, BLUE.id, 0, cid(2));
    a = {
      ...a,
      assets: a.assets.map((x) => (x.id === BLUE.id ? { ...x, status: 'missing' as const } : x)),
    };
    expect(resolvePreview(a, 1 * S)).toMatchObject({ kind: 'missing', clip: { id: cid(2) } });
  });
});

describe('fontes de áudio por faixa (D-035, substitui D-028)', () => {
  it('cada faixa contribui com o próprio clipe ativo; fora do intervalo não toca', () => {
    const { p, V1, A1 } = setup();
    const a = insert(insert(p, V1, RED.id, 0, cid(1)), A1, TONE.id, 1 * S, cid(2));
    const at2 = resolveAudioSources(a, 2 * S);
    expect(at2.map((x) => [x.track.id, x.clip.id, x.sourceUs])).toEqual([
      [V1, cid(1), 2 * S],
      [A1, cid(2), 1 * S],
    ]);
    expect(resolveAudioSources(a, 0.5 * S).map((x) => x.clip.id)).toEqual([cid(1)]);
    expect(resolveAudioSources(a, 4.5 * S).map((x) => x.clip.id)).toEqual([cid(1)]); // tom acabou em 4 s
  });

  it('faixa muda continua listada com ganho 0 (inaudível)', () => {
    const { p, A1 } = setup();
    const a = insert(p, A1, TONE.id, 0, cid(1));
    const muted = { ...a, tracks: a.tracks.map((t) => (t.id === A1 ? { ...t, muted: true } : t)) };
    expect(resolveAudioSources(muted, 1 * S)[0]).toMatchObject({ gain: 0 });
  });
});

describe('persistência multifaixa (CA-003-13)', () => {
  it('salvar/reabrir preserva faixas, ordens, tipos, clipes e posições', () => {
    const { p, V1, V2, A1 } = setup();
    const a = insert(
      insert(insert(p, V1, RED.id, 0, cid(1)), V2, BLUE.id, 2 * S, cid(2)),
      A1,
      TONE.id,
      0,
      cid(3),
    );
    expect(parseProject(serializeProject(a))).toEqual({ ok: true, value: a });
  });
});

describe('thumbnailTiles (D-029, CA-003-05)', () => {
  const scale = { pxPerSecond: 80 };
  const clip = { timelineStartUs: 2 * S, sourceInUs: 1 * S, sourceOutUs: 5 * S, speed: 1 };

  it('primeiro ladrilho no ponto de entrada; nenhum alcança o ponto de saída', () => {
    const tiles = thumbnailTiles(clip, scale, 40); // 4 s × 80 px = 320 px → 8 ladrilhos de 0,5 s
    expect(tiles).toHaveLength(8);
    expect(tiles[0]).toMatchObject({ offsetPx: 0, sourceUs: 1 * S });
    expect(tiles[1]!.sourceUs).toBe(1.5 * S);
    expect(tiles.every((t) => t.sourceUs >= clip.sourceInUs && t.sourceUs < clip.sourceOutUs)).toBe(
      true,
    );
  });

  it('aparar muda as origens; mover não muda', () => {
    const trimmed = thumbnailTiles(
      { ...clip, timelineStartUs: 3 * S, sourceInUs: 2 * S },
      scale,
      40,
    );
    expect(trimmed[0]!.sourceUs).toBe(2 * S);
    const moved = thumbnailTiles({ ...clip, timelineStartUs: 50 * S }, scale, 40);
    expect(moved.map((t) => t.sourceUs)).toEqual(
      thumbnailTiles(clip, scale, 40).map((t) => t.sourceUs),
    );
  });

  it('acompanha o zoom, limita a quantidade e só gera o trecho visível', () => {
    expect(thumbnailTiles(clip, { pxPerSecond: 20 }, 40)).toHaveLength(2);
    expect(thumbnailTiles(clip, { pxPerSecond: 600 }, 40)).toHaveLength(60); // limite
    const visible = thumbnailTiles(clip, scale, 40, { startUs: 3 * S, endUs: 4 * S });
    expect(visible.map((t) => t.index)).toEqual([2, 3]);
  });
});

describe('desempenho do domínio (T10)', () => {
  it('300 clipes curtos: mover e validar continua rápido', () => {
    const { p, V1 } = setup();
    let project = p;
    const clips = Array.from({ length: 300 }, (_, i) => ({
      id: cid(1000 + i),
      trackId: V1,
      assetId: RED.id,
      timelineStartUs: i * 200_000,
      sourceInUs: 0,
      sourceOutUs: 100_000,
      speed: 1,
      transform: { scale: 1, x: 0, y: 0 },
      matte: null,
    }));
    project = { ...project, clips };
    expect(validateProject(project)).toEqual([]);
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) moveClip(project, cid(1150), 30_000_000 + i * 200_000);
    const perMove = (performance.now() - t0) / 50;
    expect(perMove).toBeLessThan(20); // ms por proposta de arraste (validação completa)
  });
});
