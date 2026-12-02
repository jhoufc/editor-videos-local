/**
 * Fluxo real no app Electron construído (CA-002-13):
 * importar → visualizar → reproduzir/pausar → navegar → dividir → mover →
 * aparar → desfazer/refazer → salvar → fechar → reabrir.
 *
 * Única substituição: os diálogos nativos do SO (dialog.showOpenDialog/
 * showSaveDialog) são trocados no processo main por funções que devolvem
 * caminhos fixos, pois Playwright não controla janelas nativas do Windows.
 * IPC, FFprobe, protocolo claro-media, <video>, domínio e gravação são reais.
 */
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const FFMPEG = process.env.CLARO_FFMPEG_PATH ?? 'ffmpeg';
const ffmpegAvailable = spawnSync(FFMPEG, ['-version'], { shell: false }).status === 0;
const PX_PER_SECOND = 80; // zoom padrão (DEFAULT_PX_PER_SECOND)
const S = 1_000_000;

const sha256 = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

test.skip(!ffmpegAvailable, 'FFmpeg indisponível para gerar mídia de teste.');

let dir: string;
let media: string;
let projectFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  // Caminho com espaços, acentos e caracteres especiais; vídeo abaixo de Full HD.
  dir = await mkdtemp(path.join(tmpdir(), 'claro e2e ç&#-'));
  media = path.join(dir, 'meu vídeo (teste) #1.mp4');
  projectFile = path.join(dir, 'projeto editado.clarocut');
  const gen = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=640x360:rate=25:duration=4',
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
      media,
    ],
    { shell: false },
  );
  if (gen.status !== 0) throw new Error(gen.stderr.toString());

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
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { title?: string };
        return {
          canceled: false,
          filePaths: [options.title === 'Abrir projeto' ? paths.projectFile : paths.media],
        };
      }) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: paths.projectFile,
      })) as unknown as typeof dialog.showSaveDialog;
    },
    { media, projectFile },
  );
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  // Destrói as janelas antes de fechar: um teste que falhe com o projeto alterado
  // não deve travar o encerramento no diálogo de "alterações não salvas".
  await app?.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
  );
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

const clips = () => page.getByTestId('clip');
const notice = () => page.getByTestId('notice');
const videoState = () =>
  page.getByTestId('preview-video').evaluate((v: HTMLVideoElement) => ({
    paused: v.paused,
    currentTime: v.currentTime,
    readyState: v.readyState,
    width: v.videoWidth,
    hidden: v.classList.contains('hidden'),
    error: v.error?.code ?? null,
  }));
const playheadPx = () =>
  page.getByTestId('playhead').evaluate((el: HTMLElement) => parseFloat(el.dataset.x ?? 'NaN'));
const clipBox = async (i: number) => {
  const style = await clips()
    .nth(i)
    .evaluate((el: HTMLElement) => ({
      left: parseFloat(el.style.left),
      width: parseFloat(el.style.width),
    }));
  return { startS: style.left / PX_PER_SECOND, durS: style.width / PX_PER_SECOND };
};
async function drag(locator: ReturnType<Page['locator']>, dx: number, yOffset = 0.5) {
  const box = (await locator.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height * yOffset;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 5 });
  await page.mouse.move(x + dx, y, { steps: 5 });
  await page.mouse.up();
}

