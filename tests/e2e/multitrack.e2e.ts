/**
 * CARTA 003 no app Electron real (CA-003-17):
 * importar → arrastar para a timeline → miniaturas → outra faixa → mover →
 * composição no monitor (pixels) → áudio em faixa → desfazer/refazer → salvar → reabrir.
 *
 * Única substituição: diálogos nativos do SO (stubs no main, D-023).
 */
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newProjectWithTracks } from './helpers';
import { centerColor, dominant } from '../pixels';

const require = createRequire(import.meta.url);
const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const ffmpegAvailable = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;
const PX = 80; // px/s no zoom padrão
const FRAME_S = 1 / 30;

test.skip(!ffmpegAvailable, 'FFmpeg indisponível para gerar mídia de teste.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let red: string;
let blue: string;
let tone: string;
let projectFile: string;
let app: ElectronApplication;
let page: Page;

const sha256 = async (f: string) =>
  createHash('sha256')
    .update(await readFile(f))
    .digest('hex');

function gen(args: string[]) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args], { shell: false });
  if (r.status !== 0) throw new Error(r.stderr.toString());
}

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro multifaixa ç&#-'));
  red = path.join(dir, 'vermelho (cena 1).mp4');
  blue = path.join(dir, 'azul #2.mp4');
  tone = path.join(dir, 'trilha sonora.wav');
  projectFile = path.join(dir, 'multifaixa.clarocut');
  gen([
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=320x240:r=25:d=4',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=4',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    red,
  ]);
  gen([
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=320x240:r=25:d=2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    blue,
  ]);
  gen(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=3', tone]);

  app = await electron.launch({
    executablePath: require('electron') as unknown as string,
    args: ['.'],
    cwd: path.resolve(import.meta.dirname, '..', '..'),
    env: {
      ...process.env,
      CLARO_USER_DATA_DIR: await mkdtemp(path.join(tmpdir(), 'claro-userdata-')),
    },
  });
  await app.evaluate(
    ({ dialog }, paths) => {
      const queue = [...paths.media];
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { title?: string };
        const file = options.title === 'Abrir projeto' ? paths.project : queue.shift();
        return { canceled: !file, filePaths: file ? [file] : [] };
      }) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: paths.project,
      })) as unknown as typeof dialog.showSaveDialog;
    },
    { media: [red, blue, tone], project: projectFile },
  );
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await app?.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
  );
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

// ---- utilitários ----
const notice = () => page.getByTestId('notice');
const clips = () => page.getByTestId('clip');
const lane = (name: string) => page.getByTestId(`track-${name}`).locator('.track-lane');
const asset = (name: string) => page.getByTestId('asset').filter({ hasText: name });
const trackId = (name: string) => lane(name).getAttribute('data-track-id');
const clipStartS = (c: Locator) =>
  c.evaluate((el: HTMLElement) => parseFloat(el.style.left)).then((px) => px / PX);
const clipWidthS = (c: Locator) =>
  c.evaluate((el: HTMLElement) => parseFloat(el.style.width)).then((px) => px / PX);
const clipsIn = (name: string) => lane(name).getByTestId('clip');

async function laneTarget(name: string, seconds: number) {
  const box = (await lane(name).boundingBox())!;
  return { x: box.x + seconds * PX, y: box.y + box.height / 2 };
}

/** Arrasta um cartão da biblioteca até (faixa, instante); `beforeRelease` roda com o botão ainda pressionado. */
async function dragAsset(
  name: string,
  trackName: string,
  seconds: number,
  beforeRelease?: () => Promise<void>,
) {
  await asset(name).scrollIntoViewIfNeeded();
  const src = (await asset(name).locator('.asset-meta').boundingBox())!;
  const to = await laneTarget(trackName, seconds);
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 + 20, src.y + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  if (beforeRelease) await beforeRelease();
  await page.mouse.up();
}

async function dragBy(locator: Locator, dx: number, dy: number, at = { x: 0.5, y: 0.5 }) {
  const b = (await locator.boundingBox())!;
  const x = b.x + b.width * at.x;
  const y = b.y + b.height * at.y;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 6 });
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

async function seek(seconds: number) {
  const r = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(r.x + seconds * PX, r.y + r.height / 2);
  await page.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!;
    return !v.seeking && v.readyState >= 2;
  });
  await page.waitForTimeout(250);
}

/** Cor dominante no centro do monitor (pixels reais da tela). */
async function monitorColor() {
  return dominant(centerColor(await page.locator('.screen').screenshot()));
}

