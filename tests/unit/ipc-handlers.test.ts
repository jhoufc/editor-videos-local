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
  const project = createProject({ initialTracks: 'default', name: 'P', newId: sequentialIds() });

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
    const base = createProject({ initialTracks: 'default', name: 'P', newId: sequentialIds() });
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
    // Migrações 1 → 3: só schemaVersion, Track.volume e Clip.transform padrão são acrescentados.
    const migrated = {
      ...original,
      schemaVersion: 8,
      transcripts: [],
      captions: [],
      transitions: [],
      captionStyle: expect.objectContaining({ fontId: 'arial' }),
      tracks: original.tracks.map((t: object) => ({
        ...t,
        volume: 1,
        hidden: false,
        locked: false,
      })),
      clips: original.clips.map((c: object) => ({
        ...c,
        transform: { scale: 1, x: 0, y: 0 },
        matte: null,
      })),
    };
    expect({ ...value.project, assets: original.assets }).toEqual(migrated);
  });
});

describe('openMedia com propósito e diagnóstico de acesso (CARTA 004)', () => {
  it('aceita só "import" ou "relink" e repassa ao diálogo', async () => {
    const deps = fakeDeps();
    const handlers = createHandlers(deps);
    expect((await handlers[IPC_CHANNELS.openMedia]('relink')).ok).toBe(true);
    expect(deps.showOpenMediaDialog).toHaveBeenLastCalledWith('relink');
    expect(await handlers[IPC_CHANNELS.openMedia]('C:\\x.mp4')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
    expect(await handlers[IPC_CHANNELS.openMedia]('import', 'extra')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
  });

  it('resolveMediaUrl distingue ausente de sem permissão', async () => {
    let state: 'ok' | 'missing' | 'permission' = 'permission';
    const handlers = createHandlers(fakeDeps({ checkFileAccess: async () => state }));
    await handlers[IPC_CHANNELS.openMedia]();
    expect(await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA)).toMatchObject({
      error: { code: 'MEDIA_PERMISSION' },
    });
    state = 'missing';
    expect(await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA)).toMatchObject({
      error: { code: 'MEDIA_MISSING' },
    });
    state = 'ok';
    expect((await handlers[IPC_CHANNELS.resolveMediaUrl](MEDIA)).ok).toBe(true);
  });
});