test('importar → visualizar → editar → salvar → reabrir', async () => {
  const hashBefore = await sha256(media);

  // Renderer isolado e canal de prévia restrito.
  expect(
    await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require),
  ).toBe('undefined');
  expect(
    await page.evaluate(() => window.claro.resolveMediaUrl('C:\\Windows\\win.ini')),
  ).toMatchObject({ ok: false, error: { code: 'MEDIA_NOT_GRANTED' } });

  // 1–2. Criar projeto, importar e inserir.
  await page
    .getByRole('toolbar', { name: 'Ações do projeto' })
    .getByRole('button', { name: 'Novo projeto' })
    .click();
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(notice()).toContainText('importada');
  await expect(page.getByText('640×360')).toBeVisible();
  await page.getByRole('button', { name: /Inserir .* no fim da faixa/ }).click();
  await expect(clips()).toHaveCount(1);

  // 3. Primeiro quadro visível no monitor (via claro-media://).
  await expect.poll(async () => (await videoState()).width, { timeout: 15_000 }).toBe(640);
  const first = await videoState();
  expect(first.hidden).toBe(false);
  expect(first.error).toBeNull();
  expect(await page.getByTestId('preview-video').evaluate((v: HTMLVideoElement) => v.src)).toMatch(
    /^claro-media:\/\/media\/[0-9a-f]{32}$/,
  );

  // 4. Reproduzir: tempo avança e playhead acompanha o vídeo; pausar mantém a posição.
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(1200);
  const playing = await videoState();
  expect(playing.paused).toBe(false);
  expect(playing.currentTime).toBeGreaterThan(0.5);
  const px = await playheadPx();
  const v = await videoState();
  // Tolerância documentada: 2 quadros de 25 fps + 1 frame de animação (~100 ms).
  expect(Math.abs(px / PX_PER_SECOND - v.currentTime)).toBeLessThan(0.1);
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  const paused = await videoState();
  expect(paused.paused).toBe(true);
  const tc = await page.getByTestId('timecode').textContent();
  await page.waitForTimeout(400);
  expect(await page.getByTestId('timecode').textContent()).toBe(tc);

  // 5. Navegar: clique na régua em 2 s.
  const ruler = page.getByTestId('ruler');
  const rbox = (await ruler.boundingBox())!;
  await page.mouse.click(rbox.x + 2 * PX_PER_SECOND, rbox.y + rbox.height / 2);
  await expect(page.getByTestId('timecode')).toHaveText('00:00:02:00');
  await expect.poll(async () => (await videoState()).currentTime).toBeGreaterThan(1.99);
  expect((await videoState()).currentTime).toBeLessThan(2.05);
  // Seta direita avança 1 quadro do projeto (30 fps).
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('timecode')).toHaveText('00:00:02:01');
  await page.keyboard.press('ArrowLeft');

  // 6–7. Selecionar e dividir no playhead.
  await clips()
    .first()
    .click({ position: { x: 20, y: 30 } });
  await expect(clips().first()).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('split').click();
  await expect(clips()).toHaveCount(2);
  expect((await clipBox(0)).durS).toBeCloseTo(2, 3);
  expect((await clipBox(1)).startS).toBeCloseTo(2, 3);

  // 8. Mover a segunda parte +1 s (lacuna intencional).
  await drag(clips().nth(1), PX_PER_SECOND);
  await expect.poll(async () => (await clipBox(1)).startS).toBeCloseTo(3, 1);
  const rightDur = (await clipBox(1)).durS;

  // 9. Aparar fim −0,5 s e início +0,5 s.
  await drag(clips().nth(1).getByTestId('trim-end'), -PX_PER_SECOND / 2);
  await expect.poll(async () => (await clipBox(1)).durS).toBeCloseTo(rightDur - 0.5, 1);
  await drag(clips().nth(1).getByTestId('trim-start'), PX_PER_SECOND / 2);
  await expect.poll(async () => (await clipBox(1)).startS).toBeCloseTo(3.5, 1);
  const edited = await clipBox(1);

  // Sobreposição (CARTA 005.1, D-054): soltar sobre a primeira parte cria uma nova faixa,
  // mantém o instante pretendido e não mexe na primeira parte; desfazer reverte tudo.
  const rightId = await clips().nth(1).getAttribute('data-clip-id');
  const leftStyle = () =>
    page
      .getByTestId('track-Vídeo 1')
      .getByTestId('clip')
      .first()
      .evaluate((el: HTMLElement) => `${el.style.left}|${el.style.width}`);
  const leftBefore = await leftStyle();
  await drag(clips().nth(1), -PX_PER_SECOND * 2.5);
  await expect(page.getByTestId('track-Vídeo 2').getByTestId('clip')).toHaveAttribute(
    'data-clip-id',
    rightId!,
  );
  expect(await leftStyle()).toBe(leftBefore);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('track-Vídeo 2')).toHaveCount(0);
  expect(await clipBox(1)).toEqual(edited);

  // 10. Desfazer (Ctrl+Z) volta o aparo de início; refazer (botão) reaplica.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await clipBox(1)).startS).toBeCloseTo(3, 1);
  await page.getByTestId('redo').click();
  await expect.poll(async () => (await clipBox(1)).startS).toBeCloseTo(3.5, 1);
  await expect(page.getByTestId('project-title')).toContainText('alterado');

  // 11. Salvar, fechar e reabrir.
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(notice()).toContainText('Projeto salvo');
  await expect(page.getByTestId('project-title')).not.toContainText('alterado');
  const saved = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(saved.schemaVersion).toBe(7);
  expect(saved.clips).toHaveLength(2);
  const assetDur = saved.assets[0].durationUs as number;
  const [left, right] = [...saved.clips].sort(
    (a: { timelineStartUs: number }, b: { timelineStartUs: number }) =>
      a.timelineStartUs - b.timelineStartUs,
  );
  expect(left).toMatchObject({ timelineStartUs: 0, sourceInUs: 0, sourceOutUs: 2 * S });
  expect(Math.abs(right.timelineStartUs - 3.5 * S)).toBeLessThanOrEqual(34_000);
  expect(right.sourceInUs - 2 * S).toBe(right.timelineStartUs - 3 * S);
  expect(Math.abs(right.sourceOutUs - (assetDur - 0.5 * S))).toBeLessThanOrEqual(34_000);

  await page.getByRole('button', { name: 'Fechar' }).click();
  await expect(page.getByTestId('home')).toBeVisible();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(notice()).toContainText('aberto');
  await expect(clips()).toHaveCount(2);
  expect(await clipBox(1)).toEqual(edited);
  await expect(page.getByTestId('timecode')).toHaveText('00:00:00:00');
  await expect.poll(async () => (await videoState()).width, { timeout: 15_000 }).toBe(640);

  await page.screenshot({ path: 'test-results/editing-flow.png' });

  // 12. Reprodução atravessa fim de clipe → lacuna (preto) → próximo clipe → para no fim.
  const rb = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(rb.x + 1.5 * PX_PER_SECOND, rb.y + rb.height / 2);
  await page.getByTestId('play-toggle').click();
  await expect
    .poll(async () => (await videoState()).hidden, { timeout: 5_000, intervals: [50] })
    .toBe(true);
  // Na lacuna o vídeo fica pausado: não segue além do ponto de saída editado (2 s).
  const inGap = await videoState();
  expect(inGap.paused).toBe(true);
  expect(inGap.currentTime).toBeLessThanOrEqual(2.0 + 0.045);
  await expect
    .poll(async () => (await videoState()).hidden, { timeout: 5_000, intervals: [50] })
    .toBe(false);
  const inSecond = await videoState();
  expect(inSecond.currentTime).toBeGreaterThanOrEqual(2.4); // mídia retoma no novo ponto de entrada
  await expect(page.getByTestId('play-toggle')).toHaveAttribute('aria-label', 'Reproduzir', {
    timeout: 5_000,
  });
  await expect(page.getByTestId('timecode')).toHaveText('00:00:04:15');
  await expect(page.getByText('Fim da sequência.')).toBeVisible();

  // Mídia original intacta.
  expect(await sha256(media)).toBe(hashBefore);
});

