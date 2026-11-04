import { describe, expect, it, vi } from 'vitest';
import { createProject } from '../../src/domain/project';
import { serializeProject } from '../../src/domain/serialization';
import {
  createHandlers,
  registerIpcHandlers,
  type HandlerDeps,
  type IpcMainLike,
} from '../../src/main/ipc-handlers';
import { IPC_CHANNELS } from '../../src/shared/ipc';
import { ok } from '../../src/shared/result';
import { sequentialIds, videoAsset } from '../helpers';

const MEDIA = 'C:\\videos\\a.mp4';

function fakeDeps(overrides: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    showOpenMediaDialog: vi.fn(async () => MEDIA),
    showOpenProjectDialog: vi.fn(async () => 'C:\\proj\\p.clarocut'),
    showSaveProjectDialog: vi.fn(async () => 'C:\\proj\\novo'),
    isRegularFile: vi.fn(async () => true),
    fileSize: vi.fn(async () => 100),
    readTextFile: vi.fn(async () => ''),
    atomicWriteFile: vi.fn(async () => undefined),
    probe: vi.fn(async () =>
      ok({ kind: 'video' as const, durationUs: 1_000_000, width: 640, height: 360, audio: false }),
    ),
    platform: 'win32',
    ...overrides,
  };
}

/** Simula ipcMain: guarda listeners registrados por canal. */
function fakeIpcMain() {
  const listeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const ipc: IpcMainLike = { handle: (channel, listener) => listeners.set(channel, listener) };
  return { ipc, listeners };
}

describe('registerIpcHandlers', () => {
  it('registra apenas os quatro canais conhecidos', () => {
    const { ipc, listeners } = fakeIpcMain();
    registerIpcHandlers(ipc, createHandlers(fakeDeps()), () => true);
    expect([...listeners.keys()].sort()).toEqual(Object.values(IPC_CHANNELS).sort());
    expect(listeners.has('claro:fs:readAny')).toBe(false);
  });

  it('rejeita remetente não confiável sem executar o handler', async () => {
    const deps = fakeDeps();
    const { ipc, listeners } = fakeIpcMain();
    registerIpcHandlers(ipc, createHandlers(deps), () => false);
    const result = await listeners.get(IPC_CHANNELS.openMedia)!({});
    expect(result).toMatchObject({ ok: false, error: { code: 'IPC_UNTRUSTED_SENDER' } });
    expect(deps.showOpenMediaDialog).not.toHaveBeenCalled();
  });

  it('converte exceções em erro genérico', async () => {
    const { ipc, listeners } = fakeIpcMain();
    const deps = fakeDeps({
      showOpenMediaDialog: async () => Promise.reject(new Error('C:\\segredo')),
    });
    registerIpcHandlers(ipc, createHandlers(deps), () => true);
    const result = await listeners.get(IPC_CHANNELS.openMedia)!({});
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(result)).not.toContain('segredo');
  });
});

