import type { ClaroApi } from '../shared/ipc';

declare global {
  interface Window {
    claro: ClaroApi;
  }
}

export {};
