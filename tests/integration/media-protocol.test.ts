import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MediaAccess } from '../../src/main/media-access';
import { handleMediaRequest, mediaUrlForToken, parseRange } from '../../src/main/media-protocol';

let dir: string;
let media: string;
const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro proto ç&#-'));
  media = path.join(dir, 'vídeo com espaço & acentos.mp4');
  await writeFile(media, bytes);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(url, { method, headers });

describe('parseRange', () => {
  it.each([
    [null, null],
    ['bytes=0-99', { start: 0, end: 99 }],
    ['bytes=900-', { start: 900, end: 999 }],
    ['bytes=-100', { start: 900, end: 999 }],
    ['bytes=990-5000', { start: 990, end: 999 }],
    ['bytes=1000-', 'invalid'],
    ['bytes=50-10', 'invalid'],
    ['bytes=-', 'invalid'],
    ['bytes=0-1,5-6', 'invalid'],
    ['items=0-1', 'invalid'],
  ])('%s', (header, expected) => {
    expect(parseRange(header, 1000)).toEqual(expected);
  });
});

describe('protocolo claro-media (CA-002-10)', () => {
  it('serve mídia autorizada inteira e por intervalo (seek)', async () => {
    const access = new MediaAccess();
    const url = mediaUrlForToken(access.grant(media));
    expect(url).not.toContain('vídeo');

    const full = await handleMediaRequest(get(url), access);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes);

    const part = await handleMediaRequest(get(url, { Range: 'bytes=100-199' }), access);
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(part.headers.get('content-length')).toBe('100');
    expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(100, 200));

    const bad = await handleMediaRequest(get(url, { Range: 'bytes=5000-' }), access);
    expect(bad.status).toBe(416);
  });

  it.each([
    ['token desconhecido', `claro-media://media/${'a'.repeat(32)}`, 403],
    ['token malformado', 'claro-media://media/../../etc/passwd', 400],
    ['caminho no lugar do token', 'claro-media://media/C:/Windows/win.ini', 400],
    ['host diferente', `claro-media://outro/${'a'.repeat(32)}`, 400],
    ['query string', `claro-media://media/${'a'.repeat(32)}?p=1`, 400],
    ['outro esquema', `file:///C:/Windows/win.ini`, 400],
  ])('bloqueia %s', async (_label, url, status) => {
    const res = await handleMediaRequest(get(url), new MediaAccess());
    expect(res.status).toBe(status);
  });

  it('rejeita métodos de escrita', async () => {
    const access = new MediaAccess();
    const url = mediaUrlForToken(access.grant(media));
    for (const method of ['POST', 'PUT', 'DELETE']) {
      expect((await handleMediaRequest(get(url, {}, method), access)).status).toBe(405);
    }
  });

  it('arquivo removido após autorização responde 404', async () => {
    const access = new MediaAccess();
    const gone = path.join(dir, 'sumiu.mp4');
    const url = mediaUrlForToken(access.grant(gone));
    expect((await handleMediaRequest(get(url), access)).status).toBe(404);
  });

  it('extensão não suportada não é servida mesmo se concedida', async () => {
    const access = new MediaAccess();
    const secret = path.join(dir, 'segredo.txt');
    await writeFile(secret, 'x');
    const url = mediaUrlForToken(access.grant(secret));
    expect((await handleMediaRequest(get(url), access)).status).toBe(403);
  });

  it('leituras não alteram o arquivo original (CA-011)', async () => {
    const access = new MediaAccess();
    const url = mediaUrlForToken(access.grant(media));
    const before = createHash('sha256')
      .update(await readFile(media))
      .digest('hex');
    await (await handleMediaRequest(get(url, { Range: 'bytes=0-' }), access)).arrayBuffer();
    expect(
      createHash('sha256')
        .update(await readFile(media))
        .digest('hex'),
    ).toBe(before);
  });

  it('tokens são estáveis por caminho e distintos entre caminhos', () => {
    const access = new MediaAccess('win32');
    const a = access.grant('C:\\x\\a.mp4');
    expect(access.grant('c:\\X\\A.mp4')).toBe(a);
    expect(access.grant('C:\\x\\b.mp4')).not.toBe(a);
    expect(access.tokenFor('C:\\x\\nao.mp4')).toBeUndefined();
  });
});

describe('CORS restrito à origem do app (D-037)', () => {
  it('ecoa só origens permitidas; demais origens não recebem a liberação', async () => {
    const access = new MediaAccess();
    const url = mediaUrlForToken(access.grant(media));
    const opts = { allowedOrigins: ['null', 'http://localhost:5173'] };
    const appReq = await handleMediaRequest(get(url, { Origin: 'null' }), access, undefined, opts);
    expect(appReq.headers.get('access-control-allow-origin')).toBe('null');
    expect(appReq.headers.get('vary')).toBe('Origin');
    const other = await handleMediaRequest(
      get(url, { Origin: 'https://evil.example' }),
      access,
      undefined,
      opts,
    );
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const none = await handleMediaRequest(get(url), access, undefined, opts);
    expect(none.headers.get('access-control-allow-origin')).toBeNull();
    // Sem token válido continua 403, mesmo vindo da origem do app.
    const forged = await handleMediaRequest(
      get(`claro-media://media/${'f'.repeat(32)}`, { Origin: 'null' }),
      access,
      undefined,
      opts,
    );
    expect(forged.status).toBe(403);
  });
});
