/**
 * Prévia das transições (CARTA 008, T8). O controlador roda de verdade sobre elementos
 * simulados: comprova slots, estilos derivados de `transitionVisual`, pré-carregamento,
 * congelamento e limite de camadas — NÃO os pixels do Chromium (conferência do usuário).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAudioVoices, resolveVisualTracks } from '../../src/domain/preview';
import { addAsset, createProject, type Clip, type Project } from '../../src/domain/project';
import { addTrack } from '../../src/domain/tracks';
import { DEFAULT_TRANSFORM } from '../../src/domain/transform';
import { applyTransition, type TransitionKind } from '../../src/domain/transitions';
import { PlaybackController } from '../../src/renderer/playback/playback-controller';
import { sequentialIds, videoAsset } from '../helpers';

vi.mock('../../src/renderer/playback/audio-engine', () => ({
  AudioEngine: class {
    attach() {}
    detach() {}
    setGain() {}
    resume() {
      return Promise.resolve();
    }
    read() {
      return null;
    }
    dispose() {}
  },
}));

const S = 1_000_000;
const RED = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-000000000001' });
const BLUE = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-000000000002', path: 'C:\\m\\azul.mp4' });
const A = 'cccccccc-0000-4000-8000-00000000000a';
const B = 'cccccccc-0000-4000-8000-00000000000b';

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

function clip(id: string, trackId: string, assetId: string, start: number, inUs: number): Clip {
  return {
    id,
    trackId,
    assetId,
    timelineStartUs: start,
    sourceInUs: inUs,
    sourceOutUs: inUs + 4 * S,
    speed: 1,
    transform: { ...DEFAULT_TRANSFORM },
    matte: null,
  };
}

/** A (vermelho) = [0, 4 s) lendo 2–6 s; B (azul) = [4, 8 s) lendo `bIn`–`bIn+4` s. */
function project(kind: TransitionKind = 'dissolve', bIn = 2 * S): Project {
  let p = createProject({ initialTracks: 'default', name: 'prévia', newId: sequentialIds() });
  p = unwrap(addAsset(unwrap(addAsset(p, RED)), BLUE));
  const v1 = p.tracks.find((t) => t.name === 'Vídeo 1')!.id;
  p = { ...p, clips: [clip(A, v1, RED.id, 0, 2 * S), clip(B, v1, BLUE.id, 4 * S, bIn)] };
  return unwrap(applyTransition(p, { kind, fromClipId: A, toClipId: B, durationUs: S }));
}

