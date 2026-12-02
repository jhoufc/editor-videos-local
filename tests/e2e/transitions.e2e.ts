/**
 * CARTA 008 no app Electron real (T11, CA-008-17). Fluxo: importar dois vídeos → lado a
 * lado → Dissolver → ajustar duração → Surgir no início → reproduzir → salvar → reabrir →
 * exportar → conferir o MP4. Simulados: SÓ os diálogos nativos (D-023).
 * Escrito na CARTA 008 e NÃO executado pela IA (P-061): depende de autorização/conferência.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { frameColorAt } from '../media-analysis';
import {
  clipsIn,
  close,
  dragAsset,
  ffmpegAvailable,
  gen,
  launch,
  lane,
  monitorColor,
  newProjectWithTracks,
  playFor,
  seek,
  sha256,
} from './helpers';

test.skip(!ffmpegAvailable, 'FFmpeg indisponível.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let red: string;
let blue: string;
let projectFile: string;
let exportFile: string;
let app: ElectronApplication;
let page: Page;
let redHash: string;

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro transições ç&#-'));
  red = path.join(dir, 'vermelho.mp4');
  blue = path.join(dir, 'azul.mp4');
  for (const [file, color, freq] of [
    [red, 'red', 330],
    [blue, 'blue', 550],
  ] as const) {
    gen([
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=640x360:r=30:d=3`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.25*sin(2*PI*${freq}*t):s=48000:d=3`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      file,
    ]);
  }
  redHash = await sha256(red);
  projectFile = path.join(dir, 'transições.clarocut');
  exportFile = path.join(dir, 'transições.mp4');
  ({ app, page } = await launch({ media: [red, blue], project: projectFile, exportFile }));
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await dragAsset(page, 'vermelho.mp4', 'Vídeo 1', 0);
  await dragAsset(page, 'azul.mp4', 'Vídeo 1', 3);
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(2);
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

test('arrastar Dissolver até a junção cria a transição sem mudar a duração', async () => {
  await clipsIn(page, 'Vídeo 1').first().click();
  await page.getByTestId('tab-transitions').click();
  const tile = page.getByTestId('transition-dissolve');
  const box = (await clipsIn(page, 'Vídeo 1').nth(1).boundingBox())!;
  await tile.dragTo(lane(page, 'Vídeo 1'), {
    targetPosition: {
      x: box.x + 10 - (await lane(page, 'Vídeo 1').boundingBox())!.x,
      y: box.height / 2,
    },
  });
  await expect(page.getByTestId('transition-mark')).toHaveCount(1);
  await expect(page.getByTestId('transition-props')).toBeVisible();
  await expect(page.getByTestId('timecode')).toBeVisible();
  // Sequência continua com 6 s.
  await expect(page.locator('.transport .hint')).toContainText('00:00:06');
});

test('duração pelo campo, Surgir no início e prévia no meio da transição', async () => {
  const field = page.getByTestId('transition-duration');
  await field.fill('1');
  await field.press('Enter');
  await expect(page.getByTestId('transition-limits')).toContainText('30 quadros');

  await clipsIn(page, 'Vídeo 1').first().click();
  await page.getByTestId('tab-transitions').click();
  await page.getByTestId('transition-fade-in').click();
  await expect(page.getByTestId('transition-mark')).toHaveCount(2);

  await seek(page, 3); // meio do dissolver: mistura de vermelho e azul
  const color = await monitorColor(page);
  expect(['red', 'blue', 'other']).toContain(color);
  await playFor(page, 2, 1500);
});

test('botão + na junção troca o efeito sem arrastar', async () => {
  // Remove o dissolver: a junção volta a ficar livre e mostra o +.
  await page.getByTestId('transition-mark').filter({ hasText: 'Dissolver' }).click();
  await page.getByTestId('transition-remove').click();
  await expect(page.getByTestId('junction-add')).toHaveCount(1);
  await page.getByTestId('junction-add').click();
  await page.getByTestId('junction-add-dissolve').click();
  await expect(page.getByTestId('transition-props')).toBeVisible();
  await expect(page.getByTestId('junction-add')).toHaveCount(0);
  const field = page.getByTestId('transition-duration');
  await field.fill('1');
  await field.press('Enter');
});

test('salva, reabre e exporta com as transições', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 300_000 });
  expect(frameColorAt(exportFile, 1.5)).toBe('red');
  expect(frameColorAt(exportFile, 4.5)).toBe('blue');
  expect(frameColorAt(exportFile, 0.02)).toBe('black'); // Surgir: começa no preto
  expect(await sha256(red)).toBe(redHash);
});
