import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ExportStatus } from '../shared/export';
import {
  EXPORT_STATUS_EVENT,
  IPC_CHANNELS,
  MATTE_STATUS_EVENT,
  TRANSCRIPTION_STATUS_EVENT,
  MAX_DROPPED_FILES,
  type ClaroApi,
} from '../shared/ipc';
import type { MatteStatus } from '../shared/matte';
import type { TranscriptionStatus } from '../shared/transcription';

// Expõe somente métodos específicos; o renderer nunca recebe ipcRenderer.
const api: ClaroApi = {
  openMedia: (purpose) =>
    purpose === undefined
      ? ipcRenderer.invoke(IPC_CHANNELS.openMedia)
      : ipcRenderer.invoke(IPC_CHANNELS.openMedia, purpose),
  probeMedia: (path) => ipcRenderer.invoke(IPC_CHANNELS.probeMedia, path),
  resolveMediaUrl: (path) => ipcRenderer.invoke(IPC_CHANNELS.resolveMediaUrl, path),
  requestThumbnails: (request) => ipcRenderer.invoke(IPC_CHANNELS.requestThumbnails, request),
  openProject: () => ipcRenderer.invoke(IPC_CHANNELS.openProject),
  saveProject: (request) => ipcRenderer.invoke(IPC_CHANNELS.saveProject, request),
  exportChooseDestination: (suggestedName) =>
    ipcRenderer.invoke(IPC_CHANNELS.exportChooseDestination, suggestedName),
  exportStart: (request) => ipcRenderer.invoke(IPC_CHANNELS.exportStart, request),
  exportCancel: () => ipcRenderer.invoke(IPC_CHANNELS.exportCancel),
  exportStatus: () => ipcRenderer.invoke(IPC_CHANNELS.exportStatus),
  exportReveal: () => ipcRenderer.invoke(IPC_CHANNELS.exportReveal),
  importDroppedFiles: (files) => {
    // Só objetos File de um arraste real têm caminho no disco (webUtils devolve '' para
    // File criado por script): o renderer não consegue forjar caminhos por aqui.
    const list = Array.isArray(files) ? files.slice(0, MAX_DROPPED_FILES) : [];
    const paths = list
      .filter((f): f is File => f instanceof File)
      .map((f) => webUtils.getPathForFile(f))
      .filter((p) => typeof p === 'string' && p.length > 0);
    return ipcRenderer.invoke(IPC_CHANNELS.importDropped, paths);
  },
  recentList: () => ipcRenderer.invoke(IPC_CHANNELS.recentList),
  recentOpen: (id) => ipcRenderer.invoke(IPC_CHANNELS.recentOpen, id),
  recentRemove: (id) => ipcRenderer.invoke(IPC_CHANNELS.recentRemove, id),
  onExportStatus: (listener) => {
    // Só repassa o objeto de estado; o evento do Electron não chega ao renderer.
    const handler = (_event: unknown, status: ExportStatus) => listener(status);
    ipcRenderer.on(EXPORT_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(EXPORT_STATUS_EVENT, handler);
    };
  },
  matteEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.matteEnvironment),
  matteLocateModel: () => ipcRenderer.invoke(IPC_CHANNELS.matteLocateModel),
  matteStart: (request) => ipcRenderer.invoke(IPC_CHANNELS.matteStart, request),
  matteCancel: () => ipcRenderer.invoke(IPC_CHANNELS.matteCancel),
  matteUrl: (request) => ipcRenderer.invoke(IPC_CHANNELS.matteUrl, request),
  transcribeEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.transcribeEnvironment),
  transcribeStart: (request) => ipcRenderer.invoke(IPC_CHANNELS.transcribeStart, request),
  transcribeCancel: () => ipcRenderer.invoke(IPC_CHANNELS.transcribeCancel),
  transcriptExport: (request) => ipcRenderer.invoke(IPC_CHANNELS.transcriptExport, request),
  onTranscriptionStatus: (listener) => {
    const handler = (_event: unknown, status: TranscriptionStatus) => listener(status);
    ipcRenderer.on(TRANSCRIPTION_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(TRANSCRIPTION_STATUS_EVENT, handler);
    };
  },
  onMatteStatus: (listener) => {
    const handler = (_event: unknown, status: MatteStatus) => listener(status);
    ipcRenderer.on(MATTE_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(MATTE_STATUS_EVENT, handler);
    };
  },
};

contextBridge.exposeInMainWorld('claro', api);