describe('probeMedia', () => {
  it.each([
    [undefined],
    [42],
    ['relativo.mp4'],
    ['C:\\a\0b.mp4'],
    ['x'.repeat(5000)],
    [{ path: MEDIA }],
  ])('rejeita argumento inválido %#', async (arg) => {
    const deps = fakeDeps();
    const handlers = createHandlers(deps);
    const result = await handlers[IPC_CHANNELS.probeMedia](arg);
    expect(result).toMatchObject({ ok: false, error: { code: 'IPC_BAD_ARGS' } });
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it('rejeita caminho não escolhido pelo diálogo', async () => {
    const deps = fakeDeps();
    const result = await createHandlers(deps)[IPC_CHANNELS.probeMedia](
      'C:\\Windows\\System32\\x.mp4',
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'MEDIA_NOT_GRANTED' } });
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it('aceita caminho concedido (sem diferenciar maiúsculas no Windows)', async () => {
    const deps = fakeDeps();
    const handlers = createHandlers(deps);
    await handlers[IPC_CHANNELS.openMedia]();
    const result = await handlers[IPC_CHANNELS.probeMedia](MEDIA.toUpperCase());
    expect(result.ok).toBe(true);
  });

  it('informa arquivo ausente', async () => {
    const deps = fakeDeps({ isRegularFile: async () => false });
    const handlers = createHandlers(deps);
    await handlers[IPC_CHANNELS.openMedia]();
    expect(await handlers[IPC_CHANNELS.probeMedia](MEDIA)).toMatchObject({
      error: { code: 'MEDIA_MISSING' },
    });
  });

  it('openMedia rejeita extensão não suportada e argumentos extras', async () => {
    const handlers = createHandlers(
      fakeDeps({ showOpenMediaDialog: async () => 'C:\\x\\run.exe' }),
    );
    expect(await handlers[IPC_CHANNELS.openMedia]()).toMatchObject({
      error: { code: 'MEDIA_EXTENSION_UNSUPPORTED' },
    });
    expect(await handlers[IPC_CHANNELS.openMedia]('C:\\x.mp4')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
  });
});

describe('saveProject', () => {
  const project = createProject({ name: 'P', newId: sequentialIds() });

  it.each([
    [[]],
    [[null]],
    [[{ project }]],
    [[{ project, saveAs: 'sim' }]],
    [[{ project, saveAs: false, path: 'C:\\x' }]],
    [[{ project, saveAs: false }, 'extra']],
  ])('rejeita payload inválido %#', async (args) => {
    const deps = fakeDeps();
    const result = await createHandlers(deps)[IPC_CHANNELS.saveProject](...args);
    expect(result).toMatchObject({ ok: false, error: { code: 'IPC_BAD_ARGS' } });
    expect(deps.atomicWriteFile).not.toHaveBeenCalled();
  });

  it('rejeita projeto inválido', async () => {
    const deps = fakeDeps();
    const bad = { ...project, width: 1 };
    const result = await createHandlers(deps)[IPC_CHANNELS.saveProject]({
      project: bad,
      saveAs: false,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'PROJECT_INVALID' } });
    expect(deps.atomicWriteFile).not.toHaveBeenCalled();
  });

  it('adiciona extensão e reutiliza o destino no salvamento seguinte', async () => {
    const deps = fakeDeps();
    const handlers = createHandlers(deps);
    expect(await handlers[IPC_CHANNELS.saveProject]({ project, saveAs: false })).toEqual(
      ok({ fileName: 'novo.clarocut' }),
    );
    await handlers[IPC_CHANNELS.saveProject]({ project, saveAs: false });
    expect(deps.showSaveProjectDialog).toHaveBeenCalledTimes(1);
    expect(deps.atomicWriteFile).toHaveBeenNthCalledWith(
      2,
      'C:\\proj\\novo.clarocut',
      serializeProject(project),
    );
  });

  it('nunca grava o projeto por cima de uma mídia de origem', async () => {
    const withAsset = { ...project, assets: [videoAsset({ path: 'C:\\proj\\novo.clarocut' })] };
    const deps = fakeDeps();
    const result = await createHandlers(deps)[IPC_CHANNELS.saveProject]({
      project: withAsset,
      saveAs: true,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'PROJECT_TARGET_IS_MEDIA' } });
    expect(deps.atomicWriteFile).not.toHaveBeenCalled();
  });

  it('cancelamento do diálogo retorna null sem gravar', async () => {
    const deps = fakeDeps({ showSaveProjectDialog: async () => null });
    expect(await createHandlers(deps)[IPC_CHANNELS.saveProject]({ project, saveAs: true })).toEqual(
      ok(null),
    );
    expect(deps.atomicWriteFile).not.toHaveBeenCalled();
  });
});

describe('openProject', () => {
  it('marca mídias ausentes sem removê-las (RN-002)', async () => {
    const base = createProject({ name: 'P', newId: sequentialIds() });
    const present = videoAsset({
      id: 'aaaaaaaa-0000-4000-8000-00000000000a',
      path: 'C:\\m\\ok.mp4',
    });
    const gone = videoAsset({
      id: 'aaaaaaaa-0000-4000-8000-00000000000b',
      path: 'C:\\m\\sumiu.mp4',
    });
    const saved = { ...base, assets: [present, gone] };
    const deps = fakeDeps({
      readTextFile: async () => serializeProject(saved),
      isRegularFile: async (p) => p === present.path,
    });
    const handlers = createHandlers(deps);
    const result = await handlers[IPC_CHANNELS.openProject]();
    expect(result).toMatchObject({
      ok: true,
      value: { fileName: 'p.clarocut', missingAssetIds: [gone.id] },
    });
    if (!result.ok || !result.value) return;
    const opened = (result.value as { project: typeof saved }).project;
    expect(opened.assets.map((a) => a.status)).toEqual(['ready', 'missing']);
    // Mídia presente do projeto passa a poder ser inspecionada.
    expect((await handlers[IPC_CHANNELS.probeMedia](present.path)).ok).toBe(true);
    expect(await handlers[IPC_CHANNELS.probeMedia](gone.path)).toMatchObject({
      error: { code: 'MEDIA_NOT_GRANTED' },
    });
  });

  it('rejeita conteúdo inválido, extensão errada e arquivo grande', async () => {
    expect(
      await createHandlers(fakeDeps({ readTextFile: async () => '{oops' }))[
        IPC_CHANNELS.openProject
      ](),
    ).toMatchObject({
      error: { code: 'PROJECT_JSON_INVALID' },
    });
    expect(
      await createHandlers(fakeDeps({ showOpenProjectDialog: async () => 'C:\\a.txt' }))[
        IPC_CHANNELS.openProject
      ](),
    ).toMatchObject({ error: { code: 'PROJECT_EXTENSION' } });
    expect(
      await createHandlers(fakeDeps({ fileSize: async () => 1e9 }))[IPC_CHANNELS.openProject](),
    ).toMatchObject({
      error: { code: 'PROJECT_TOO_LARGE' },
    });
  });
});

describe('resolveMediaUrl (CA-002-10)', () => {
  it('retorna URL opaca apenas para mídia concedida e existente', async () => {
    const deps = fakeDeps();
    const handlers = createHandlers(deps);
    expect(await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA)).toMatchObject({
      error: { code: 'MEDIA_NOT_GRANTED' },
    });
    await handlers[IPC_CHANNELS.openMedia]();
    const result = await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA);
    expect(result.ok).toBe(true);
    const url = (result as { value: { url: string } }).value.url;
    expect(url).toMatch(/^claro-media:\/\/media\/[0-9a-f]{32}$/);
    expect(url).not.toContain('videos');
  });

  it.each([[undefined], [1], ['relativo.mp4'], ['C:\\a\0.mp4']])(
    'rejeita argumento inválido %#',
    async (arg) => {
      expect(await createHandlers(fakeDeps())[IPC_CHANNELS.resolveMediaUrl](arg)).toMatchObject({
        error: { code: 'IPC_BAD_ARGS' },
      });
    },
  );

  it('mídia removida após concessão gera MEDIA_MISSING', async () => {
    let exists = true;
    const handlers = createHandlers(fakeDeps({ isRegularFile: async () => exists }));
    await handlers[IPC_CHANNELS.openMedia]();
    exists = false;
    expect(await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA)).toMatchObject({
      error: { code: 'MEDIA_MISSING' },
    });
  });
});

describe('compatibilidade com projetos da CARTA 001 (CA-002-09)', () => {
  it('abre o fixture sem perda e sinaliza a mídia ausente', async () => {
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(
      new URL('../fixtures/projeto-carta-001.clarocut', import.meta.url),
      'utf8',
    );
    const handlers = createHandlers(
      fakeDeps({ readTextFile: async () => text, isRegularFile: async () => false }),
    );
    const result = await handlers[IPC_CHANNELS.openProject]();
    expect(result.ok).toBe(true);
    const value = (
      result as { value: { project: Record<string, unknown>; missingAssetIds: string[] } }
    ).value;
    const original = JSON.parse(text);
    expect(value.missingAssetIds).toEqual([original.assets[0].id]);
    expect({ ...value.project, assets: original.assets }).toEqual(original);
  });
});
