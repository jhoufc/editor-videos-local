import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const DEV_PORT = 5173;

// CSP de produção: somente recursos empacotados localmente.
const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: claro-media:",
  "font-src 'self'",
  "connect-src 'self'",
  'media-src claro-media:',
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

// Em desenvolvimento o Vite precisa de script inline (React Refresh), <style> injetado e WebSocket de HMR.
const DEV_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: claro-media:",
  "font-src 'self'",
  `connect-src 'self' ws://localhost:${DEV_PORT}`,
  'media-src claro-media:',
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'claro-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const csp = ctx.server ? DEV_CSP : PROD_CSP;
        return html.replace('%CLARO_CSP%', csp);
      },
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('./src/renderer', import.meta.url)),
  base: './',
  plugins: [react(), cspPlugin()],
  server: { port: DEV_PORT, strictPort: true, host: 'localhost' },
  build: {
    outDir: fileURLToPath(new URL('./dist/renderer', import.meta.url)),
    emptyOutDir: true,
    target: 'chrome120',
  },
});
