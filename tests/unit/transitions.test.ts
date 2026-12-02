import { describe, expect, it } from 'vitest';
import {
  moveClip,
  removeClip,
  sequenceDurationUs,
  splitClip,
  trimClipEnd,
  setClipSpeed,
  setTrackLocked,
} from '../../src/domain/edit';
import {
  addAsset,
  createProject,
  validateProject,
  type Clip,
  type Project,
} from '../../src/domain/project';
import { parseProjectDetailed, serializeProject } from '../../src/domain/serialization';
import { frameToUs } from '../../src/domain/time';
import { DEFAULT_TRANSFORM } from '../../src/domain/transform';
import {
  activeTransitionOnTrack,
  applyTransition,
  effectiveTransitions,
  reconcileNotice,
  reconcileTransitions,
  reconcileTransitionsReport,
  removeTransition,
  setTransitionDuration,
  setTransitionKind,
  transitionFreeze,
  transitionGain,
  transitionLimits,
  transitionVisual,
  TRANSITION_CATALOG,
  type TransitionKind,
} from '../../src/domain/transitions';
import { editorReducer, type EditorState } from '../../src/renderer/editor/editor-state';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const FPS = { num: 30, den: 1 };
const f = (n: number) => frameToUs(n, FPS);
const ASSET = videoAsset(); // 10 s
const A = 'cccccccc-0000-4000-8000-00000000000a';
const B = 'cccccccc-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';

function clip(
  id: string,
  trackId: string,
  start: number,
  inUs: number,
  outUs: number,
  speed = 1,
): Clip {
  return {
    id,
    trackId,
    assetId: ASSET.id,
    timelineStartUs: start,
    sourceInUs: inUs,
    sourceOutUs: outUs,
    speed,
    transform: { ...DEFAULT_TRANSFORM },
    matte: null,
  };
}

/** A = [0, 4 s) lendo 2–6 s (alças dos dois lados); B = [4, 8 s) lendo 0–4 s (sem alça antes). */
function base(clips?: (track: string) => Clip[]) {
  const ids = sequentialIds();
  const created = createProject({ initialTracks: 'default', name: 'T', newId: ids });
  const added = addAsset(created, ASSET);
  if (!added.ok) throw new Error(added.error.message);
  const video = added.value.tracks.find((t) => t.kind === 'video')!.id;
  const audio = added.value.tracks.find((t) => t.kind === 'audio')!.id;
  const project: Project = {
    ...added.value,
    clips: clips
      ? clips(video)
      : [clip(A, video, 0, 2 * S, 6 * S), clip(B, video, 4 * S, 0, 4 * S)],
  };
  expect(validateProject(project)).toEqual([]);
  return { project, video, audio, ids };
}

function must<T>(
  r: { ok: true; value: T } | { ok: false; error: { code: string; message: string } },
): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}

const dissolve = (p: Project, ids: () => string, durationUs?: number) =>
  must(applyTransition(p, { kind: 'dissolve', fromClipId: A, toClipId: B, durationUs }, ids));

