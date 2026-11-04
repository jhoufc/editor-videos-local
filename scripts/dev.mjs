// Desenvolvimento: sobe o servidor Vite, empacota main/preload e abre o Electron.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('Servidor Vite sem URL local.');

await import('./build-electron.mjs');

const electronPath = require('electron');
// Argumentos extras (ex.: npm run dev -- --remote-debugging-port=9222) vão para o Electron.
const child = spawn(electronPath, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: false,
  env: { ...process.env, CLARO_DEV_SERVER_URL: url },
});

child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
