import {
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { centerColor, dominant } from '../pixels';

const require = createRequire(import.meta.url);
export const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
export const ffmpegAvailable = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;
export const PX = 80;

export const sha256 = async (f: string) =>
  createHash('sha256')
    .update(await readFile(f))
    .digest('hex');

export function gen(args: string[]) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args], { shell: false });
  if (r.status !== 0) throw new Error(r.stderr.toString());
}

export interface DialogPlan {
  media: string[];
  relink?: string[];
  project: string;
  /** Destino do diálogo "Exportar vídeo". */
  exportFile?: string;
}

/** Abre o app construído e troca SOMENTE os diálogos nativos por filas de caminhos (D-023). */
export async function launch(
  plan: DialogPlan,
  userDataDir?: string,
): Promise<{ app: ElectronApplication; page: Page; userDataDir: string }> {
  // Dados do app (recentes, cache) isolados por execução de teste.
  const dataDir = userDataDir ?? (await mkdtemp(path.join(tmpdir(), 'claro-userdata-')));
  const app = await electron.launch({
    executablePath: require('electron') as unknown as string,
    args: ['.'],
    cwd: path.resolve(import.meta.dirname, '..', '..'),
    env: { ...process.env, CLARO_USER_DATA_DIR: dataDir },
  });
  await setDialogs(app, plan);
  const page = await app.firstWindow();
  // "Descartar alterações?" ao trocar de projeto entre cenários: aceita.
  page.on('dialog', (d) => void d.accept());
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userDataDir: dataDir };
}

export async function setDialogs(app: ElectronApplication, plan: DialogPlan) {
  await app.evaluate(({ dialog }, p) => {
    const media = [...p.media];
    const relink = [...(p.relink ?? [])];
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const options = args[args.length - 1] as { title?: string };
      const file =
        options.title === 'Abrir projeto'
          ? p.project
          : options.title === 'Localizar mídia ausente'
            ? relink.shift()
            : media.shift();
      return { canceled: !file, filePaths: file ? [file] : [] };
    }) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const options = args[args.length - 1] as { title?: string };
      const file = options.title === 'Exportar vídeo' ? p.exportFile : p.project;
      return { canceled: !file, filePath: file };
    }) as unknown as typeof dialog.showSaveDialog;
  }, plan);
}

export async function close(app: ElectronApplication | undefined) {
  await app?.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
  );
  await app?.close();
}

export const lane = (page: Page, name: string) =>
  page.getByTestId(`track-${name}`).locator('.track-lane');
export const clipsIn = (page: Page, name: string) => lane(page, name).getByTestId('clip');

export async function dragAsset(page: Page, name: string, trackName: string, seconds: number) {
  const card = page.getByTestId('asset').filter({ hasText: name });
  await card.scrollIntoViewIfNeeded();
  const src = (await card.locator('.asset-meta').boundingBox())!;
  const box = (await lane(page, trackName).boundingBox())!;
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 + 20, src.y + 10, { steps: 3 });
  await page.mouse.move(box.x + seconds * PX + 1, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
}

export async function seek(page: Page, seconds: number) {
  const r = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(r.x + seconds * PX, r.y + r.height / 2);
  await page.waitForTimeout(250);
}

/** `fraction`: amostra central menor para vídeos verticais (que ocupam uma faixa estreita). */
export async function monitorColor(page: Page, fraction = 3) {
  return dominant(centerColor(await page.locator('.screen').screenshot(), fraction));
}

export const widthS = (c: Locator) =>
  c.evaluate((el: HTMLElement) => parseFloat(el.style.width)).then((px) => px / PX);

/** Leituras dos medidores reais (AnalyserNode do grafo de mixagem). */
export async function meters(page: Page) {
  return page.evaluate(() => {
    const m = document.querySelector<HTMLElement>('[data-testid=master-meter]')!.dataset;
    const tracks: Record<string, number> = {};
    document.querySelectorAll<HTMLElement>('[data-testid^="meter-"]').forEach((el) => {
      tracks[el.dataset.testid!.slice('meter-'.length)] = parseFloat(el.dataset.hold!);
    });
    return {
      post: parseFloat(m.post!),
      pre: parseFloat(m.pre!),
      postHold: parseFloat(m.postHold!),
      preHold: parseFloat(m.preHold!),
      minReductionDb: parseFloat(m.minReductionDb!),
      tracks,
    };
  });
}

export async function playFor(page: Page, fromS: number, ms: number) {
  await seek(page, fromS);
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(ms);
  const reading = await meters(page);
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  return reading;
}

/**
 * Projeto novo + as 4 faixas que as CARTAs 003–005 usavam (desde a 005.1 o projeto nasce
 * vazio): criadas pelos botões reais da interface, nomes Vídeo 1/2 e Áudio 1/2.
 */
export async function newProjectWithTracks(page: Page) {
  await page
    .getByRole('toolbar', { name: 'Ações do projeto' })
    .getByRole('button', { name: 'Novo projeto' })
    .click();
  for (const id of ['add-video-track', 'add-video-track', 'add-audio-track', 'add-audio-track']) {
    await page.getByTestId(id).click();
  }
  await page.locator('.track-row .track-name').nth(3).waitFor();
}

/**
 * Solta arquivos REAIS do disco na janela como o Explorador do Windows faz, via
 * Input.dispatchDragEvent do Chromium (o caminho chega ao preload como num arraste do SO).
 */
export async function dropFilesFromOs(page: Page, files: string[], x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
  }
  await cdp.detach();
}
