/**
 * CARTA 005.2 no app Electron real (T22): fechar lacuna, redimensionar e posicionar,
 * exportar o resultado e usar a interface em janela pequena.
 * Simulados: SOMENTE os diálogos nativos (D-023).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { boundsOf, peakOf } from '../media-analysis';
import {
  clipsIn,
  close,
  dragAsset,
  ffmpegAvailable,
  gen,
  lane,
  launch,
  newProjectWithTracks,
  PX,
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
  dir = await mkdtemp(path.join(tmpdir(), 'claro essenciais ç&#-'));
  red = path.join(dir, 'cena vermelha.mp4');
  blue = path.join(dir, 'cena azul.mp4');
  projectFile = path.join(dir, 'essenciais.clarocut');
  exportFile = path.join(dir, 'resultado.mp4');
  const av = (color: string, out: string) =>
    gen([
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=640x360:r=25:d=2`,
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.25*sin(2*PI*440*t):s=48000:d=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      out,
    ]);
  av('red', red);
  av('blue', blue);
  originals = [await sha256(red), await sha256(blue)];
  ({ app, page } = await launch({ media: [red, blue], project: projectFile, exportFile }));
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

const leftS = (index: number) =>
  clipsIn(page, 'Vídeo 1')
    .nth(index)
    .evaluate((el: HTMLElement) => parseFloat(el.style.left) / PX);
const savedClips = async () =>
  JSON.parse(await readFile(projectFile, 'utf8')).clips as {
    timelineStartUs: number;
    transform: { scale: number; x: number; y: number };
  }[];

test('Fluxo A: criar, selecionar e fechar lacuna', async () => {
  await dragAsset(page, 'cena vermelha.mp4', 'Vídeo 1', 0);
  await dragAsset(page, 'cena azul.mp4', 'Vídeo 1', 5);
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(2);
  expect(await leftS(1)).toBeCloseTo(5, 1);

  const box = (await lane(page, 'Vídeo 1').boundingBox())!;
  await page.mouse.move(box.x + 3 * PX, box.y + box.height / 2);
  await expect(page.getByTestId('gap-hover')).toBeVisible();
  await page.mouse.click(box.x + 3 * PX, box.y + box.height / 2);
  await expect(page.getByTestId('gap-selected')).toBeVisible();
  await expect(page.getByTestId('gap-properties')).toBeVisible();

  await page.getByTestId('gap-close').click();
  await expect(page.getByTestId('gap-selected')).toHaveCount(0);
  expect(await leftS(1)).toBeCloseTo(2, 1);

  await page.getByTestId('undo').click();
  expect(await leftS(1)).toBeCloseTo(5, 1);
  await page.getByTestId('redo').click();
  expect(await leftS(1)).toBeCloseTo(2, 1);

  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await expect.poll(async () => (await savedClips())[1]?.timelineStartUs).toBe(2_000_000);
});

test('Fluxo B: redimensionar e posicionar pelo monitor, com histórico', async () => {
  await clipsIn(page, 'Vídeo 1').first().click();
  await seek(page, 1);
  const handle = page.getByTestId('gizmo-handle-se');
  await expect(handle).toBeVisible();

  const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
  const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 7, start.y + 7);
  await page.mouse.down();
  await page.mouse.move(
    center.x + (start.x + 7 - center.x) / 2,
    center.y + (start.y + 7 - center.y) / 2,
    { steps: 8 },
  );
  await expect(page.getByTestId('gizmo-label')).toBeVisible();
  await page.mouse.up();
  const scale = page.getByTestId('scale-input');
  await expect(scale).toHaveValue(/^(49|50|51)/);

  const box = (await page.getByTestId('gizmo-box').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, { steps: 6 });
  await page.mouse.up();
  const x = page.getByTestId('position-x-input');
  await expect(x).not.toHaveValue('0');

  // Uma entrada por arraste: um desfazer devolve só a posição.
  await page.getByTestId('undo').click();
  await expect(x).toHaveValue('0');
  await expect(scale).toHaveValue(/^(49|50|51)/);
  await page.getByTestId('redo').click();
  await expect(x).not.toHaveValue('0');

  await scale.fill('50');
  await scale.press('Enter');
  await x.fill('300');
  await x.press('Enter');
  await page.getByTestId('position-y-input').fill('-120');
  await page.getByTestId('position-y-input').press('Enter');
  await expect
    .poll(() =>
      page.getByTestId('preview-video').evaluate((v: HTMLVideoElement) => v.style.transform),
    )
    .toBe('translate(15.625%, -11.1111%) scale(0.5)');

  await scale.fill('0');
  await scale.press('Enter');
  await expect(scale).toHaveAttribute('aria-invalid', 'true');
  await scale.press('Escape');
  await expect(scale).toHaveValue('50');

  await page.keyboard.press('Control+s');
  await expect
    .poll(async () => (await savedClips())[0]?.transform)
    .toEqual({ scale: 0.5, x: 300, y: -120 });
});

test('Fluxo C: exportação respeita enquadramento e áudio', async () => {
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('export-close').click();

  const box = boundsOf(exportFile, 1, (r, g, b) => r > 130 && g < 90 && b < 90)!;
  expect(Math.abs(box.x - 780)).toBeLessThanOrEqual(4);
  expect(Math.abs(box.y - 150)).toBeLessThanOrEqual(4);
  expect(Math.abs(box.width - 960)).toBeLessThanOrEqual(4);
  expect(Math.abs(box.height - 540)).toBeLessThanOrEqual(4);
  expect(peakOf(exportFile)).toBeGreaterThan(0.2);
  expect([await sha256(red), await sha256(blue)]).toEqual(originals);
});

test('Fluxo D: interface utilizável em janela pequena', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]!.setSize(900, 600);
  });
  await expect(page.getByTestId('properties')).toBeVisible();
  await expect(page.getByTestId('monitor-canvas')).toBeVisible();
  await expect(page.getByTestId('play-toggle')).toBeVisible();
  const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
  expect(canvas.width / canvas.height).toBeCloseTo(16 / 9, 1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByTestId('properties-toggle').click();
  await expect(page.getByTestId('properties')).toHaveCount(0);
  await page.getByTestId('properties-toggle').click();
  await expect(page.getByTestId('properties')).toBeVisible();
  await page.screenshot({ path: 'test-results/essentials-small.png' });
});
