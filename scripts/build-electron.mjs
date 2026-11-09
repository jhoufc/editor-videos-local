// Empacota main e preload em CommonJS. O preload precisa ser um único arquivo
// que só requer "electron" para funcionar com sandbox: true.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'onnxruntime-node'],
  sourcemap: true,
  logLevel: 'info',
};

await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs' }),
  // Worker de IA: processo próprio, fora do main (CARTA 006).
  build({
    ...common,
    entryPoints: ['src/main/matting/matte-worker.ts'],
    outfile: 'dist/main/matte-worker.cjs',
  }),
  build({
    ...common,
    entryPoints: ['src/preload/preload.ts'],
    outfile: 'dist/preload/preload.cjs',
  }),
]);