describe('canais de exportação (CA-005-22)', () => {
  const statusIdle = {
    jobId: 0,
    state: 'idle',
    percent: null,
    renderedUs: 0,
    totalUs: 0,
    message: null,
    outputName: null,
  } as const;
  const exporter = () => ({
    start: vi.fn(async (r: { destination: string }) => ok({ outputPath: r.destination })),
    cancel: vi.fn(() => true),
    getStatus: vi.fn(() => statusIdle),
  });

  it('destino só vem do diálogo nativo no main; renderer não envia caminho', async () => {
    const ex = exporter();
    const handlers = createHandlers(
      fakeDeps({
        exporter: ex,
        showExportDialog: vi.fn(async () => 'C:\\saida\\filme'),
        fileExists: async () => false,
      }),
    );
    const project = createProject({ initialTracks: 'default', name: 'P', newId: sequentialIds() });
    expect(
      await handlers[IPC_CHANNELS.exportStart]({ project, replaceExisting: false }),
    ).toMatchObject({
      error: { code: 'EXPORT_NO_DESTINATION' },
    });
    expect(await handlers[IPC_CHANNELS.exportChooseDestination]('Meu: filme?')).toEqual(
      ok({ fileName: 'filme.mp4', exists: false }),
    );
    for (const bad of [
      [],
      [{ project }],
      [{ project, replaceExisting: 'sim' }],
      [{ project, replaceExisting: false, destination: 'C:\\Windows\\x.mp4' }],
      [{ project, replaceExisting: false, args: ['-y'] }],
    ]) {
      expect(await handlers[IPC_CHANNELS.exportStart](...bad)).toMatchObject({
        error: { code: 'IPC_BAD_ARGS' },
      });
    }
    expect(ex.start).not.toHaveBeenCalled();
    expect(await handlers[IPC_CHANNELS.exportStart]({ project, replaceExisting: false })).toEqual(
      ok({ outputName: 'filme.mp4' }),
    );
    expect(ex.start).toHaveBeenCalledWith(
      expect.objectContaining({ destination: 'C:\\saida\\filme.mp4' }),
    );
  });

  it('arquivo do projeto aberto é protegido; reveal só do último exportado', async () => {
    const ex = exporter();
    const reveal = vi.fn();
    const deps = fakeDeps({
      exporter: ex,
      showExportDialog: async () => 'C:\\saida\\x.mp4',
      revealFile: reveal,
      showSaveProjectDialog: async () => 'C:\\proj\\meu',
    });
    const handlers = createHandlers(deps);
    const project = createProject({ initialTracks: 'default', name: 'P', newId: sequentialIds() });
    await handlers[IPC_CHANNELS.saveProject]({ project, saveAs: false });
    expect(await handlers[IPC_CHANNELS.exportReveal]()).toEqual(ok(false));
    await handlers[IPC_CHANNELS.exportChooseDestination]('x');
    await handlers[IPC_CHANNELS.exportStart]({ project, replaceExisting: true });
    expect(ex.start).toHaveBeenCalledWith(
      expect.objectContaining({
        protectedPaths: ['C:\\proj\\meu.clarocut'],
        replaceExisting: true,
      }),
    );
    expect(await handlers[IPC_CHANNELS.exportReveal]()).toEqual(ok(true));
    expect(reveal).toHaveBeenCalledWith('C:\\saida\\x.mp4');
    expect(await handlers[IPC_CHANNELS.exportCancel]('x')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
    expect(await handlers[IPC_CHANNELS.exportCancel]()).toEqual(ok(true));
    expect(await handlers[IPC_CHANNELS.exportChooseDestination]('x'.repeat(300))).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
  });
});

describe('arraste externo e recentes (CA-0051-11/12/18)', () => {
  it('importDropped revalida caminhos: extensão, pasta, limite; concede e sonda válidos', async () => {
    const deps = fakeDeps({ isRegularFile: async (p) => !p.endsWith('pasta.mp4') });
    const handlers = createHandlers(deps);
    for (const bad of [
      [],
      [[]],
      ['C:\\x.mp4'],
      [['relativo.mp4']],
      [Array(21).fill('C:\\a.mp4')],
    ]) {
      expect(await handlers[IPC_CHANNELS.importDropped](...bad)).toMatchObject({
        error: { code: 'IPC_BAD_ARGS' },
      });
    }
    const r = await handlers[IPC_CHANNELS.importDropped]([
      'C:\\v\\ok.mp4',
      'C:\\v\\nota.txt',
      'C:\\v\\pasta.mp4',
    ]);
    expect(r).toMatchObject({
      ok: true,
      value: [
        { fileName: 'ok.mp4', path: 'C:\\v\\ok.mp4' },
        { fileName: 'nota.txt', error: 'formato não suportado' },
        { fileName: 'pasta.mp4', error: expect.stringContaining('pastas') },
      ],
    });
    expect(deps.probe).toHaveBeenCalledTimes(1);
    // Só o arquivo válido passa a ter acesso para prévia.
    expect((await handlers[IPC_CHANNELS.resolveMediaUrl]('C:\\v\\ok.mp4')).ok).toBe(true);
    expect(await handlers[IPC_CHANNELS.resolveMediaUrl]('C:\\v\\nota.txt')).toMatchObject({
      error: { code: 'MEDIA_NOT_GRANTED' },
    });
  });

  it('recentes: abre por ID opaco, trata arquivo sumido e não aceita caminhos', async () => {
    const saved = serializeProject(
      createProject({ initialTracks: 'default', name: 'R', newId: sequentialIds() }),
    );
    let exists = true;
    const recents = {
      list: vi.fn(async () => []),
      touch: vi.fn(async () => undefined),
      pathFor: vi.fn(async (id: string) =>
        id === 'a'.repeat(24) ? 'C:\\proj\\r.clarocut' : undefined,
      ),
      remove: vi.fn(async () => true),
    };
    const handlers = createHandlers(
      fakeDeps({ recents, readTextFile: async () => saved, isRegularFile: async () => exists }),
    );
    expect(await handlers[IPC_CHANNELS.recentOpen]('C:\\proj\\r.clarocut')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
    expect(await handlers[IPC_CHANNELS.recentOpen]('b'.repeat(24))).toMatchObject({
      error: { code: 'RECENT_NOT_FOUND' },
    });
    expect((await handlers[IPC_CHANNELS.recentOpen]('a'.repeat(24))).ok).toBe(true);
    expect(recents.touch).toHaveBeenCalledWith('C:\\proj\\r.clarocut', 'R');
    exists = false;
    expect(await handlers[IPC_CHANNELS.recentOpen]('a'.repeat(24))).toMatchObject({
      error: { code: 'RECENT_MISSING' },
    });
    expect(await handlers[IPC_CHANNELS.recentRemove]('x')).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
    expect(await handlers[IPC_CHANNELS.recentRemove]('a'.repeat(24))).toEqual(ok(true));
  });
});

describe('exportação da transcrição (T12)', () => {
  const AID = 'aaaaaaaa-0000-4000-8000-000000000001';
  const TID = 'tttttttt-0000-4000-8000-000000000001';
  function project() {
    const base = createProject({ initialTracks: 'default', name: 'P', newId: sequentialIds() });
    return {
      ...base,
      assets: [
        {
          id: AID,
          path: MEDIA,
          kind: 'video' as const,
          durationUs: 10_000_000,
          width: 640,
          height: 360,
          audio: true,
          status: 'ready' as const,
        },
      ],
      transcripts: [
        {
          id: TID,
          assetId: AID,
          clipId: 'cccccccc-0000-4000-8000-000000000001',
          language: 'pt',
          modelId: 'whisper-small-ggml',
          rangeStartUs: 0,
          rangeEndUs: 10_000_000,
          segments: [{ id: 's1', startUs: 0, endUs: 1_000_000, text: 'Ação "ok"', edited: true }],
          createdAt: '2026-11-08T00:00:00.000Z',
          updatedAt: '2026-11-08T00:00:00.000Z',
        },
      ],
    };
  }
  const call = (deps: Partial<HandlerDeps>, arg: unknown) =>
    createHandlers(fakeDeps(deps))[IPC_CHANNELS.transcriptExport](arg);

  it('grava JSON legível, com extensão, de forma atômica', async () => {
    const atomicWriteFile = vi.fn(async () => undefined);
    const result = await call(
      { atomicWriteFile, showExportJsonDialog: async () => 'C:\\saida\\fala' },
      { project: project(), transcriptId: TID },
    );
    expect(result).toEqual({ ok: true, value: { fileName: 'fala.json' } });
    const [target, content] = atomicWriteFile.mock.calls[0] as unknown as [string, string];
    expect(target).toBe('C:\\saida\\fala.json');
    const doc = JSON.parse(content);
    expect(doc.segments[0].text).toBe('Ação "ok"');
    expect(content).not.toContain(MEDIA.replace(/\\/g, '\\\\'));
  });

  it('cancelar não grava; falha de escrita vira erro claro', async () => {
    const atomicWriteFile = vi.fn(async () => {
      throw Object.assign(new Error('x'), { code: 'EACCES' });
    });
    expect(
      await call(
        { atomicWriteFile, showExportJsonDialog: async () => null },
        {
          project: project(),
          transcriptId: TID,
        },
      ),
    ).toEqual({ ok: true, value: null });
    expect(atomicWriteFile).not.toHaveBeenCalled();
    expect(
      await call(
        { atomicWriteFile, showExportJsonDialog: async () => 'C:\\s\\a.json' },
        {
          project: project(),
          transcriptId: TID,
        },
      ),
    ).toMatchObject({ error: { code: 'TRANSCRIPT_WRITE_FAILED' } });
  });

  it('rejeita pedido fora do formato, sem abrir diálogo', async () => {
    const showExportJsonDialog = vi.fn(async () => 'C:\\s\\a.json');
    expect(await call({ showExportJsonDialog }, { project: project() })).toMatchObject({
      error: { code: 'IPC_BAD_ARGS' },
    });
    expect(showExportJsonDialog).not.toHaveBeenCalled();
  });
});
