/**
 * CARTA 005.3 no app Electron real (T25): gerenciamento, bloqueio, altura, formatos,
 * guias e tela cheia. Simulados: SOMENTE os diálogos nativos (D-023).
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
  dir = await mkdtemp(path.join(tmpdir(), 'claro espaço ç&#-'));
  red = path.join(dir, 'cena vermelha.mp4');
  blue = path.join(dir, 'cena azul.mp4');
  projectFile = path.join(dir, 'espaco.clarocut');
  exportFile = path.join(dir, 'vertical.mp4');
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
  await dragAsset(page, 'cena vermelha.mp4', 'Vídeo 1', 0);
  await dragAsset(page, 'cena azul.mp4', 'Vídeo 2', 0);
  await expect(clipsIn(page, 'Vídeo 2')).toHaveCount(1);
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

const leftOf = (name: string) =>
  clipsIn(page, name)
    .first()
    .evaluate((el: HTMLElement) => el.style.left);
const widthOf = (name: string) =>
  clipsIn(page, name)
    .first()
    .evaluate((el: HTMLElement) => el.style.width);

test('Cenário A: remover faixas vazias, desfazer e refazer', async () => {
  await page.getByTestId('timeline-menu').click();
  await page.getByTestId('remove-empty-tracks').click();
  await expect(page.getByTestId('track-Áudio 1')).toHaveCount(0);
  await expect(page.getByTestId('track-Áudio 2')).toHaveCount(0);
  await expect(page.getByTestId('track-Vídeo 1')).toBeVisible();
  await expect(page.getByTestId('asset')).toHaveCount(2);

  await page.getByTestId('undo').click();
  await expect(page.getByTestId('track-Áudio 2')).toBeVisible();
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('track-Áudio 2')).toHaveCount(0);
});

test('Cenário B: bloqueio rejeita edição, inclusive por teclado', async () => {
  await page.getByTestId('lock-Vídeo 1').click();
  await expect(page.getByTestId('lock-Vídeo 1')).toHaveAttribute('aria-pressed', 'true');
  const before = await leftOf('Vídeo 1');

  const clip = clipsIn(page, 'Vídeo 1').first();
  const box = (await clip.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20 + 3 * PX, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await leftOf('Vídeo 1')).toBe(before);
  await expect(page.getByTestId('notice')).toContainText('bloqueada');

  await page.keyboard.press('Delete');
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(1);

  await page.getByTestId('lock-Vídeo 1').click();
  await expect(page.getByTestId('lock-Vídeo 1')).toHaveAttribute('aria-pressed', 'false');
});

test('Cenário B: ocultar mostra a faixa de baixo e mantém o áudio ligado', async () => {
  await seek(page, 1);
  await page.getByTestId('hide-Vídeo 2').click();
  await expect(page.getByTestId('hide-Vídeo 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('mute-Vídeo 2')).toHaveAttribute('aria-pressed', 'false');
});

test('Cenário C: altura e recolhimento não mudam tempo nem marcam alteração', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  const left = await leftOf('Vídeo 1');
  const width = await widthOf('Vídeo 1');
  const row = page.getByTestId('track-Vídeo 1');

  const handle = (await page.getByTestId('track-resize-Vídeo 1').boundingBox())!;
  await page.mouse.move(handle.x + 40, handle.y + 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 40, handle.y + 60, { steps: 6 });
  await expect(page.getByTestId('track-size-label')).toBeVisible();
  await page.mouse.up();
  await expect(row).toHaveAttribute('data-height', /^1[0-9]{2}$/);

  await page.getByTestId('collapse-Vídeo 1').click();
  await expect(row).toHaveAttribute('data-collapsed', 'true');
  await expect(page.getByTestId('mute-Vídeo 1')).toBeVisible();
  await page.getByTestId('collapse-Vídeo 1').click();
  await expect(row).toHaveAttribute('data-collapsed', 'false');

  expect(await leftOf('Vídeo 1')).toBe(left);
  expect(await widthOf('Vídeo 1')).toBe(width);
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
});

test('Cenário E: guias aparecem no monitor e não marcam alteração', async () => {
  await page.getByTestId('guides-open').click();
  await page.getByTestId('guides-visible').click();
  await page.getByTestId('guide-safe').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('composition-guides')).toBeVisible();
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('g');
  await expect(page.getByTestId('composition-guides')).toHaveCount(0);
  await page.keyboard.press('g');
  await expect(page.getByTestId('composition-guides')).toBeVisible();
});

test('Cenário D: formato vertical com aviso, monitor e exportação 1080×1920', async () => {
  await page.getByTestId('format-open').click();
  await page.getByTestId('format-vertical').click();
  await expect(page.getByTestId('format-summary')).toContainText('1080×1920');
  await expect(page.getByTestId('format-warning')).toBeVisible();
  await page.getByTestId('format-apply').click();
  await expect(page.getByTestId('format-open')).toContainText('9:16');

  const canvas = (await page.getByTestId('monitor-canvas').boundingBox())!;
  expect(canvas.width / canvas.height).toBeCloseTo(9 / 16, 1);

  await page.getByTestId('format-open').click();
  await page.getByTestId('format-custom').click();
  await page.getByTestId('format-width').fill('1081');
  await expect(page.getByTestId('format-error')).toContainText('pares');
  await expect(page.getByTestId('format-apply')).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.getByTestId('export-open').click();
  await expect(page.getByTestId('export-resolution')).toContainText('1080 × 1920');
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('export-close').click();

  const canvasSize = { width: 1080, height: 1920 };
  const isRed = (r: number, g: number, b: number) => r > 130 && g < 90 && b < 90;
  const isWhiteLine = (r: number, g: number, b: number) => r > 200 && g > 200 && b > 200;
  expect(boundsOf(exportFile, 1, isRed, canvasSize)).not.toBeNull();
  // Guias ligadas no monitor: nada delas pode ir para o arquivo.
  expect(boundsOf(exportFile, 1, isWhiteLine, canvasSize)).toBeNull();
  expect(peakOf(exportFile)).toBeGreaterThan(0.2);
  expect([await sha256(red), await sha256(blue)]).toEqual(originals);
});

test('Cenário F: tela cheia mantém o tempo e bloqueia atalhos de edição', async () => {
  await seek(page, 1);
  const before = await page.getByTestId('timecode').textContent();
  await page.getByTestId('fullscreen-open').click();
  await expect(page.getByTestId('fullscreen-controls')).toBeVisible();
  await expect(page.getByTestId('fs-timecode')).toHaveText(before!);

  await page.keyboard.press('Delete');
  await page.keyboard.press('s');
  await page.keyboard.press('Control+z');
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(1);

  await page.getByTestId('fs-play-toggle').click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('fullscreen-controls')).toHaveCount(0);
  await expect(page.getByTestId('timecode')).not.toHaveText(before!);
});

test('Persistência: salvar e reabrir mantém faixas e formato', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  const saved = JSON.parse(await readFile(projectFile, 'utf8')) as {
    width: number;
    height: number;
    tracks: { name: string; hidden: boolean }[];
  };
  expect(saved).toMatchObject({ width: 1080, height: 1920 });
  expect(saved.tracks.find((t) => t.name === 'Vídeo 2')?.hidden).toBe(true);
  expect(JSON.stringify(saved)).not.toMatch(/thirds|collapsed/);
  await expect(lane(page, 'Vídeo 1')).toBeVisible();
});
