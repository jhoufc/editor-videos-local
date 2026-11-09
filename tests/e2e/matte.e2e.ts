/**
 * CARTA 006 no app Electron real (T23). Precisa de pesos e de um vídeo com pessoa, fora do
 * repositório: CLARO_TEST_MATTE_MODEL e CLARO_TEST_MATTE_VIDEO. Simulados: SÓ os diálogos
 * nativos (D-023). Inclui rejeição acima de 60 s e cancelamento.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { regionColor } from '../media-analysis';
import { clipsIn, close, dragAsset, gen, launch, newProjectWithTracks, seek } from './helpers';

const MODEL = process.env.CLARO_TEST_MATTE_MODEL;
const VIDEO = process.env.CLARO_TEST_MATTE_VIDEO;
test.skip(!MODEL || !VIDEO, 'Defina CLARO_TEST_MATTE_MODEL e CLARO_TEST_MATTE_VIDEO.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let background: string;
let longVideo: string;
let projectFile: string;
let exportFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro fundo ç&#-'));
  background = path.join(dir, 'fundo verde.mp4');
  longVideo = path.join(dir, 'longo.mp4');
  projectFile = path.join(dir, 'fundo.clarocut');
  exportFile = path.join(dir, 'fundo.mp4');
  const color = (c: string, seconds: number, out: string) =>
    gen(['-f', 'lavfi', '-i', `color=c=${c}:s=640x360:r=25:d=${seconds}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out]); // prettier-ignore
  color('0x00D020', 60, background);
  color('gray', 70, longVideo);
  ({ app, page } = await launch({
    media: [VIDEO!, background, longVideo],
    project: projectFile,
    exportFile,
  }));
  await app.evaluate(({ dialog }, model) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = (async (...args: Parameters<typeof original>) => {
      const options = args[args.length - 1] as { title?: string };
      return options.title === 'Localizar modelo de IA'
        ? { canceled: false, filePaths: [model] }
        : original(...args);
    }) as typeof dialog.showOpenDialog;
  }, MODEL!);
  await newProjectWithTracks(page);
  for (let count = 1; count <= 3; count++) {
    await page.getByRole('button', { name: 'Importar…' }).click();
    await expect(page.getByTestId('asset')).toHaveCount(count);
  }
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

test('clipe acima de 60 s é rejeitado antes de processar', async () => {
  await dragAsset(page, 'longo.mp4', 'Vídeo 2', 0);
  await clipsIn(page, 'Vídeo 2').first().click();
  await page.getByTestId('matte-open').click();
  await expect(page.getByTestId('matte-blocked')).toContainText('até 60 segundos');
  await expect(page.getByTestId('matte-start')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
});

test('instala o modelo, processa, cancela e processa de novo', async () => {
  await dragAsset(page, path.basename(VIDEO!), 'Vídeo 2', 0);
  await dragAsset(page, 'fundo verde.mp4', 'Vídeo 1', 0);
  await clipsIn(page, 'Vídeo 2').first().click();
  await page.getByTestId('matte-open').click();
  await page.getByTestId('matte-locate-model').click();
  await expect(page.getByTestId('matte-model-state')).toHaveText('Instalado');

  await page.getByTestId('matte-start').click();
  await expect(page.getByTestId('matte-progress')).toBeVisible();
  await page.getByTestId('matte-cancel').click();
  await expect(page.getByTestId('matte-start')).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByTestId('matte-toggle')).toHaveCount(0);

  await page.getByTestId('matte-start').click();
  await expect(page.getByTestId('matte-dialog')).toHaveCount(0, { timeout: 300_000 });
  await expect(page.getByTestId('matte-toggle')).toBeChecked();
});

test('monitor mostra o fundo verde na reprodução; desligar volta o cenário', async () => {
  await seek(page, 2);
  const pixel = async () => {
    const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
    const shot = await page.screenshot({
      clip: { x: canvas.x + canvas.width * 0.05, y: canvas.y + 8, width: 8, height: 8 },
    });
    return page.evaluate(async (b64) => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${b64}`)).blob(),
      );
      const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
      ctx.drawImage(image, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return { r: r!, g: g!, b: b! };
    }, shot.toString('base64'));
  };
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(800);
  const playing = await pixel();
  await page.keyboard.press('Space');
  expect(playing.g).toBeGreaterThan(150);

  await page.getByTestId('matte-toggle').click();
  await page.waitForTimeout(500);
  expect((await pixel()).g).toBeLessThan(120);
  await page.getByTestId('matte-toggle').click();
});

test('salva e exporta o MP4 com o fundo novo', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 300_000 });
  const corner = regionColor(exportFile, 2, '40:40:10:10');
  expect(corner.g).toBeGreaterThan(150);
});