test('codec incompatível e mídia ausente geram erro claro sem travar (CA-002-11)', async () => {
  // MPEG-4 Part 2 em AVI: o FFprobe lê, o Chromium do Electron não decodifica.
  const avi = path.join(dir, 'incompatível.avi');
  const otherProject = path.join(dir, 'ausente.clarocut');
  const gen = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=25:duration=2',
      '-c:v',
      'mpeg4',
      avi,
    ],
    { shell: false },
  );
  if (gen.status !== 0) throw new Error(gen.stderr.toString());
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { title?: string };
        return {
          canceled: false,
          filePaths: [options.title === 'Abrir projeto' ? paths.project : paths.media],
        };
      }) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: paths.project,
      })) as unknown as typeof dialog.showSaveDialog;
    },
    { media: avi, project: otherProject },
  );

  await page
    .getByRole('toolbar', { name: 'Ações do projeto' })
    .getByRole('button', { name: 'Novo projeto' })
    .click();
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(notice()).toContainText('importada');
  await page.getByRole('button', { name: /Inserir .* no fim da faixa/ }).click();
  await expect(page.getByRole('alert')).toContainText('não suporta o vídeo', {
    timeout: 15_000,
  });
  // A interface segue responsiva: editar continua possível.
  await clips()
    .first()
    .click({ position: { x: 20, y: 30 } });
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(notice()).toContainText('Projeto salvo');

  // Mídia some do disco: reabrir mantém o clipe e sinaliza ausência.
  await rm(avi);
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(notice()).toContainText('ausente');
  await expect(clips()).toHaveCount(1);
  await expect(clips().first()).toHaveClass(/unavailable/);
  await expect(page.getByText('Mídia ausente neste trecho.')).toBeVisible();
  // Mídia ausente não pode ser inserida; a biblioteca oferece religação (CARTA 004).
  await expect(page.getByRole('button', { name: /Inserir .* no fim da faixa/ })).toHaveCount(0);
  await expect(page.getByTestId('relink')).toBeVisible();
});