describe('aplicar transição', () => {
  it('cria dissolver com 0,5 s (15 quadros) centrado no corte, sem mexer na sequência', () => {
    const { project, ids, video } = base();
    const next = dissolve(project, ids);
    expect(next.transitions).toHaveLength(1);
    expect(next.transitions[0]!.durationUs).toBe(f(15));
    expect(next.clips).toBe(project.clips);
    expect(sequenceDurationUs(next)).toBe(sequenceDurationUs(project));
    const [entry] = effectiveTransitions(next);
    expect(entry!.trackId).toBe(video);
    expect(entry!.window.startFrame).toBe(120 - 7);
    expect(entry!.window.frames).toBe(15);
    expect(validateProject(next)).toEqual([]);
  });

  it('explica por que não aplica: afastados, faixa de áudio, bloqueada', () => {
    const { project, ids, video } = base((v) => [
      clip(A, v, 0, 0, 2 * S),
      clip(B, v, 3 * S, 0, 2 * S),
    ]);
    const apart = applyTransition(project, { kind: 'dissolve', fromClipId: A, toClipId: B }, ids);
    expect(apart.ok || apart.error.code).toBe('TRANSITION_INELIGIBLE');
    expect(!apart.ok && apart.error.message).toMatch(/encostados/);

    const locked = must(setTrackLocked(base().project, video, true));
    const r = applyTransition(locked, { kind: 'dissolve', fromClipId: A, toClipId: B }, ids);
    expect(r.ok || r.error.code).toBe('TRACK_LOCKED');
  });

  it('recusa faixa de áudio', () => {
    const ids = sequentialIds();
    const created = createProject({ initialTracks: 'default', name: 'T', newId: ids });
    const audioAsset = {
      ...videoAsset({ id: 'aaaaaaaa-0000-4000-8000-0000000000a2' }),
      kind: 'audio' as const,
    };
    delete (audioAsset as { width?: number }).width;
    delete (audioAsset as { height?: number }).height;
    const added = must(addAsset(created, audioAsset));
    const track = added.tracks.find((t) => t.kind === 'audio')!.id;
    const p: Project = {
      ...added,
      clips: [
        { ...clip(A, track, 0, 0, 2 * S), assetId: audioAsset.id },
        { ...clip(B, track, 2 * S, 0, 2 * S), assetId: audioAsset.id },
      ],
    };
    const r = applyTransition(p, { kind: 'dissolve', fromClipId: A, toClipId: B }, ids);
    expect(!r.ok && r.error.message).toMatch(/faixas de vídeo/);
  });

  it('reduz a duração ao que cabe e recusa abaixo de 2 quadros', () => {
    // A tem só 3 quadros: floor(n/2) ≤ 3 → n ≤ 7.
    const { project, ids } = base((v) => [clip(A, v, 0, 0, f(3)), clip(B, v, f(3), 0, 4 * S)]);
    const next = dissolve(project, ids, 2 * S);
    expect(next.transitions[0]!.durationUs).toBe(f(7));
    expect(transitionLimits(next, next.transitions[0]!.id)).toMatchObject({
      minFrames: 2,
      maxFrames: 7,
    });

    const tiny = base((v) => [clip(A, v, 0, 0, f(1)), clip(B, v, f(1), 0, f(1))]);
    // Junção de 1 + 1 quadro ainda comporta 2 quadros; Surgir num clipe de 1 quadro não.
    expect(dissolve(tiny.project, tiny.ids).transitions[0]!.durationUs).toBe(f(2));
    const r = applyTransition(
      tiny.project,
      { kind: 'fade-in', fromClipId: null, toClipId: B },
      tiny.ids,
    );
    expect(r.ok || r.error.code).toBe('TRANSITION_TOO_SHORT');
  });

  it('nova transição na mesma junção troca o efeito e mantém id e duração', () => {
    const { project, ids } = base();
    const first = dissolve(project, ids, S);
    const second = must(
      applyTransition(first, { kind: 'dip-black', fromClipId: A, toClipId: B }, ids),
    );
    expect(second.transitions).toHaveLength(1);
    expect(second.transitions[0]).toMatchObject({
      id: first.transitions[0]!.id,
      kind: 'dip-black',
      durationUs: f(30),
    });
  });

  it('Sumir no fim de A substitui a transição que ocupava essa borda', () => {
    const { project, ids } = base();
    const withDissolve = dissolve(project, ids);
    const next = must(
      applyTransition(withDissolve, { kind: 'fade-out', fromClipId: A, toClipId: null }, ids),
    );
    expect(next.transitions.map((t) => t.kind)).toEqual(['fade-out']);
  });

  it('transições nas duas bordas de um clipe não se sobrepõem', () => {
    // B tem 10 quadros; Surgir em B com 8 quadros deixa 2 para o lado de B do dissolver.
    const { project, ids } = base((v) => [
      clip(A, v, 0, 0, 2 * S),
      clip(B, v, 2 * S, 0, f(10)),
      clip(C, v, 2 * S + f(10), 0, 2 * S),
    ]);
    const p1 = must(
      applyTransition(
        project,
        { kind: 'fade-in', fromClipId: null, toClipId: B, durationUs: f(8) },
        ids,
      ),
    );
    const p2 = must(
      applyTransition(p1, { kind: 'dissolve', fromClipId: B, toClipId: C, durationUs: S }, ids),
    );
    const t = p2.transitions.find((x) => x.kind === 'dissolve')!;
    expect(t.durationUs).toBe(f(5)); // floor(5/2) = 2 quadros de B
  });
});

