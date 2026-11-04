import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type ClaroApi } from '../shared/ipc';

// Expõe somente seis métodos; o renderer nunca recebe ipcRenderer.
const api: ClaroApi = {
  openMedia: () => ipcRenderer.invoke(IPC_CHANNELS.openMedia),
  probeMedia: (path) => ipcRenderer.invoke(IPC_CHANNELS.probeMedia, path),
  resolveMediaUrl: (path) => ipcRenderer.invoke(IPC_CHANNELS.resolveMediaUrl, path),
  requestThumbnails: (request) => ipcRenderer.invoke(IPC_CHANNELS.requestThumbnails, request),
  openProject: () => ipcRenderer.invoke(IPC_CHANNELS.openProject),
  saveProject: (request) => ipcRenderer.invoke(IPC_CHANNELS.saveProject, request),
};

contextBridge.exposeInMainWorld('claro', api);
