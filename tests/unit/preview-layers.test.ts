/**
 * Contrato de camadas, superfícies do monitor e encaixe (CARTA 005.4, T14). O controlador
 * roda de verdade sobre elementos de vídeo simulados: comprova ciclo de vida, empilhamento
 * e sincronização, mas NÃO os pixels do Chromium, que dependem do app real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  centerClip,
  moveClip,
  setClipSpeed,
  setClipTransform,
  setTrackHidden,
  splitClip,
  trimClipStart,
} from '../../src/domain/edit';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import { resolveAudioSources, resolveLayers, resolvePreview } from '../../src/domain/preview';
import {
  addAsset,
  createProject,
  insertClip,
  type MediaAsset,
  type Project,
} from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import { addTrack } from '../../src/domain/tracks';
import {
  CENTER_SNAP_SCREEN_PX,
  DEFAULT_TRANSFORM,
  previewCss,
  screenDeltaToCanvas,
  snapToCenter,
  transformedBox,
  visibleBox,
} from '../../src/domain/transform';
import {
  MAX_PREVIEW_LAYERS,
  PlaybackController,
} from '../../src/renderer/playback/playback-controller';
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
const cid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RED = videoAsset({ id: 'aaaaaaaa-0000-4000-8000-000000000001', audio: true });
const BLUE = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  path: 'C:\\midia\\azul.mp4',
  audio: true,
});

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const trackId = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!.id;

function base(assets: MediaAsset[] = [RED, BLUE]): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  for (const asset of assets) p = unwrap(addAsset(p, asset));
  return p;
}
const put = (p: Project, name: string, startS: number, id: number, assetId = RED.id) =>
  unwrap(
    insertClip(p, {
      trackId: trackId(p, name),
      assetId,
      timelineStartUs: startS * S,
      clipId: cid(id),
    }),
  );
const layered = () => put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 2', 0, 2, BLUE.id);

describe('contrato de camadas (T2, T3)', () => {
  it('devolve todas as camadas ativas, de baixo para cima, sem depender do nome', () => {
    const p = layered();
    expect(resolveLayers(p, S).map((l) => l.clip.id)).toEqual([cid(1), cid(2)]);
    const renamed = {
      ...p,
      tracks: p.tracks.map((t) => (t.name === 'Vídeo 2' ? { ...t, name: 'Fundo' } : t)),
    };
    expect(resolveLayers(renamed, S).map((l) => l.clip.id)).toEqual([cid(1), cid(2)]);
  });

  it('a camada superior é a mesma de resolvePreview', () => {
    const p = layered();
    const top = resolveLayers(p, S).at(-1)!;
    expect(resolvePreview(p, S)).toMatchObject({ kind: 'clip', clip: { id: top.clip.id } });
  });

  it('lacuna na superior mantém a inferior; sem clipes, nenhuma camada', () => {
    const p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 2', 20, 2, BLUE.id);
    expect(resolveLayers(p, S).map((l) => l.clip.id)).toEqual([cid(1)]);
    expect(resolveLayers(p, 15 * S)).toEqual([]);
    expect(resolveLayers(p, 500 * S)).toEqual([]);
  });

  it('faixa oculta não contribui com imagem, mas segue no áudio (R5)', () => {
    const p = unwrap(setTrackHidden(layered(), trackId(layered(), 'Vídeo 2'), true));
    expect(resolveLayers(p, S).map((l) => l.clip.id)).toEqual([cid(1)]);
    expect(resolveAudioSources(p, S).map((s) => s.clip.id)).toContain(cid(2));
  });

  it('cada camada tem origem, velocidade e transformação próprias', () => {
    let p = layered();
    p = unwrap(setClipSpeed(p, cid(2), 2));
    p = unwrap(setClipTransform(p, cid(2), { scale: 0.4, x: 100, y: -50 }));
    const [bottom, top] = resolveLayers(p, S);
    expect(bottom).toMatchObject({ sourceUs: S, clip: { transform: DEFAULT_TRANSFORM } });
    expect(top).toMatchObject({ sourceUs: 2 * S, clip: { transform: { scale: 0.4, x: 100 } } });
    expect(top!.box.width).toBeCloseTo(768);
    expect(top!.box.height).toBeCloseTo(432);
    expect(top!.box.x).toBeCloseTo(676);
    expect(top!.box.y).toBeCloseTo(274);
  });

  it('região não ocupada: a 40% a superior deixa 84% do canvas para a de baixo', () => {
    const canvas = { width: 1920, height: 1080 };
    const box = visibleBox(transformedBox(16 / 9, { scale: 0.4, x: 0, y: 0 }, canvas), canvas)!;
    expect((box.width * box.height) / (1920 * 1080)).toBeCloseTo(0.16);
  });

  it('o plano de exportação usa as mesmas camadas e nunca o preto por clipe', () => {
    const p = unwrap(setClipTransform(layered(), cid(2), { scale: 0.4 }));
    const plan = unwrap(buildRenderPlan(p));
    expect(plan.video).toHaveLength(1);
    expect(plan.video[0]).toMatchObject({
      kind: 'layers',
      layers: [{ clipId: cid(1) }, { clipId: cid(2), transform: { scale: 0.4 } }],
    });
  });

  it('dividir, aparar e mover preservam a composição', () => {
    let p = unwrap(setClipTransform(layered(), cid(2), { scale: 0.5, x: 10, y: 20 }));
    p = unwrap(splitClip(p, cid(2), 2 * S, () => cid(3)));
    p = unwrap(trimClipStart(p, cid(3), 3 * S));
    p = unwrap(moveClip(p, cid(3), 4 * S));
    for (const c of p.clips.filter((x) => x.id !== cid(1))) {
      expect(c.transform).toEqual({ scale: 0.5, x: 10, y: 20 });
    }
    expect(resolveLayers(p, 5 * S).map((l) => l.clip.id)).toEqual([cid(1), cid(3)]);
  });

  it('projeto antigo abre igual: composição não exige dados novos', () => {
    const raw = JSON.parse(serializeProject(layered()));
    raw.schemaVersion = 3;
    for (const t of raw.tracks) {
      delete t.hidden;
      delete t.locked;
    }
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p.clips.map((c) => c.transform)).toEqual([DEFAULT_TRANSFORM, DEFAULT_TRANSFORM]);
    expect(resolveLayers(p, S)).toHaveLength(2);
    expect(p.schemaVersion).toBe(8);
  });
});

describe('encaixe nos centros (T9, T10, T12)', () => {
  it('próximo ao centro horizontal: encaixa e marca a linha vertical', () => {
    expect(snapToCenter(5, 300, 8, 8)).toEqual({ x: 0, y: 300, centeredX: true, centeredY: false });
  });

  it('próximo ao centro vertical: encaixa e marca a linha horizontal', () => {
    expect(snapToCenter(300, -8, 8, 8)).toEqual({
      x: 300,
      y: 0,
      centeredX: false,
      centeredY: true,
    });
  });

  it('os dois eixos são independentes e podem coincidir', () => {
    expect(snapToCenter(-2, 3, 8, 8)).toEqual({ x: 0, y: 0, centeredX: true, centeredY: true });
  });

  it('fora da tolerância mantém a posição exata do ponteiro', () => {
    expect(snapToCenter(8.5, -9, 8, 8)).toEqual({
      x: 8.5,
      y: -9,
      centeredX: false,
      centeredY: false,
    });
  });

  it('sem estado: afastar solta o encaixe, sem salto acumulado', () => {
    const path = [20, 6, 0, -6, -20].map((x) => snapToCenter(x, 100, 8, 8).x);
    expect(path).toEqual([20, 0, 0, 0, -20]);
  });

  it('tolerância 0 (Alt) só reconhece o centro exato', () => {
    expect(snapToCenter(1, 0, 0, 0)).toEqual({ x: 1, y: 0, centeredX: false, centeredY: true });
  });

  it('tolerância em tela vira pixels lógicos pelo tamanho do canvas', () => {
    expect(screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, 960, 1920)).toBe(16);
    expect(screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, 480, 1920)).toBe(32);
    expect(screenDeltaToCanvas(CENTER_SNAP_SCREEN_PX, 270, 1080)).toBe(32);
  });

  it('o encaixe produz o mesmo estado lógico de Centralizar', () => {
    const p = unwrap(setClipTransform(layered(), cid(2), { scale: 0.4, x: 6, y: -4 }));
    const snap = snapToCenter(6, -4, 8, 8);
    const snapped = unwrap(setClipTransform(p, cid(2), { x: snap.x, y: snap.y }));
    expect(snapped.clips).toEqual(unwrap(centerClip(p, cid(2))).clips);
  });

  it('confirmar é uma entrada do histórico; desfazer e refazer restauram a posição', () => {
    const p = unwrap(setClipTransform(layered(), cid(2), { scale: 0.4, x: 300, y: 200 }));
    const h = commit(createHistory(p), unwrap(centerClip(p, cid(2))));
    const at = (x: Project) => x.clips.find((c) => c.id === cid(2))!.transform;
    expect(at(h.present)).toEqual({ scale: 0.4, x: 0, y: 0 });
    expect(at(undo(h).present)).toEqual({ scale: 0.4, x: 300, y: 200 });
    expect(at(redo(undo(h)).present)).toEqual({ scale: 0.4, x: 0, y: 0 });
  });
});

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
  private time = 0;
  private listeners = new Map<string, () => void>();

  get currentTime() {
    return this.time;
  }
  set currentTime(value: number) {
    this.time = value;
    this.seeks.push(value);
  }
  /** Avança o tempo como a reprodução faria, sem contar como seek. */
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
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  emit(type: string) {
    this.listeners.get(type)?.();
  }
  requestVideoFrameCallback() {
    return 1;
  }
  cancelVideoFrameCallback() {}
}