describe('editar e remover', () => {
  it('duração fora do limite é erro; efeito de outra categoria é recusado', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    const id = p.transitions[0]!.id;
    expect(must(setTransitionDuration(p, id, S)).transitions[0]!.durationUs).toBe(f(30));
    const tooLong = setTransitionDuration(p, id, 10 * S);
    expect(tooLong.ok || tooLong.error.code).toBe('TRANSITION_DURATION');
    expect(must(setTransitionKind(p, id, 'wipe-left')).transitions[0]!.kind).toBe('wipe-left');
    const wrong = setTransitionKind(p, id, 'fade-in');
    expect(wrong.ok || wrong.error.code).toBe('TRANSITION_KIND');
    expect(must(removeTransition(p, id)).transitions).toEqual([]);
  });
});

describe('reconciliação após edições', () => {
  it('mover B para longe remove a transição e gera aviso', () => {
    const { project, ids, video } = base();
    const p = dissolve(project, ids);
    const moved = must(moveClip(p, B, 9 * S, video));
    const report = reconcileTransitionsReport(p, moved);
    expect(report.project.transitions).toEqual([]);
    expect(report.removed).toBe(1);
    expect(reconcileNotice(report)).toBe('1 transição foi removida para caber nos clipes.');
  });

  it('aparar A deixando pouco espaço encurta a transição', () => {
    const { project, ids, video } = base((v) => [
      clip(A, v, 0, 0, 2 * S),
      clip(B, v, 2 * S, 0, 4 * S),
    ]);
    const p = dissolve(project, ids, S); // 30 quadros: 15 de A
    // Aparar o fim de A afasta os clipes: transição removida.
    const trimmed = must(trimClipEnd(p, A, 1 * S));
    expect(reconcileTransitions(p, trimmed).transitions).toEqual([]);
    // Encurtar A pelo início mantém a junção, com só 9 quadros de A disponíveis.
    const shortA: Project = { ...p, clips: [clip(A, video, f(51), f(51), 2 * S), p.clips[1]!] };
    const report = reconcileTransitionsReport(p, shortA);
    expect(report.shortened).toBe(1);
    expect(report.project.transitions[0]!.durationUs).toBe(f(19));
  });

  it('dividir A passa a borda final para a parte direita', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    const split = must(splitClip(p, A, 2 * S, ids));
    const right = split.clips.find((c) => c.id !== A && c.id !== B)!;
    const next = reconcileTransitions(p, split);
    expect(next.transitions[0]!.fromClipId).toBe(right.id);
  });

  it('remover B remove a transição', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    expect(reconcileTransitions(p, must(removeClip(p, B))).transitions).toEqual([]);
  });

  it('velocidade que encurta B ajusta a duração', () => {
    const { project, ids } = base((v) => [clip(A, v, 0, 0, 2 * S), clip(B, v, 2 * S, 0, f(10))]);
    const p = dissolve(project, ids, f(20)); // ceil(n/2) ≤ 10 → 20 quadros
    expect(p.transitions[0]!.durationUs).toBe(f(20));
    const faster = must(setClipSpeed(p, B, 2)); // B passa a 5 quadros
    expect(reconcileTransitions(p, faster).transitions[0]!.durationUs).toBe(f(10));
  });

  it('é idempotente e mantém a referência quando nada muda', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    expect(reconcileTransitions(p, p)).toBe(p);
    const once = reconcileTransitions(p, {
      ...p,
      clips: [p.clips[0]!, { ...p.clips[1]!, sourceOutUs: f(5) }],
    });
    expect(reconcileTransitions(once, once)).toBe(once);
  });

  it('no reducer: a edição e a reconciliação são um passo só; desfazer restaura', () => {
    const { project, ids, video } = base();
    const p = dissolve(project, ids);
    let state: EditorState = editorReducer(null, { type: 'load', project: p, fileName: null });
    const moved = must(moveClip(p, B, 9 * S, video));
    state = editorReducer(state, { type: 'apply', project: moved });
    expect(state!.history.present.transitions).toEqual([]);
    state = editorReducer(state, { type: 'undo' });
    expect(state!.history.present.transitions).toHaveLength(1);
  });
});

