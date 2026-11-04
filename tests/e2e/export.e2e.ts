/**
 * CARTA 005 no app Electron real (CA-005-25): importar → editar (faixas, aparo,
 * velocidade, volume, mute) → salvar → exportar com progresso → MP4 verificado
 * (metadados, quadros e áudio decodificados) → projeto continua editável; e um
 * cenário de cancelamento. Simulados: SOMENTE os diálogos nativos (D-023).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { frameColorAt, toneAmplitude, window as audioWindow } from '../media-analysis';
import {
  clipsIn,
  close,
  dragAsset,
  ffmpegAvailable,
  gen,
  launch,
  monitorColor,
  newProjectWithTracks,
  PX,
  seek,
  sha256,
} from './helpers';

test.skip(!ffmpegAvailable, 'FFmpeg indisponível para gerar mídia de teste.');
test.describe.configure({ mode: 'serial' });

const FFPROBE = process.env.CLARO_FFPROBE_PATH ?? 'ffprobe';
let dir: string;
let red: string;
let blue: string;
let tone: string;
let projectFile: string;
let exportFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro exportar ç&#-'));
  red = path.join(dir, 'cena vermelha.mp4');
  blue = path.join(dir, 'cena azul.mp4');
  tone = path.join(dir, 'trilha 550.wav');
  projectFile = path.join(dir, 'mvp.clarocut');
  exportFile = path.join(dir, 'resultado final.mp4');
  const av = (color: string, freq: number, out: string, size: string) =>
    gen([
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=${size}:r=25:d=4`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.25*sin(2*PI*${freq}*t):s=48000:d=4`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      out,
    ]);
  av('red', 330, red, '640x360');
  av('blue', 440, blue, '360x640'); // vertical
  gen(['-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*550*t):s=48000:d=4', tone]);
  ({ app, page } = await launch({ media: [red, blue, tone], project: projectFile, exportFile }));
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

const status = () => page.getByTestId('export-status');

test('fluxo completo do MVP até o MP4 Full HD verificado', async () => {
  const hashes = [await sha256(red), await sha256(blue), await sha256(tone)];
  await newProjectWithTracks(page);
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Importar…' }).click();
    await expect(page.getByTestId('notice')).toContainText('importada');
  }
  await dragAsset(page, 'vermelha', 'Vídeo 1', 0);
  await dragAsset(page, 'azul', 'Vídeo 2', 1);
  await dragAsset(page, 'trilha', 'Áudio 1', 0);
  await expect(page.getByTestId('clip')).toHaveCount(3);

  // Aparo: fim do vermelho −0,5 s (0–3,5 s).
  const redClip = clipsIn(page, 'Vídeo 1').first();
  const end = (await redClip.getByTestId('trim-end').boundingBox())!;
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2 - PX / 4, end.y + end.height / 2, { steps: 4 });
  await page.mouse.move(end.x + end.width / 2 - PX / 2, end.y + end.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => redClip.evaluate((el: HTMLElement) => parseFloat(el.style.width) / 80))
    .toBeCloseTo(3.5, 1);
  // Velocidade 2x no azul (1–3 s): ocupa 1–3 s.
  await clipsIn(page, 'Vídeo 2')
    .first()
    .click({ position: { x: 30, y: 12 } });
  await page.getByTestId('speed-select').selectOption('2');
  // Volume 50% na trilha; Vídeo 2 mudo (imagem continua, som não).
  await page.getByTestId('volume-Áudio 1').fill('0.5');
  await page.getByTestId('volume-Áudio 1').blur();
  await page.getByTestId('mute-Vídeo 2').click();
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('notice')).toContainText('Projeto salvo');
  const savedBefore = await readFile(projectFile, 'utf8');
  // Prévia nos instantes que serão conferidos no MP4 (comparação perceptual, T21).
  const previewColors: string[] = [];
  for (const t of [0.5, 1.5, 2.5, 3.2, 3.8]) {
    await seek(page, t);
    previewColors.push(await monitorColor(page, 12));
  }

  // Exportar.
  await page.getByTestId('export-open').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await expect(page.getByTestId('export-start')).toBeDisabled(); // sem destino ainda
  await page.getByTestId('export-choose').click();
  await expect(page.getByTestId('export-destination')).toHaveText('resultado final.mp4');
  await page.getByTestId('export-start').click();
  const seen: string[] = [];
  const percents: number[] = [];
  await expect
    .poll(
      async () => {
        const s = await status().getAttribute('data-state');
        seen.push(s!);
        const p = await page
          .getByTestId('export-progress')
          .getAttribute('data-percent')
          .catch(() => null);
        if (s === 'rendering' && p) percents.push(Number(p));
        return s;
      },
      { timeout: 60_000, intervals: [50] },
    )
    .toBe('completed');
  console.log(
    `[medição] estados vistos: ${[...new Set(seen)].join(' → ')}; % durante render: ${percents.join(', ')}`,
  );
  expect(percents.every((p, i) => i === 0 || p >= percents[i - 1]!)).toBe(true);
  expect(percents.every((p) => p < 100)).toBe(true);
  await expect(page.getByTestId('export-reveal')).toBeVisible();
  await expect(status()).toContainText('resultado final.mp4');

  // Arquivo final: metadados + conteúdo.
  const meta = JSON.parse(
    spawnSync(
      FFPROBE,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', exportFile],
      { shell: false },
    ).stdout.toString(),
  );
  const v = meta.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = meta.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  expect([v.codec_name, v.width, v.height, v.r_frame_rate]).toEqual(['h264', 1920, 1080, '30/1']);
  expect(a.codec_name).toBe('aac');
  expect(Math.abs(Number(meta.format.duration) - 4)).toBeLessThan(0.05); // trilha vai até 4 s
  expect(frameColorAt(exportFile, 0.5)).toBe('red');
  expect(frameColorAt(exportFile, 1.5)).toBe('blue'); // camada de cima, mesmo muda
  expect(frameColorAt(exportFile, 2.5)).toBe('blue');
  expect(frameColorAt(exportFile, 3.2)).toBe('red');
  expect(frameColorAt(exportFile, 3.8)).toBe('black'); // depois do aparo: preto
  const exportedColors = [0.5, 1.5, 2.5, 3.2, 3.8].map((t) => frameColorAt(exportFile, t, 12));
  console.log(
    `[medição] prévia ${previewColors.join(',')} | exportação ${exportedColors.join(',')}`,
  );
  expect(exportedColors).toEqual(previewColors);
  const w = audioWindow(exportFile, 1.2, 1.8);
  const amp330 = toneAmplitude(w, 330);
  const amp440 = toneAmplitude(w, 440);
  const amp550 = toneAmplitude(w, 550);
  console.log(
    `[medição] 1,2–1,8 s: 330 Hz ${amp330.toFixed(3)} (encoberto), 440 Hz ${amp440.toFixed(3)} (mudo), 550 Hz ${amp550.toFixed(3)} (50%)`,
  );
  expect(amp330).toBeGreaterThan(0.2);
  expect(amp440).toBeLessThan(0.01);
  expect(Math.abs(amp550 - 0.125)).toBeLessThan(0.02);
  expect(toneAmplitude(audioWindow(exportFile, 3.6, 3.9), 330)).toBeLessThan(0.01); // aparo também no som

  // Projeto intacto e editável; originais intactos.
  await page.getByTestId('export-close').click();
  expect(await readFile(projectFile, 'utf8')).toBe(savedBefore);
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(page.getByTestId('notice')).toContainText('aberto');
  await expect(page.getByTestId('clip')).toHaveCount(3);
  await clipsIn(page, 'Vídeo 1')
    .first()
    .click({ position: { x: 30, y: 12 } });
  await seek(page, 1);
  await page.getByTestId('split').click();
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  expect([await sha256(red), await sha256(blue), await sha256(tone)]).toEqual(hashes);
});

test('cancelar: nada é publicado e o arquivo anterior é preservado (CA-005-15/16)', async () => {
  const previous = await sha256(exportFile);
  await page.getByTestId('export-open').click();
  await page.getByTestId('export-choose').click();
  await expect(page.getByTestId('export-replace')).toBeVisible(); // destino existe
  await expect(page.getByTestId('export-start')).toBeDisabled(); // exige confirmação
  await page.getByTestId('export-replace').check();
  await page.getByTestId('export-start').click();
  await expect(status()).toHaveAttribute('data-state', /validating|preparing|rendering/, {
    timeout: 10_000,
  });
  await page.getByTestId('export-cancel').click();
  await expect(status()).toHaveAttribute('data-state', 'canceled', { timeout: 15_000 });
  await expect(status()).toContainText('Nenhum arquivo foi publicado');
  expect(await sha256(exportFile)).toBe(previous);
  expect((await readdir(dir)).filter((f) => f.includes('claro-export'))).toEqual([]);
  // Nova exportação depois do cancelamento funciona.
  await page.getByTestId('export-replace').check();
  await page.getByTestId('export-start').click();
  await expect(status()).toHaveAttribute('data-state', 'completed', { timeout: 60_000 });
  await expect(page.getByTestId('export-replace')).not.toBeChecked(); // confirmação não persiste
  await page.screenshot({ path: 'test-results/export-dialog.png' });
  await page.getByTestId('export-close').click();
});