describe('superfícies do monitor (T4, T5, R5)', () => {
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
    const videos = new Map<string, FakeVideo>();
    controller.setProject(p);
    for (const track of p.tracks.filter((t) => t.kind === 'video')) {
      const el = new FakeVideo();
      videos.set(track.name, el);
      controller.attachSurface(track.id, el as unknown as HTMLVideoElement);
    }
    await flush();
    return { controller, videos, v1: videos.get('Vídeo 1')!, v2: videos.get('Vídeo 2')! };
  }

  it('duas camadas aparecem juntas, empilhadas e com transformações independentes', async () => {
    const p = unwrap(setClipTransform(layered(), cid(2), { scale: 0.4, x: 192, y: 0 }));
    const { controller, v1, v2 } = await mount(p);
    controller.seek(S);
    await flush();
    expect(v1.style.visibility).toBe('visible');
    expect(v2.style.visibility).toBe('visible');
    expect(Number(v2.style.zIndex)).toBeGreaterThan(Number(v1.style.zIndex));
    expect(v1.style.transform).toBe('');
    expect(v2.style.transform).toBe(previewCss({ scale: 0.4, x: 192, y: 0 }, p));
    expect(controller.getSnapshot().status).toBe('clip');
  });

  it('todas as superfícies ficam mudas: o som continua só nas vozes do mixer', async () => {
    const { v1, v2 } = await mount(layered());
    expect(v1.muted && v2.muted).toBe(true);
  });

  it('faixa superior oculta some do monitor e a inferior assume o relógio', async () => {
    const p = layered();
    const { controller, v1, v2 } = await mount(p);
    controller.setProject(unwrap(setTrackHidden(p, trackId(p, 'Vídeo 2'), true)));
    await flush();
    expect(v2.style.visibility).toBe('hidden');
    expect(v1.style.visibility).toBe('visible');
    expect(v1.dataset.testid).toBe('preview-video');
  });

  it('lacuna na superior: só a inferior; nenhuma camada: nada visível', async () => {
    const { controller, v1, v2 } = await mount(put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 2', 20, 2));
    controller.seek(S);
    expect([v1.style.visibility, v2.style.visibility]).toEqual(['visible', 'hidden']);
    controller.seek(15 * S);
    expect([v1.style.visibility, v2.style.visibility]).toEqual(['hidden', 'hidden']);
    expect(controller.getSnapshot().status).toBe('gap');
  });

  it('seek e edições não recarregam a mídia', async () => {
    const p = layered();
    const { controller, v1, v2 } = await mount(p);
    controller.seek(S);
    controller.seek(2 * S);
    controller.setProject(unwrap(setClipTransform(p, cid(2), { scale: 0.5 })));
    await flush();
    expect(v1.sources).toHaveLength(1);
    expect(v2.sources).toHaveLength(1);
  });

  it('reproduzir inicia todas; pausar para todas e posiciona no quadro', async () => {
    const { controller, v1, v2 } = await mount(layered());
    controller.play();
    expect([v1.paused, v2.paused]).toEqual([false, false]);
    controller.pause();
    expect([v1.paused, v2.paused]).toEqual([true, true]);
  });

  it('a camada superior dá o relógio; a inferior corrige desvio sem novo relógio', async () => {
    const { controller, v1, v2 } = await mount(layered());
    controller.play();
    tick(1000);
    v2.advance(2); // superior = relógio
    v1.advance(1.95); // 50 ms atrás: ajuste fino
    const seeksBefore = v1.seeks.length;
    tick(2000);
    expect(controller.getSnapshot().timeUs).toBe(2 * S);
    expect(v1.seeks).toHaveLength(seeksBefore);
    expect(v1.playbackRate).toBeGreaterThan(1);

    v2.advance(1); // agora a inferior está 1,05 s atrás: seek de correção
    tick(4000);
    expect(v1.seeks.at(-1)).toBe(3);
  });

  it('velocidades diferentes por camada', async () => {
    const p = unwrap(setClipSpeed(layered(), cid(2), 2));
    const { controller, v1, v2 } = await mount(p);
    controller.seek(S);
    expect([v1.playbackRate, v2.playbackRate]).toEqual([1, 2]);
  });

  it('camada inferior que começa durante a reprodução entra sem reiniciar a superior', async () => {
    const short = put(put(base(), 'Vídeo 1', 2, 1), 'Vídeo 2', 0, 2, BLUE.id);
    const { controller, v1, v2 } = await mount(short);
    controller.play();
    tick(1000);
    expect(v1.style.visibility).toBe('hidden');
    const seeksBefore = v2.seeks.length;
    v2.advance(2.5);
    tick(1500); // relógio em 2,5 s
    tick(1600); // camada nova detectada na volta seguinte
    await flush(); // primeira vez da mídia: a URL vem do processo principal
    expect(v1.style.visibility).toBe('visible');
    expect(v1.paused).toBe(false);
    expect(v2.seeks).toHaveLength(seeksBefore);
  });

  it('rascunho de arraste muda só o estilo da camada, sem seek', async () => {
    const { controller, v1, v2 } = await mount(layered());
    controller.seek(S);
    const seeks = [v1.seeks.length, v2.seeks.length];
    controller.previewTransform(cid(1), { scale: 0.5, x: 0, y: 0 });
    expect(v1.style.transform).toContain('scale(0.5)');
    expect(v2.style.transform).toBe('');
    expect([v1.seeks.length, v2.seeks.length]).toEqual(seeks);
    controller.previewTransform(cid(1), null);
    expect(v1.style.transform).toBe('');
  });

  it(`acima de ${MAX_PREVIEW_LAYERS} camadas mantém as superiores e avisa`, async () => {
    let p = put(put(base(), 'Vídeo 1', 0, 1), 'Vídeo 2', 0, 2);
    for (let i = 0; i < MAX_PREVIEW_LAYERS - 1; i++) {
      const added = unwrap(addTrack(p, 'video'));
      p = unwrap(
        insertClip(added.project, {
          trackId: added.trackId,
          assetId: RED.id,
          timelineStartUs: 0,
          clipId: cid(10 + i),
        }),
      );
    }
    const { controller, videos } = await mount(p);
    controller.seek(S);
    await flush();
    const shown = [...videos.values()].filter((v) => v.style.visibility === 'visible');
    expect(shown).toHaveLength(MAX_PREVIEW_LAYERS);
    expect(videos.get('Vídeo 1')!.style.visibility).toBe('hidden');
    expect(controller.getSnapshot().omittedLayers).toBe(1);
    expect(unwrap(buildRenderPlan(p)).video[0]).toMatchObject({
      layers: { length: MAX_PREVIEW_LAYERS + 1 },
    });
  });

  it('erro de decodificação na camada inferior não para a reprodução', async () => {
    const { controller, v1, v2 } = await mount(layered());
    controller.play();
    v1.error = { code: 3 };
    v1.emit('error');
    await flush();
    expect(controller.getSnapshot().playing).toBe(true);
    expect(v2.paused).toBe(false);
    expect(v1.style.visibility).toBe('hidden');
    expect(controller.getSnapshot().message).toBeTruthy();
  });

  it('efeito ligado troca a fonte pelo resultado com alfa, no tempo certo', async () => {
    const matte = {
      enabled: true,
      resultId: 'b'.repeat(64),
      modelId: 'rvm_mobilenetv3_fp32',
      pipelineVersion: 1,
      rangeStartUs: 4 * S,
      rangeEndUs: 10 * S,
    };
    const base2 = layered();
    const p = {
      ...base2,
      clips: base2.clips.map((c) =>
        c.id === cid(2) ? { ...c, sourceInUs: 5 * S, sourceOutUs: 9 * S, matte } : c,
      ),
    };
    const controller = new PlaybackController(
      async (asset) => ({ url: `media://${asset.id}` }),
      async (_asset, m) => ({ url: `result://${m.resultId}` }),
    );
    controller.setProject(p);
    const v2 = new FakeVideo();
    controller.attachSurface(trackId(p, 'Vídeo 2'), v2 as unknown as HTMLVideoElement);
    await flush();
    controller.seek(S); // timeline 1 s = mídia 6 s = 2 s dentro do resultado
    await flush();
    expect(v2.sources.at(-1)).toBe(`result://${'b'.repeat(64)}`);
    expect(v2.seeks.at(-1)).toBeCloseTo(2 + 1 / 60, 1);

    const off = {
      ...p,
      clips: p.clips.map((c) =>
        c.id === cid(2) ? { ...c, matte: { ...matte, enabled: false } } : c,
      ),
    };
    controller.setProject(off);
    await flush();
    expect(v2.sources.at(-1)).toBe(`media://${BLUE.id}`);
    expect(v2.seeks.at(-1)).toBeCloseTo(6 + 1 / 60, 1);
    expect(v2.muted).toBe(true);
  });

  it('resultado inválido avisa no monitor, sem mostrar o original como se fosse o efeito', async () => {
    const matte = {
      enabled: true,
      resultId: 'b'.repeat(64),
      modelId: 'rvm_mobilenetv3_fp32',
      pipelineVersion: 1,
      rangeStartUs: 0,
      rangeEndUs: 10 * S,
    };
    const base2 = put(base(), 'Vídeo 1', 0, 1);
    const p = { ...base2, clips: base2.clips.map((c) => ({ ...c, matte })) };
    const controller = new PlaybackController(
      async (asset) => ({ url: `media://${asset.id}` }),
      async () => ({ error: 'Reprocesse o clipe.', code: 'MATTE_CACHE_MISSING' }),
    );
    controller.setProject(p);
    const v1 = new FakeVideo();
    controller.attachSurface(trackId(p, 'Vídeo 1'), v1 as unknown as HTMLVideoElement);
    await flush();
    controller.seek(S);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      message: 'Reprocesse o clipe.',
    });
    expect(v1.sources).toEqual([]);
  });

  it('remover a faixa solta o arquivo da superfície', async () => {
    const p = layered();
    const { controller, v2 } = await mount(p);
    const load = vi.spyOn(v2, 'load');
    controller.attachSurface(trackId(p, 'Vídeo 2'), null);
    expect(load).toHaveBeenCalled();
    expect(v2.paused).toBe(true);
  });
});