describe('resolução por instante e congelamento', () => {
  it('progresso, alças de A e congelamento de B', () => {
    const { project, ids, video } = base();
    const p = dissolve(project, ids);
    const start = f(113);
    const at0 = activeTransitionOnTrack(p, video, start)!;
    expect(at0.progress).toBe(0);
    expect(at0.from!.sourceUs).toBe(2 * S + start);
    expect(at0.to!.frozen).toBe(true); // B leria antes do início da mídia
    expect(at0.to!.sourceUs).toBe(0);
    const late = activeTransitionOnTrack(p, video, f(126))!;
    expect(late.from!.sourceUs).toBe(2 * S + f(126)); // além da saída de A (6 s): material real
    expect(late.from!.frozen).toBe(false);
    expect(late.progress).toBeCloseTo(13 / 15, 5);
    expect(activeTransitionOnTrack(p, video, f(128))).toBeNull();
    expect(transitionFreeze(p, p.transitions[0]!.id)).toEqual({ fromUs: 0, toUs: 4 * S - f(113) });
  });

  it('A sem material depois da saída congela o último quadro disponível', () => {
    const { project, ids, video } = base((v) => [
      clip(A, v, 0, 6 * S, 10 * S),
      clip(B, v, 4 * S, 2 * S, 6 * S),
    ]);
    const p = dissolve(project, ids);
    const side = activeTransitionOnTrack(p, video, f(125))!.from!;
    expect(side.frozen).toBe(true);
    expect(side.sourceUs).toBe(10 * S - 1);
    expect(transitionFreeze(p, p.transitions[0]!.id).toUs).toBe(0);
  });
});

describe('aparência e som (fonte única)', () => {
  const kinds = TRANSITION_CATALOG.map((t) => t.kind) as TransitionKind[];

  it('começa só com A e termina só com B', () => {
    for (const kind of kinds) {
      const start = transitionVisual(kind, 0);
      const end = transitionVisual(kind, 1);
      if (kind !== 'fade-in')
        expect(start.from, kind).toMatchObject({
          opacity: 1,
          clipLeft: 0,
          clipRight: 1,
          shiftX: 0,
        });
      if (kind !== 'fade-out')
        expect(end.to, kind).toMatchObject({ opacity: 1, clipLeft: 0, clipRight: 1, shiftX: 0 });
    }
  });

  it('valores no meio', () => {
    expect(transitionVisual('dissolve', 0.5)).toMatchObject({
      from: { opacity: 0.5 },
      to: { opacity: 0.5 },
    });
    expect(transitionVisual('dip-black', 0.5)).toMatchObject({
      from: null,
      color: { hex: '#000000', opacity: 1 },
    });
    expect(transitionVisual('dip-white', 0.25)).toMatchObject({
      from: { opacity: 0.5 },
      color: { opacity: 0.5 },
    });
    expect(transitionVisual('wipe-left', 0.25)).toMatchObject({
      from: { clipRight: 0.75 },
      to: { clipLeft: 0.75 },
    });
    expect(transitionVisual('wipe-right', 0.25)).toMatchObject({
      from: { clipLeft: 0.25 },
      to: { clipRight: 0.25 },
    });
    expect(transitionVisual('slide-left', 0.25)).toMatchObject({
      from: { shiftX: -0.25 },
      to: { shiftX: 0.75 },
    });
    expect(transitionVisual('slide-right', 0.25)).toMatchObject({
      from: { shiftX: 0.25 },
      to: { shiftX: -0.75 },
    });
    expect(transitionVisual('fade-in', 0.3)).toMatchObject({ from: null, to: { opacity: 0.3 } });
    expect(transitionVisual('fade-out', 0.3).from!.opacity).toBeCloseTo(0.7, 9);
  });

  it('opacidade do dissolver é monotônica e soma 1', () => {
    let last = -1;
    for (let i = 0; i <= 20; i++) {
      const v = transitionVisual('dissolve', i / 20);
      expect(v.from!.opacity + v.to!.opacity).toBeCloseTo(1, 9);
      expect(v.to!.opacity).toBeGreaterThan(last);
      last = v.to!.opacity;
    }
  });

  it('ganho de potência constante', () => {
    for (let i = 0; i <= 10; i++) {
      const g = transitionGain(i / 10);
      expect(g.from ** 2 + g.to ** 2).toBeCloseTo(1, 9);
    }
    expect(transitionGain(0)).toEqual({ from: 1, to: 0 });
  });
});

