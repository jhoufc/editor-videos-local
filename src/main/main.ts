import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
  type IpcMainInvokeEvent,
} from 'electron';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runFfprobe } from '../adapters/ffmpeg/ffprobe';
import { MEDIA_EXTENSIONS, PROJECT_EXTENSION } from '../shared/ipc';
import { atomicWriteFile, isRegularFile } from './files';
import { createHandlers, registerIpcHandlers } from './ipc-handlers';
import { log } from './logger';
import { MediaAccess } from './media-access';
import { handleMediaRequest, MEDIA_SCHEME } from './media-protocol';
import { spawnFfmpegRunner, ThumbnailService } from './thumbnail-service';

app.enableSandbox();

// Esquema da prévia: seguro e com streaming (necessário a <video> com Range).
// Não ignora CSP: a página precisa liberar `media-src claro-media:`.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: false,
      bypassCSP: false,
    },
  },
]);

const mediaAccess = new MediaAccess();

/** Executável de FFmpeg (miniaturas): CLARO_FFMPEG_PATH absoluto ou "ffmpeg" no PATH. */
function ffmpegExecutable(): string {
  const configured = process.env.CLARO_FFMPEG_PATH;
  if (configured && path.isAbsolute(configured)) return configured;
  return 'ffmpeg';
}

// Cache de miniaturas por sessão (D-030): diretório temporário próprio, removido ao sair.
const thumbCacheDir = mkdtempSync(path.join(tmpdir(), 'claro-cut-thumbs-'));
const thumbnails = new ThumbnailService({
  cacheDir: thumbCacheDir,
  runner: spawnFfmpegRunner(ffmpegExecutable()),
});
app.on('will-quit', () => {
  try {
    rmSync(thumbCacheDir, { recursive: true, force: true });
  } catch {
    log('warn', 'thumb_cache_cleanup_failed');
  }
});

const devServerUrl = !app.isPackaged ? process.env.CLARO_DEV_SERVER_URL : undefined;
const rendererIndex = path.join(__dirname, '..', 'renderer', 'index.html');
const rendererFileUrl = pathToFileURL(rendererIndex).href;

/** Executável do FFprobe: variável CLARO_FFPROBE_PATH (absoluta) ou "ffprobe" no PATH. */
function ffprobeExecutable(): string {
  const configured = process.env.CLARO_FFPROBE_PATH;
  if (configured && path.isAbsolute(configured)) return configured;
  if (configured) log('warn', 'ffprobe_path_ignored_not_absolute');
  return 'ffprobe';
}

let mainWindow: BrowserWindow | null = null;

function isTrustedUrl(url: string): boolean {
  if (devServerUrl) return new URL(url).origin === new URL(devServerUrl).origin;
  return url.split(/[?#]/)[0] === rendererFileUrl;
}

function isTrustedSender(event: unknown): boolean {
  const e = event as IpcMainInvokeEvent;
  const frame = e.senderFrame;
  return (
    mainWindow !== null &&
    e.sender === mainWindow.webContents &&
    frame !== null &&
    frame === e.sender.mainFrame &&
    isTrustedUrl(frame.url)
  );
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'CLARO Cut',
    backgroundColor: '#14161a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWindow = win;

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    mainWindow = null;
  });

  // Sem novas janelas e sem navegação para fora do app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault();
  });
  // O renderer bloqueia o fechamento (beforeunload) quando há alterações não salvas.
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Sair sem salvar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Alterações não salvas',
      message: 'O projeto tem alterações não salvas. Deseja sair mesmo assim?',
    });
    if (choice === 0) event.preventDefault();
  });

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(rendererIndex);
}

function registerIpc(): void {
  const handlers = createHandlers({
    async showOpenMediaDialog() {
      if (!mainWindow) return null;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Importar mídia',
        properties: ['openFile'],
        filters: [{ name: 'Vídeo e áudio', extensions: [...MEDIA_EXTENSIONS] }],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    async showOpenProjectDialog() {
      if (!mainWindow) return null;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Abrir projeto',
        properties: ['openFile'],
        filters: [{ name: 'Projeto CLARO Cut', extensions: [PROJECT_EXTENSION] }],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    async showSaveProjectDialog(suggestedName) {
      if (!mainWindow) return null;
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Salvar projeto',
        defaultPath: suggestedName.replace(/[<>:"/\\|?*]/g, '_'),
        filters: [{ name: 'Projeto CLARO Cut', extensions: [PROJECT_EXTENSION] }],
      });
      return result.canceled ? null : (result.filePath ?? null);
    },
    isRegularFile,
    fileSize: async (filePath) => (await stat(filePath)).size,
    readTextFile: (filePath) => readFile(filePath, 'utf8'),
    atomicWriteFile,
    probe: (filePath) => runFfprobe(filePath, { executable: ffprobeExecutable() }),
    mediaAccess,
    thumbnails,
  });
  registerIpcHandlers(ipcMain, handlers, isTrustedSender);
}

app.whenReady().then(() => {
  // App offline: nenhuma permissão de navegador é concedida.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.protocol.handle(MEDIA_SCHEME, (request) =>
    handleMediaRequest(request, mediaAccess, thumbnails),
  );
  registerIpc();
  createWindow();
  log('info', 'app_ready', { dev: Boolean(devServerUrl) });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
