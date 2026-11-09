/**
 * CARTA 007 no app Electron real (T29). Precisa de um vídeo com fala e do modelo em `models/`:
 * CLARO_TEST_ASR_VIDEO. Simulados: SÓ os diálogos nativos (D-023).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { boundsOf, peakOf } from '../media-analysis';
import { clipsIn, close, dragAsset, launch, newProjectWithTracks, seek } from './helpers';

const VIDEO = process.env.CLARO_TEST_ASR_VIDEO;
test.skip(!VIDEO, 'Defina CLARO_TEST_ASR_VIDEO.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let projectFile: string;
let exportFile: string;
let jsonFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro legendas ç&#-'));
  projectFile = path.join(dir, 'legendas.clarocut');
  exportFile = path.join(dir, 'legendas.mp4');
  jsonFile = path.join(dir, 'fala.json');
  ({ app, page } = await launch({ media: [VIDEO!], project: projectFile, exportFile }));
  await app.evaluate(({ dialog }, target) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = (async (...args: Parameters<typeof original>) => {
      const options = args[args.length - 1] as { title?: string };
      return options.title === 'Exportar transcrição'
        ? { canceled: false, filePath: target }
        : original(...args);
    }) as typeof dialog.showSaveDialog;
  }, jsonFile);
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await dragAsset(page, path.basename(VIDEO!), 'Vídeo 1', 0);
  await clipsIn(page, 'Vídeo 1').first().click();
  await page.getByTestId('tab-transcript').click();
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

test('cancela e depois transcreve de verdade', async () => {
  await page.getByTestId('transcript-start').click();
  await expect(page.getByTestId('transcript-progress')).toBeVisible();
  await page.getByTestId('transcript-cancel').click();
  await expect(page.getByTestId('transcript-start')).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByTestId('segment-list')).toHaveCount(0);

  await page.getByTestId('transcript-start').click();
  await expect(page.getByTestId('segment').first()).toBeVisible({ timeout: 300_000 });
});

test('corrige um trecho, navega e exporta JSON', async () => {
  const first = page.getByTestId('segment-text').first();
  await first.fill('Texto corrigido à mão, com ação.');
  await first.blur();
  await page.getByTestId('segment-seek').nth(1).click();
  await expect(page.getByTestId('segment').nth(1)).toHaveAttribute('data-active', 'true');

  await page.getByTestId('transcript-export').click();
  await expect(page.getByTestId('notice')).toContainText('exportada');
  const doc = JSON.parse(await readFile(jsonFile, 'utf8'));
  expect(doc).toMatchObject({ schemaVersion: 1, timeBase: 'media' });
  expect(doc.segments[0].text).toBe('Texto corrigido à mão, com ação.');
});

test('gera legendas e edita no canvas', async () => {
  await page.getByTestId('captions-generate').click();
  await expect(page.getByTestId('caption-block').first()).toBeVisible();
  await page.getByTestId('tab-properties').click();
  await seek(page, 1);

  const hit = page.getByTestId('caption-hit').first();
  await hit.click();
  await expect(page.getByTestId('caption-properties')).toBeVisible();
  await hit.dblclick();
  const editor = page.getByTestId('caption-editor');
  await editor.fill('Legenda editada');
  await editor.press('Control+Enter');
  await expect(page.getByTestId('caption').first()).toContainText('Legenda editada');

  await page.getByTestId('caption-color').evaluate((el: HTMLInputElement) => {
    el.value = '#ffff00';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const box = (await hit.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('undo')).toBeEnabled();
});

test('salva, reabre e exporta o MP4 com a legenda', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-reveal')).toBeVisible({ timeout: 300_000 });
  const yellow = (r: number, g: number, b: number) => r > 180 && g > 180 && b < 90;
  expect(boundsOf(exportFile, 1, yellow)).not.toBeNull();
  expect(peakOf(exportFile)).toBeGreaterThan(0.01);
});