describe('persistência', () => {
  it('projeto v7 migra para v8 sem transições', () => {
    const { project } = base();
    const v7 = JSON.parse(serializeProject(project)) as Record<string, unknown>;
    v7.schemaVersion = 7;
    delete v7.transitions;
    const loaded = must(parseProjectDetailed(JSON.stringify(v7)));
    expect(loaded.project.schemaVersion).toBe(8);
    expect(loaded.project.transitions).toEqual([]);
    expect(loaded.droppedTransitions).toBe(0);
  });

  it('salvar e abrir preserva transições', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    const loaded = must(parseProjectDetailed(serializeProject(p)));
    expect(loaded.project.transitions).toEqual(p.transitions);
  });

  it('transição malformada ou que não cabe é descartada e o projeto abre', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids);
    const raw = JSON.parse(serializeProject(p)) as { transitions: unknown[] };
    raw.transitions.push({
      id: 'x',
      kind: 'explodir',
      durationUs: -1,
      fromClipId: null,
      toClipId: null,
    });
    raw.transitions.push({
      id: '00000000-0000-4000-8000-0000000000ff',
      kind: 'dissolve',
      durationUs: 500_000,
      fromClipId: B,
      toClipId: A,
    });
    const loaded = must(parseProjectDetailed(JSON.stringify(raw)));
    expect(loaded.project.transitions).toEqual(p.transitions);
    expect(loaded.droppedTransitions).toBe(2);
  });

  it('mudar o FPS realinha a duração aos novos quadros', () => {
    const { project, ids } = base();
    const p = dissolve(project, ids); // 500 000 µs
    const at25 = { ...p, fps: { num: 25, den: 1 } };
    const next = reconcileTransitions(p, at25);
    expect(next.transitions[0]!.durationUs).toBe(frameToUs(13, { num: 25, den: 1 }));
  });
});

describe('alvo escolhido na interface', () => {
  it('clipe selecionado: junção do fim, senão a do início; bordas para Surgir/Sumir', async () => {
    const { targetFor, junctionsOf } = await import('../../src/domain/transitions');
    const { project, video } = base();
    expect(junctionsOf(project, video)).toEqual([{ fromClipId: A, toClipId: B, atUs: 4 * S }]);
    expect(must(targetFor(project, 'dissolve', { clipId: A }))).toMatchObject({
      fromClipId: A,
      toClipId: B,
    });
    expect(must(targetFor(project, 'wipe-left', { clipId: B }))).toMatchObject({
      fromClipId: A,
      toClipId: B,
    });
    expect(must(targetFor(project, 'fade-in', { clipId: B }))).toEqual({
      kind: 'fade-in',
      fromClipId: null,
      toClipId: B,
    });
    expect(must(targetFor(project, 'fade-out', { trackId: video, timeUs: S }))).toEqual({
      kind: 'fade-out',
      fromClipId: A,
      toClipId: null,
    });
  });

  it('solto na faixa: junção mais próxima do clipe sob o ponteiro; sem vizinho explica', async () => {
    const { targetFor } = await import('../../src/domain/transitions');
    const { project, video } = base((v) => [
      clip(A, v, 0, 0, 2 * S),
      clip(B, v, 2 * S, 0, 2 * S),
      clip(C, v, 4 * S, 0, 2 * S),
    ]);
    expect(must(targetFor(project, 'dissolve', { trackId: video, timeUs: 3.8 * S }))).toMatchObject(
      { fromClipId: B, toClipId: C },
    );
    expect(must(targetFor(project, 'dissolve', { trackId: video, timeUs: 2.1 * S }))).toMatchObject(
      { fromClipId: A, toClipId: B },
    );
    const alone = base((v) => [clip(A, v, 0, 0, 2 * S)]);
    const r = targetFor(alone.project, 'dissolve', { clipId: A });
    expect(!r.ok && r.error.code).toBe('TRANSITION_NO_NEIGHBOR');
    const nothing = targetFor(alone.project, 'dissolve', { trackId: alone.video, timeUs: 5 * S });
    expect(!nothing.ok && nothing.error.code).toBe('TRANSITION_NO_TARGET');
  });
});