class FakeVideo {
  muted = false;
  paused = true;
  seeking = false;
  readyState = 4;
  playbackRate = 1;
  error: { code: number } | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  sources: string[] = [];
  seeks: number[] = [];
  /** Invólucro do lado (no Monitor, o <div class="track-side">). */
  parentElement = { style: {} as Record<string, string> };
  private time = 0;
  get currentTime() {
    return this.time;
  }
  set currentTime(value: number) {
    this.time = value;
    this.seeks.push(value);
  }
  advance(seconds: number) {
    this.time += seconds;
  }
  set src(value: string) {
    this.sources.push(value);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  load() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  requestVideoFrameCallback() {
    return 1;
  }
  cancelVideoFrameCallback() {}
}

describe('resolução por instante (domínio)', () => {
  it('fora da janela: um lado; dentro: os dois com progresso', () => {
    const p = project();
    expect(resolveVisualTracks(p, 3 * S)[0]!.parts.map((x) => x.role)).toEqual(['plain']);
    const mid = resolveVisualTracks(p, 4 * S)[0]!;
    expect(mid.parts.map((x) => [x.role, x.clip.id])).toEqual([
      ['from', A],
      ['to', B],
    ]);
    expect(mid.transition!.progress).toBeCloseTo(0.5, 5);
    expect(mid.parts[0]!.sourceUs).toBe(6 * S); // A além da saída: alça real
  });

  it('áudio: duas vozes com potência constante; lado sem material fica em silêncio', () => {
    const voices = resolveAudioVoices(project(), 4 * S).filter((v) => v.track.kind === 'video');
    expect(voices.map((v) => v.role).sort()).toEqual(['from', 'to']);
    for (const v of voices) expect(v.envelope).toBeCloseTo(Math.SQRT1_2, 3);
    const frozen = resolveAudioVoices(project('dissolve', 0), 3.7 * S).filter(
      (v) => v.track.kind === 'video',
    );
    expect(frozen.map((v) => v.role)).toEqual(['from']);
  });
});

describe('controlador da prévia em transição', () => {
  let frames: FrameRequestCallback[];
  const tick = (ms: number) => {
    const pending = frames;
    frames = [];
    for (const cb of pending) cb(ms);
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('HTMLMediaElement', {
      HAVE_METADATA: 1,
      HAVE_CURRENT_DATA: 2,
      HAVE_FUTURE_DATA: 3,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames = [];
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function mount(p: Project) {
    const controller = new PlaybackController(async (asset) => ({ url: `media://${asset.id}` }));
    controller.setProject(p);
    const tracks = new Map<
      string,
      {
        slots: [FakeVideo, FakeVideo];
        root: { style: Record<string, string> };
        dip: { style: Record<string, string> };
      }
    >();
    for (const track of p.tracks.filter((t) => t.kind === 'video')) {
      const slots: [FakeVideo, FakeVideo] = [new FakeVideo(), new FakeVideo()];
      const root = { style: {} as Record<string, string> };
      const dip = { style: {} as Record<string, string> };
      controller.attachTrackLayer(track.id, {
        root: root as unknown as HTMLElement,
        dip: dip as unknown as HTMLElement,
      });
      controller.attachSurface(track.id, slots[0] as unknown as HTMLVideoElement, 0);
      controller.attachSurface(track.id, slots[1] as unknown as HTMLVideoElement, 1);
      tracks.set(track.name, { slots, root, dip });
    }
    await flush();
    return { controller, v1: tracks.get('Vídeo 1')!, tracks };
  }

  const shownSlots = (t: { slots: [FakeVideo, FakeVideo] }) =>
    t.slots.filter((s) => s.style.visibility === 'visible');
  const slotWith = (t: { slots: [FakeVideo, FakeVideo] }, url: string) =>
    t.slots.find((s) => s.sources.at(-1) === url && s.style.visibility === 'visible')!;

  it('dissolver no meio: dois lados a 50%, soma aditiva, relógio no clipe atual', async () => {
    const { controller, v1 } = await mount(project());
    controller.seek(4 * S);
    await flush();
    expect(shownSlots(v1)).toHaveLength(2);
    const a = slotWith(v1, `media://${RED.id}`);
    const b = slotWith(v1, `media://${BLUE.id}`);
    expect(a.parentElement.style.opacity).toBe('0.5000');
    expect(b.parentElement.style.opacity).toBe('0.5000');
    expect(a.parentElement.style.mixBlendMode).toBe('plus-lighter');
    expect(b.dataset.testid).toBe('preview-video'); // no corte já vale B
    expect(v1.dip.style.visibility).toBe('hidden');
    // Parado: A mostra a alça (6 s + meio quadro), B o início do trecho.
    expect(a.seeks.at(-1)).toBeCloseTo(6 + 1 / 60, 3);
    expect(b.seeks.at(-1)).toBeCloseTo(2 + 1 / 60, 3);
  });

  it('escurecer no meio: só a cor sólida, opaca', async () => {
    const { controller, v1 } = await mount(project('dip-black'));
    controller.seek(4 * S);
    await flush();
    expect(v1.dip.style).toMatchObject({
      visibility: 'visible',
      background: '#000000',
      opacity: '1.0000',
    });
    expect(slotWith(v1, `media://${RED.id}`).parentElement.style.opacity).toBe('0');
  });

  it('cortina e deslizar usam recorte e deslocamento no canvas', async () => {
    const wipe = await mount(project('wipe-left'));
    wipe.controller.seek(3.75 * S); // 25%
    await flush();
    expect(slotWith(wipe.v1, `media://${RED.id}`).parentElement.style.clipPath).toBe(
      'inset(0 25.000% 0 0.000%)',
    );
    expect(slotWith(wipe.v1, `media://${BLUE.id}`).parentElement.style.clipPath).toBe(
      'inset(0 0.000% 0 75.000%)',
    );
    const slide = await mount(project('slide-left'));
    slide.controller.seek(3.75 * S);
    await flush();
    expect(slotWith(slide.v1, `media://${RED.id}`).parentElement.style.transform).toBe(
      'translateX(-25.000%)',
    );
    expect(slotWith(slide.v1, `media://${BLUE.id}`).parentElement.style.transform).toBe(
      'translateX(75.000%)',
    );
  });

  it('depois da janela: um slot só e invólucros neutros', async () => {
    const { controller, v1 } = await mount(project());
    controller.seek(4 * S);
    await flush();
    controller.seek(5 * S);
    await flush();
    expect(shownSlots(v1)).toHaveLength(1);
    for (const s of v1.slots)
      expect(s.parentElement.style).toMatchObject({
        opacity: '',
        clipPath: '',
        transform: '',
        mixBlendMode: '',
      });
  });

  it('sem material antes de B: o lado fica parado no 1º quadro', async () => {
    const { controller, v1 } = await mount(project('dissolve', 0));
    controller.seek(3.7 * S);
    await flush();
    const b = slotWith(v1, `media://${BLUE.id}`);
    expect(b.seeks.at(-1)).toBe(0);
    expect(b.paused).toBe(true);
  });

  it('pré-carrega o lado que entra e o assume sem novo seek (R8)', async () => {
    const { controller, v1 } = await mount(project());
    controller.seek(3 * S);
    await flush();
    controller.play();
    const a = slotWith(v1, `media://${RED.id}`);
    tick(1000); // 0,5 s antes da janela [3,5 s; 4,5 s)
    await flush(); // URL de B vem do processo principal
    tick(1010);
    const b = v1.slots.find((s) => s !== a)!;
    expect(b.sources.at(-1)).toBe(`media://${BLUE.id}`);
    expect(b.style.visibility).toBe('hidden');
    expect(b.seeks.at(-1)).toBeCloseTo(1.5, 5); // B na janela: 2 s − 0,5 s de alça
    const seeks = b.seeks.length;
    a.advance(0.6); // relógio entra na janela (3,6 s)
    tick(1600);
    tick(1610);
    expect(b.style.visibility).toBe('visible');
    expect(b.paused).toBe(false);
    expect(b.seeks).toHaveLength(seeks);
  });

  it('faixa em transição conta duas decodificações no limite', async () => {
    let p = project();
    for (let i = 0; i < 3; i++) {
      const added = unwrap(addTrack(p, 'video'));
      p = {
        ...added.project,
        clips: [
          ...added.project.clips,
          clip(`cccccccc-0000-4000-8000-00000000010${i}`, added.trackId, RED.id, 0, 0),
        ],
      };
    }
    const { controller, v1 } = await mount(p);
    controller.seek(3.75 * S); // 3 faixas simples por cima + Vídeo 1 em transição = 5
    await flush();
    expect(controller.getSnapshot().omittedLayers).toBe(1);
    expect(shownSlots(v1)).toHaveLength(0);
  });
});
