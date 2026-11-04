/**
 * CARTA 004 no app Electron real: velocidade, áudio de vídeo encoberto, mixagem com
 * proteção de pico, sincronização, interrupções entre cortes, religação e segurança.
 * Evidência de áudio = AnalyserNode do grafo de mixagem (não estado de controles).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFile, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  clipsIn,
  close,
  dragAsset,
  ffmpegAvailable,
  gen,
  launch,
  monitorColor,
  newProjectWithTracks,
  playFor,
  seek,
  setDialogs,
  sha256,
  widthS,
} from './helpers';

test.skip(!ffmpegAvailable, 'FFmpeg indisponível para gerar mídia de teste.');
test.describe.configure({ mode: 'serial' });

let dir: string;
let narr: string; // vídeo vermelho + tom 440 Hz (amplitude 0,5)
let over: string; // vídeo azul + tom 660 Hz (amplitude 0,5)
let loud1: string; // áudio 330 Hz, amplitude 0,9
let loud2: string; // áudio 550 Hz, amplitude 0,9
let shortClip: string; // vídeo de 1 s (substituto incompatível)
let projectFile: string;
let app: ElectronApplication;
let page: Page;
const AUDIBLE = 0.05;
const SILENT = 0.002;

test.beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro áudio ç&#-'));
  narr = path.join(dir, 'narração (A).mp4');
  over = path.join(dir, 'sobreposição #B.mp4');
  loud1 = path.join(dir, 'forte 1.wav');
  loud2 = path.join(dir, 'forte 2.wav');
  shortClip = path.join(dir, 'curto.mp4');
  projectFile = path.join(dir, 'audio.clarocut');
  const video = (color: string, freq: number, out: string, d = 4) =>
    gen([
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=320x240:r=25:d=${d}`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.5*sin(2*PI*${freq}*t):s=48000:d=${d}`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      out,
    ]);
  video('red', 440, narr);
  video('blue', 660, over);
  video('green', 440, shortClip, 1);
  gen(['-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*330*t):s=48000:d=4', loud1]);
  gen(['-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*550*t):s=48000:d=4', loud2]);
  ({ app, page } = await launch({ media: [narr, over, loud1, loud2], project: projectFile }));
});

test.afterAll(async () => {
  await close(app);
  await rm(dir, { recursive: true, force: true });
});

test('áudio encoberto, mute, volume e proteção de pico (CA-004-06/07/08/09)', async () => {
  const hashes = [await sha256(narr), await sha256(over)];
  await newProjectWithTracks(page);
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Importar…' }).click();
    await expect(page.getByTestId('notice')).toContainText('importada');
  }
  await dragAsset(page, 'narração', 'Vídeo 1', 0);
  await dragAsset(page, 'sobreposição', 'Vídeo 2', 0);
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(1);
  await expect(clipsIn(page, 'Vídeo 2')).toHaveCount(1);

  // Imagem: camada superior (azul). Som: as duas fontes.
  await seek(page, 1);
  expect(await monitorColor(page)).toBe('blue');
  const both = await playFor(page, 0.5, 1500);
  expect(both.tracks['Vídeo 1']).toBeGreaterThan(AUDIBLE); // A encoberto continua audível
  expect(both.tracks['Vídeo 2']).toBeGreaterThan(AUDIBLE);
  expect(both.postHold).toBeGreaterThan(AUDIBLE);

  // Sem duplicação: <video> mudo e uma única voz por mídia.
  const routing = await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!;
    const voices = [...document.querySelectorAll<HTMLAudioElement>('audio')].map(
      (a) => a.dataset.src,
    );
    return { muted: video.muted, voices };
  });
  expect(routing.muted).toBe(true);
  const narrUrl = routing.voices.filter(Boolean);
  expect(new Set(narrUrl).size).toBe(narrUrl.length); // nenhuma URL tocada por duas vozes

  // Mute efetivo em Vídeo 1; desfazer o reativa.
  await page.getByTestId('mute-Vídeo 1').click();
  await expect(page.getByTestId('mute-Vídeo 1')).toHaveAttribute('aria-pressed', 'true');
  const muted = await playFor(page, 0.5, 1000);
  expect(muted.tracks['Vídeo 1']).toBeLessThan(SILENT);
  expect(muted.tracks['Vídeo 2']).toBeGreaterThan(AUDIBLE);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('mute-Vídeo 1')).toHaveAttribute('aria-pressed', 'false');

  // Volume de Vídeo 2 em 50%: pico da faixa cai pela metade (ganho linear).
  const full = both.tracks['Vídeo 2']!;
  await page.getByTestId('volume-Vídeo 2').fill('0.5');
  await page.getByTestId('volume-Vídeo 2').blur();
  await expect(page.getByTestId('volume-value-Vídeo 2')).toHaveText('50%');
  const half = await playFor(page, 0.5, 1000);
  const ratio = half.tracks['Vídeo 2']! / full;
  console.log(`[medição] volume 50%: razão de pico ${ratio.toFixed(3)}`);
  expect(ratio).toBeGreaterThan(0.4);
  expect(ratio).toBeLessThan(0.6);

  // Fonte única abaixo do limiar: o limitador não reduz (sem atenuação mascarando).
  await page.getByTestId('mute-Vídeo 2').click();
  const single = await playFor(page, 0.5, 1000);
  console.log(
    `[medição] 1 fonte: pré ${single.pre.toFixed(3)} pós ${single.post.toFixed(3)} (retidos ${single.preHold.toFixed(3)}/${single.postHold.toFixed(3)}) redução ${single.minReductionDb.toFixed(2)} dB`,
  );
  expect(single.minReductionDb).toBeGreaterThan(-0.5);
  // Abaixo do limiar a saída é igual à entrada: nem atenua, nem normaliza (makeup anulado).
  // Leituras simultâneas em regime (os picos retidos vêm de janelas de 43 ms lidas a
  // cada ~60 ms e defasadas pelo atraso do limitador; sob carga podem divergir).
  expect(single.post / single.pre).toBeGreaterThan(0.95);
  expect(single.post / single.pre).toBeLessThan(1.05);
  await page.getByTestId('mute-Vídeo 2').click();

  // Três/quatro fontes fortes: a soma passa de 0 dBFS, a saída não.
  await dragAsset(page, 'forte 1', 'Áudio 1', 0);
  await dragAsset(page, 'forte 2', 'Áudio 2', 0);
  await expect(clipsIn(page, 'Áudio 2')).toHaveCount(1);
  const loud = await playFor(page, 0.5, 1500);
  console.log(
    `[medição] 4 fontes: pré ${loud.preHold.toFixed(3)} pós ${loud.postHold.toFixed(3)} redução ${loud.minReductionDb.toFixed(2)} dB`,
  );
  expect(loud.preHold).toBeGreaterThan(1); // sem proteção haveria clipping
  expect(loud.postHold).toBeLessThan(1); // saída final abaixo de 0 dBFS
  expect(loud.minReductionDb).toBeLessThan(-1);
  await expect(page.locator('.meter-clip')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/audio-mix.png' });
  for (const name of ['Vídeo 1', 'Vídeo 2', 'Áudio 1', 'Áudio 2']) {
    expect(loud.tracks[name]).toBeGreaterThan(AUDIBLE); // fontes simultâneas audíveis
  }
  expect([await sha256(narr), await sha256(over)]).toEqual(hashes);
});

test('velocidade: duração, histórico, reprodução e sincronia (CA-004-01..05, 10)', async () => {
  // Deixa só a narração (Vídeo 1) audível para medir sua voz.
  for (const name of ['Vídeo 2', 'Áudio 1', 'Áudio 2'])
    await page.getByTestId(`mute-${name}`).click();
  const clip = clipsIn(page, 'Vídeo 1').first();
  expect(await widthS(clip)).toBeCloseTo(4, 2);
  await clip.click({ position: { x: 30, y: 12 } });
  await page.getByTestId('speed-select').selectOption('2');
  await expect(clip.getByTestId('clip-speed')).toHaveText('2x');
  expect(await widthS(clip)).toBeCloseTo(2, 2); // 4 s de origem a 2x = 2 s
  await page.keyboard.press('Control+z');
  await expect(clip.getByTestId('clip-speed')).toHaveCount(0);
  expect(await widthS(clip)).toBeCloseTo(4, 2);
  await page.keyboard.press('Control+y');
  expect(await widthS(clip)).toBeCloseTo(2, 2);

  // Vídeo 2 (azul) cobre 0–4 s; mutar não muda a imagem. Esconde-o para ver o vídeo acelerado.
  await page
    .getByTestId('track-Vídeo 2')
    .getByTestId('clip')
    .first()
    .click({ position: { x: 30, y: 12 } });
  await page.keyboard.press('Delete');

  // Seek parado: mídia em 2 × tempo da timeline.
  await seek(page, 0.5);
  const still = await page
    .getByTestId('preview-video')
    .evaluate((v: HTMLVideoElement) => v.currentTime);
  expect(Math.abs(still - 1.0)).toBeLessThan(0.06);
  // Reprodução: amostras de desvio da voz e do vídeo em relação ao relógio da sequência.
  await seek(page, 0);
  await page.getByTestId('play-toggle').click();
  const samples = await page.evaluate(async () => {
    const out: { t: number; video: number; voice: number; rate: number }[] = [];
    const ph = document.querySelector<HTMLElement>('[data-testid=playhead]')!;
    const v = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!;
    const a = document.querySelector<HTMLAudioElement>('[data-testid="audio-out-Vídeo 1"]')!;
    const start = performance.now();
    while (performance.now() - start < 1800) {
      await new Promise((r) => setTimeout(r, 40));
      out.push({
        t: parseFloat(ph.dataset.x!) / 80,
        video: v.currentTime,
        voice: a.currentTime,
        rate: a.playbackRate,
      });
    }
    return out;
  });
  const active = samples.filter((s) => s.t > 0.25 && s.t < 1.9);
  const voiceDrift = active.map((s) => Math.abs(s.voice - 2 * s.t));
  const videoDrift = active.map((s) => Math.abs(s.video - 2 * s.t));
  const maxVoice = Math.max(...voiceDrift);
  const p95 = voiceDrift.sort((x, y) => x - y)[Math.floor(voiceDrift.length * 0.95)]!;
  console.log(
    `[medição] 2x: ${active.length} amostras; desvio voz máx ${(maxVoice * 1000).toFixed(0)} ms (p95 ${(p95 * 1000).toFixed(0)} ms); vídeo máx ${(Math.max(...videoDrift) * 1000).toFixed(0)} ms (em tempo de mídia)`,
  );
  expect(active.length).toBeGreaterThan(10);
  expect(maxVoice).toBeLessThan(0.25); // tempo de mídia a 2x (≤ 125 ms de sequência)
  expect(Math.max(...videoDrift)).toBeLessThan(0.2);
  expect(active.every((s) => Math.abs(s.rate / 2 - 1) <= 0.041)).toBe(true);
  // Fim do clipe acelerado em 2 s: nada de áudio além do ponto de saída.
  await expect(page.getByTestId('play-toggle')).toHaveAttribute('aria-label', 'Reproduzir', {
    timeout: 5000,
  });
  const ended = await page.evaluate(() => {
    const a = document.querySelector<HTMLAudioElement>('[data-testid="audio-out-Vídeo 1"]')!;
    return { paused: a.paused, time: a.currentTime };
  });
  expect(ended.paused).toBe(true);
  expect(ended.time).toBeLessThanOrEqual(4.0 + 0.1);

  // Após seek durante a reprodução, o desvio volta ao limite.
  await seek(page, 0.2);
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(300);
  await seek(page, 1.0); // seek com reprodução em andamento pausa e reposiciona
  await page.getByTestId('play-toggle').click();
  await page.waitForTimeout(400);
  const afterSeek = await page.evaluate(() => {
    const ph = document.querySelector<HTMLElement>('[data-testid=playhead]')!;
    const a = document.querySelector<HTMLAudioElement>('[data-testid="audio-out-Vídeo 1"]')!;
    return { t: parseFloat(ph.dataset.x!) / 80, voice: a.currentTime };
  });
  await page.keyboard.press('Space');
  console.log(
    `[medição] após seek: desvio ${(Math.abs(afterSeek.voice - 2 * afterSeek.t) * 1000).toFixed(0)} ms (mídia)`,
  );
  expect(Math.abs(afterSeek.voice - 2 * afterSeek.t)).toBeLessThan(0.25);

  // Persistência de velocidade, volume e mute (CA-004-12).
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('notice')).toContainText('Projeto salvo');
  const saved = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(saved.schemaVersion).toBe(2);
  expect(saved.clips.find((c: { speed: number }) => c.speed === 2)).toBeTruthy();
  const v2 = saved.tracks.find((t: { name: string }) => t.name === 'Vídeo 2');
  expect(v2).toMatchObject({ volume: 0.5, muted: true });
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(page.getByTestId('notice')).toContainText('aberto');
  await expect(clipsIn(page, 'Vídeo 1').first().getByTestId('clip-speed')).toHaveText('2x');
  await expect(page.getByTestId('volume-value-Vídeo 2')).toHaveText('50%');
  await expect(page.getByTestId('mute-Vídeo 2')).toHaveAttribute('aria-pressed', 'true');
});

test('preservação de tom do mecanismo adotado (preservesPitch) — validação', async () => {
  // Mede a frequência dominante de um tom de 330 Hz tocado a 2x com e sem preservesPitch,
  // no mesmo Chromium do app, via URL claro-media autorizada.
  const result = await page.evaluate(async (file) => {
    const res = await window.claro.resolveMediaUrl(file);
    if (!res.ok) throw new Error(res.error.message);
    const measure = async (preserve: boolean) => {
      const ctx = new AudioContext();
      const el = new Audio();
      el.crossOrigin = 'anonymous';
      el.src = res.value.url;
      el.preservesPitch = preserve;
      el.playbackRate = 2;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 8192;
      ctx.createMediaElementSource(el).connect(analyser);
      await el.play();
      await new Promise((r) => setTimeout(r, 700));
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      el.pause();
      await ctx.close();
      let best = 0;
      for (let i = 1; i < bins.length; i++) if (bins[i]! > bins[best]!) best = i;
      return (best * ctx.sampleRate) / analyser.fftSize;
    };
    return { preserved: await measure(true), raw: await measure(false) };
  }, loud1);
  console.log(
    `[medição] tom 330 Hz a 2x: com preservesPitch ${result.preserved.toFixed(0)} Hz; sem ${result.raw.toFixed(0)} Hz`,
  );
  expect(Math.abs(result.preserved - 330)).toBeLessThan(20);
  expect(Math.abs(result.raw - 660)).toBeLessThan(25);
});

test('interrupções entre cortes (T11) — medição', async () => {
  // Sequência: narração dividida (mesma mídia, consecutiva) + outra mídia em seguida.
  await newProjectWithTracks(page);
  await setDialogs(app, { media: [narr, over], project: projectFile });
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Importar…' }).click();
    await expect(page.getByTestId('notice')).toContainText('importada');
  }
  await dragAsset(page, 'narração', 'Vídeo 1', 0);
  await dragAsset(page, 'sobreposição', 'Vídeo 1', 4);
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(2);
  await clipsIn(page, 'Vídeo 1')
    .first()
    .click({ position: { x: 30, y: 12 } });
  await seek(page, 2);
  await page.getByTestId('split').click();
  await expect(clipsIn(page, 'Vídeo 1')).toHaveCount(3);
  await seek(page, 1.3);
  await page.getByTestId('play-toggle').click();
  const stalls = await page.evaluate(async () => {
    const ph = document.querySelector<HTMLElement>('[data-testid=playhead]')!;
    const pts: { wall: number; t: number }[] = [];
    const start = performance.now();
    while (performance.now() - start < 3400) {
      await new Promise((r) => requestAnimationFrame(r));
      pts.push({ wall: performance.now(), t: parseFloat(ph.dataset.x!) / 80 });
    }
    // Maior atraso acumulado do relógio da sequência em torno de cada corte.
    const lagAround = (cut: number) => {
      const before = pts.filter((p) => p.t < cut - 0.15).at(-1);
      const after = pts.find((p) => p.t >= cut + 0.3);
      if (!before || !after) return null;
      return (after.wall - before.wall) / 1000 - (after.t - before.t);
    };
    return { sameMedia: lagAround(2), otherMedia: lagAround(4) };
  });
  await page.keyboard.press('Space');
  console.log(
    `[medição] atraso no corte: mesma mídia ${((stalls.sameMedia ?? NaN) * 1000).toFixed(0)} ms; outra mídia ${((stalls.otherMedia ?? NaN) * 1000).toFixed(0)} ms`,
  );
  expect(stalls.sameMedia).not.toBeNull();
  expect(stalls.otherMedia).not.toBeNull();
  expect(stalls.sameMedia!).toBeLessThan(0.5);
  expect(stalls.otherMedia!).toBeLessThan(0.5);
});

test('religação de mídia ausente e segurança (CA-004-11, CA-004-15)', async () => {
  // Projeto que usa uma cópia; a cópia some; religar com substituto curto (rejeitado) e válido.
  const copy = path.join(dir, 'cópia da narração.mp4');
  const moved = path.join(dir, 'movida', 'nova narração.mp4');
  await copyFile(narr, copy);
  await setDialogs(app, { media: [copy], relink: [shortClip, moved], project: projectFile });
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('notice')).toContainText('importada');
  await dragAsset(page, 'cópia', 'Vídeo 1', 0);
  await clipsIn(page, 'Vídeo 1')
    .first()
    .click({ position: { x: 30, y: 12 } });
  await page.getByTestId('speed-select').selectOption('0.5'); // usa a mídia inteira (4 s)
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('notice')).toContainText('Projeto salvo');
  await page.getByRole('button', { name: 'Fechar' }).click();
  await rm(path.dirname(moved), { recursive: true, force: true });
  await (await import('node:fs/promises')).mkdir(path.dirname(moved));
  {
    // O Chromium solta o arquivo de forma assíncrona após fechar o projeto (~200–350 ms
    // medidos); no Windows um arquivo aberto não pode ser renomeado.
    const t0 = Date.now();
    for (;;) {
      try {
        await rename(copy, moved);
        break;
      } catch (e) {
        if (Date.now() - t0 > 15000) throw e;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    console.log(`[medição] arquivo liberado ${Date.now() - t0} ms após fechar o projeto`);
  }

  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(page.getByTestId('notice')).toContainText('ausente');
  await expect(clipsIn(page, 'Vídeo 1').first()).toHaveClass(/unavailable/);

  // Substituto de 1 s não cobre o trecho usado (4 s): rejeitado sem mudar o projeto.
  await page.getByTestId('relink').click();
  await expect(page.getByTestId('notice')).toContainText('Não religado');
  await expect(page.getByTestId('relink')).toBeVisible();

  // Substituto válido (outro nome, outra pasta): clipes preservados e reprodução volta.
  await page.getByTestId('relink').click();
  await expect(page.getByTestId('notice')).toContainText('religada');
  await expect(page.getByTestId('relink')).toHaveCount(0);
  await expect(clipsIn(page, 'Vídeo 1').first()).not.toHaveClass(/unavailable/);
  expect(await widthS(clipsIn(page, 'Vídeo 1').first())).toBeCloseTo(8, 2); // 0,5x preservado
  await seek(page, 1);
  expect(await monitorColor(page)).toBe('red');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('notice')).toContainText('Projeto salvo');
  const saved = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(saved.assets[0].path).toBe(moved);
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Abrir…' }).click();
  await expect(page.getByTestId('notice')).toContainText('aberto');
  await expect(page.getByTestId('relink')).toHaveCount(0);

  // Segurança: canais continuam restritos.
  const sec = await page.evaluate(async () => ({
    notGranted: await window.claro.resolveMediaUrl('C:\\Windows\\win.ini'),
    badPurpose: await (window.claro.openMedia as (p: unknown) => Promise<unknown>)('qualquer'),
    thumbs: await window.claro.requestThumbnails({
      path: 'C:\\Windows\\win.ini',
      timesUs: [0],
      ticket: 1,
    }),
  }));
  expect(sec.notGranted).toMatchObject({ ok: false, error: { code: 'MEDIA_NOT_GRANTED' } });
  expect(sec.badPurpose).toMatchObject({ ok: false, error: { code: 'IPC_BAD_ARGS' } });
  expect(sec.thumbs).toMatchObject({ ok: false, error: { code: 'MEDIA_NOT_GRANTED' } });
});

test('áudio não decodificável pela prévia gera aviso, não silêncio mudo (CA-004-14)', async () => {
  const ac3 = path.join(dir, 'trilha ac3.m4a');
  gen(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=3', '-c:a', 'ac3', ac3]);
  await setDialogs(app, { media: [ac3], project: projectFile });
  await newProjectWithTracks(page);
  await page.getByRole('button', { name: 'Importar…' }).click();
  await expect(page.getByTestId('notice')).toContainText('importada'); // FFprobe lê o arquivo
  await dragAsset(page, 'ac3', 'Áudio 1', 0);
  await expect(clipsIn(page, 'Áudio 1')).toHaveCount(1);
  await seek(page, 0.2);
  await page.getByTestId('play-toggle').click();
  const issue = page.getByTestId('audio-issue-Áudio 1');
  await expect(issue).toBeVisible({ timeout: 5000 });
  await expect(issue).toHaveAttribute('aria-label', /não suporta o áudio/);
  await page.keyboard.press('Space');
});