test('arrastar, miniaturas, multifaixa, composição, áudio, histórico e persistência', async () => {
  const hashes = [await sha256(red), await sha256(blue), await sha256(tone)];

  // Faixas padrão com tipos e ordem visual.
  await newProjectWithTracks(page);
  await expect(page.locator('.track-row .track-name')).toHaveText([
    'Vídeo 2',
    'Vídeo 1',
    'Áudio 1',
    'Áudio 2',
  ]);
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Importar…' }).click();
    await expect(notice()).toContainText('importada');
  }
  await expect(page.getByTestId('asset')).toHaveCount(3);
  const V1 = await trackId('Vídeo 1');
  const V2 = await trackId('Vídeo 2');
  const A1 = await trackId('Áudio 1');

  // CA-003-03: Esc durante o arraste cancela sem alterar o projeto.
  await dragAsset('vermelho', 'Vídeo 1', 1, async () => {
    await expect(page.getByTestId('drop-ghost')).toHaveAttribute('data-valid', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('drop-ghost')).toHaveCount(0);
  });
  await expect(notice()).toContainText('Arraste cancelado');
  await expect(clips()).toHaveCount(0);
  // O arraste cancelado não criou entrada: a última continua sendo a importação.
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('asset')).toHaveCount(3);

  // CA-003-02: destino incompatível aparece inválido e não insere.
  await dragAsset('vermelho', 'Áudio 1', 1, async () => {
    await expect(page.getByTestId('drop-ghost')).toHaveAttribute('data-valid', 'false');
    await expect(page.getByTestId('drag-floating')).toContainText('faixas de vídeo');
  });
  await expect(notice()).toContainText('Não inserido');
  await expect(clips()).toHaveCount(0);

  // CA-003-01: soltar em Vídeo 1 a 1,0 s insere na posição (grade de quadros).
  await dragAsset('vermelho', 'Vídeo 1', 1);
  await expect(clipsIn('Vídeo 1')).toHaveCount(1);
  expect(Math.abs((await clipStartS(clipsIn('Vídeo 1').first())) - 1)).toBeLessThanOrEqual(FRAME_S);
  // CA-003-12: inserção por arraste = 1 entrada no histórico.
  await page.getByTestId('undo').click();
  await expect(clips()).toHaveCount(0);
  await page.getByTestId('redo').click();
  await expect(clipsIn('Vídeo 1')).toHaveCount(1);
  // Encosta no zero com o ímã.
  await dragBy(clipsIn('Vídeo 1').first(), -PX + 4, 0);
  await expect.poll(() => clipStartS(clipsIn('Vídeo 1').first())).toBe(0);

  // CA-003-04: miniaturas reais (quadros vermelhos) começando no ponto de entrada.
  const firstThumb = clipsIn('Vídeo 1').first().getByTestId('thumb').first();
  await expect(firstThumb).toHaveAttribute('src', /^claro-media:\/\/thumb\/[0-9a-f]{64}$/, {
    timeout: 20_000,
  });
  await expect
    .poll(() => firstThumb.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(firstThumb).toHaveAttribute('data-source-us', '0');
  expect(dominant(centerColor(await firstThumb.screenshot()))).toBe('red');

  // Vídeo azul na camada superior de 1 s a 3 s.
  await dragAsset('azul', 'Vídeo 2', 1);
  await expect(clipsIn('Vídeo 2')).toHaveCount(1);
  expect(Math.abs((await clipStartS(clipsIn('Vídeo 2').first())) - 1)).toBeLessThanOrEqual(FRAME_S);

  // CA-003-09/10: composição verificada em pixels do monitor.
  await seek(0.5);
  expect(await monitorColor()).toBe('red');
  await seek(2);
  expect(await monitorColor()).toBe('blue');
  await seek(3.5);
  expect(await monitorColor()).toBe('red'); // lacuna no topo mostra a faixa de baixo

  // Dividir o vermelho em 3,5 s e levar a parte final para Vídeo 2 (CA-003-08).
  await clipsIn('Vídeo 1')
    .first()
    .click({ position: { x: 30, y: 10 } });
  await seek(3.5);
  await page.getByTestId('split').click();
  await expect(clipsIn('Vídeo 1')).toHaveCount(2);
  const tail = clipsIn('Vídeo 1').nth(1);
  const tailId = await tail.getAttribute('data-clip-id');
  const tailWidth = await clipWidthS(tail);
  const v1Box = (await lane('Vídeo 1').boundingBox())!;
  const v2Box = (await lane('Vídeo 2').boundingBox())!;
  await dragBy(tail, 0, v2Box.y - v1Box.y);
  const moved = page.locator(`[data-clip-id="${tailId}"]`);
  await expect(moved).toHaveAttribute('data-track-id', V2!);
  expect(await clipWidthS(moved)).toBeCloseTo(tailWidth, 3);
  expect(Math.abs((await clipStartS(moved)) - 3.5)).toBeLessThanOrEqual(FRAME_S);
  await expect(clips()).toHaveCount(3); // mover não copia
  await page.keyboard.press('Control+z');
  await expect(moved).toHaveAttribute('data-track-id', V1!);
  await page.keyboard.press('Control+y');
  await expect(moved).toHaveAttribute('data-track-id', V2!);

  // Colisão (CARTA 005.1, D-054): Vídeo 1 está ocupado ali; a faixa compatível livre mais
  // próxima é a própria Vídeo 2 → o azul permanece onde estava (nada é sobrescrito).
  const blueClip = clipsIn('Vídeo 2').first();
  const blueId = await blueClip.getAttribute('data-clip-id');
  await dragBy(blueClip, 0, v1Box.y - v2Box.y);
  await expect(page.locator(`[data-clip-id="${blueId}"]`)).toHaveAttribute('data-track-id', V2!);
  await expect(page.getByTestId('clip')).toHaveCount(3);

  // CA-003-11: trilha de áudio em Áudio 1 (0–3 s) tocada em sincronia.
  await dragAsset('trilha', 'Áudio 1', 0);
  await expect(clipsIn('Áudio 1')).toHaveCount(1);
  await expect(clipsIn('Áudio 1').first()).toHaveClass(/audio/);
  await expect(page.locator('audio')).toHaveCount(4); // uma voz por faixa (CARTA 004, D-035)
  await seek(0.2);
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(1300);
  const sync = await page.evaluate(() => {
    const ph = document.querySelector<HTMLElement>('[data-testid=playhead]')!;
    const a1 = document.querySelector<HTMLAudioElement>('[data-testid="audio-out-Áudio 1"]')!;
    const a2 = document.querySelector<HTMLAudioElement>('[data-testid="audio-out-Áudio 2"]')!;
    const v = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!;
    return {
      t: parseFloat(ph.dataset.x!) / 80,
      a1: a1.currentTime,
      a1Paused: a1.paused,
      a2Paused: a2.paused,
      videoPaused: v.paused,
    };
  });
  expect(sync.a1Paused).toBe(false);
  expect(sync.a2Paused).toBe(true); // faixa sem clipe não toca nada
  expect(sync.videoPaused).toBe(false); // áudio embutido do vídeo visível
  expect(Math.abs(sync.a1 - sync.t)).toBeLessThan(0.15); // tolerância documentada (D-028)
  await page.keyboard.press('Space');
  await expect(page.getByTestId('play-toggle')).toHaveAttribute('aria-label', 'Reproduzir');
  expect(
    await page.getByTestId('audio-out-Áudio 1').evaluate((a: HTMLAudioElement) => a.paused),
  ).toBe(true);
  await page.screenshot({ path: 'test-results/multitrack.png' });

  // CA-003-13: salvar, fechar e reabrir.
  const layout = async () =>
    page.getByTestId('clip').evaluateAll((els) =>
      els
        .map((el) => ({
          id: el.getAttribute('data-clip-id'),
          track: el.getAttribute('data-track-id'),
          left: (el as HTMLElement).style.left,
          width: (el as HTMLElement).style.width,
        }))
        .sort((a, b) => a.id!.localeCompare(b.id!)),
    );
  const before = await layout();
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(notice()).toContainText('Projeto salvo');
  const saved = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(saved.schemaVersion).toBe(7);
  expect(
    saved.tracks.map((t: { name: string; kind: string; order: number }) => [
      t.name,
      t.kind,
      t.order,
    ]),
  ).toEqual([
    ['Vídeo 1', 'video', 0],
    ['Vídeo 2', 'video', 1],
    ['Áudio 1', 'audio', 2],
    ['Áudio 2', 'audio', 3],
  ]);
  expect(saved.clips.map((c: { trackId: string }) => c.trackId).sort()).toEqual(
    [V1, V2, V2, A1].sort(),
  );
  expect(JSON.stringify(saved)).not.toContain('claro-media://thumb'); // miniaturas não vão ao projeto

  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(notice()).toContainText('aberto');
  expect(await layout()).toEqual(before);
  await seek(2);
  expect(await monitorColor()).toBe('blue');

  // Janela reduzida + zoom elevado: posições continuam derivadas do tempo.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600));
  await page.getByRole('button', { name: 'Aumentar zoom' }).click();
  await page.getByRole('button', { name: 'Aumentar zoom' }).click(); // 80 × 1,5² = 180 px/s
  const blueAfterZoom = page.locator(`[data-clip-id="${blueId}"]`);
  await expect
    .poll(() => blueAfterZoom.evaluate((el: HTMLElement) => parseFloat(el.style.left)))
    .toBeCloseTo(180, 0);
  expect(
    await page.getByTestId('playhead').evaluate((el: HTMLElement) => parseFloat(el.dataset.x!)),
  ).toBeCloseTo(2 * 180, 0);
  await expect(page.getByTestId('thumb').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/multitrack-small.png' });

  // Originais intactos.
  expect([await sha256(red), await sha256(blue), await sha256(tone)]).toEqual(hashes);
});
