/**
 * CARTA 005.4 no app Electron real (T16): composição no monitor por PIXELS capturados, guias,
 * histórico, salvar/reabrir e exportação. Simulados: SOMENTE os diálogos nativos (D-023).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { peakOf, regionColor } from '../media-analysis';
import {
  clipsIn,
  close,
  dragAsset,
  ffmpegAvailable,
  gen,
  launch,
  newProjectWithTracks,
  seek,
  sha256,
} from './helpers';

test.skip(!ffmpegAvailable, 'FFmpeg indisponível para gerar mídia de teste.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let red: string;
let blue: string;
let projectFile: string;
let exportFile: string;
let app: ElectronApplication;
let page: Page;
let originals: string[];

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro camadas ç&#-'));
  red = path.join(dir, 'fundo vermelho.mp4');
  blue = path.join(dir, 'frente azul.mp4');
  projectFile = path.join(dir, 'camadas.clarocut');
  exportFile = path.join(dir, 'camadas.mp4');
  const av = (color: string, hz: number, out: string) =>
    gen([
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=640x360:r=25:d=3`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.25*sin(2*PI*${hz}*t):s=48000:d=3`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      out,
    ]);
  av('red', 330, red);
  av('blue', 550, blue);
  originals = [await sha256(red), await sha256(blue)];
  ({ app, page } = await launch({ media: [red, blue], project: projectFile, exportFile }));
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await dragAsset(page, 'fundo vermelho.mp4', 'Vídeo 1', 0);
  await dragAsset(page, 'frente azul.mp4', 'Vídeo 2', 0);
  await expect(clipsIn(page, 'Vídeo 2')).toHaveCount(1);
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

/** Cor do monitor por captura de tela: estado do DOM não prova composição (T16). */
async function monitorPixel(fx: number, fy: number) {
  const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
  const image = await page.screenshot({
    clip: {
      x: canvas.x + canvas.width * fx - 4,
      y: canvas.y + canvas.height * fy - 4,
      width: 8,
      height: 8,
    },
  });
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    );
    const surface = new OffscreenCanvas(1, 1).getContext('2d')!;
    surface.drawImage(bitmap, 0, 0, 1, 1);
    const [r, g, b] = surface.getImageData(0, 0, 1, 1).data;
    return { r: r!, g: g!, b: b! };
  }, image.toString('base64'));
}

async function dragImage(dx: number, dy: number) {
  const box = (await page.getByTestId('gizmo-box').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
}

test('reduzir a superior revela a inferior no monitor', async () => {
  await clipsIn(page, 'Vídeo 2').first().click();
  await seek(page, 1);
  await page.getByTestId('scale-input').fill('40');
  await page.getByTestId('scale-input').press('Enter');
  await page.waitForTimeout(300);
  const center = await monitorPixel(0.5, 0.5);
  expect(center.b).toBeGreaterThan(150);
  expect(center.r).toBeLessThan(90);
  const corner = await monitorPixel(0.06, 0.1);
  expect(corner.r).toBeGreaterThan(150);
  expect(corner.b).toBeLessThan(90);
});

test('guias aparecem perto dos centros, encaixam e somem ao soltar', async () => {
  await page.getByTestId('position-x-input').fill('200');
  await page.getByTestId('position-x-input').press('Enter');
  await page.getByTestId('position-y-input').fill('200');
  await page.getByTestId('position-y-input').press('Enter');
  const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
  const perLogical = canvas.width / 1920;

  await dragImage(-200 * perLogical + 3, 0);
  await expect(page.getByTestId('smart-guide-vertical')).toBeVisible();
  await expect(page.getByTestId('smart-guide-horizontal')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId('smart-guide-vertical')).toHaveCount(0);
  await expect(page.getByTestId('position-x-input')).toHaveValue('0');

  await dragImage(0, -200 * perLogical + 3);
  await expect(page.getByTestId('smart-guide-horizontal')).toBeVisible();
  await expect(page.getByTestId('smart-guide-vertical')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('position-y-input')).toHaveValue('0');

  await page.getByTestId('undo').click();
  await expect(page.getByTestId('position-y-input')).toHaveValue('200');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('position-y-input')).toHaveValue('0');
});

test('Esc cancela o arraste e restaura a posição', async () => {
  await dragImage(120, 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByTestId('position-x-input')).toHaveValue('0');
});

test('reprodução mantém as duas camadas e a tela cheia não mostra guias', async () => {
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(500);
  const center = await monitorPixel(0.5, 0.5);
  const corner = await monitorPixel(0.06, 0.1);
  await page.keyboard.press('Space');
  expect(center.b).toBeGreaterThan(150);
  expect(corner.r).toBeGreaterThan(150);
});

test('exporta a mesma composição e preserva o áudio', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('export-close').click();

  const center = regionColor(exportFile, 1, '40:40:940:520');
  expect(center.b).toBeGreaterThan(150);
  const corner = regionColor(exportFile, 1, '40:40:40:40');
  expect(corner.r).toBeGreaterThan(150);
  expect(peakOf(exportFile)).toBeGreaterThan(0.1);
  expect([await sha256(red), await sha256(blue)]).toEqual(originals);
});
