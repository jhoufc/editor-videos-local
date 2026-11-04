/**
 * Protocolo `claro-media://media/<token>` para a prévia (D-017).
 * - Só GET; só tokens emitidos por MediaAccess; nada de caminhos na URL.
 * - Suporta Range (206) para seek do <video>; 416 para intervalos inválidos.
 * - Leitura somente; o arquivo original nunca é aberto para escrita.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { MEDIA_EXTENSIONS } from '../shared/ipc';
import { hasExtension } from './files';
import type { MediaAccess } from './media-access';

export const MEDIA_SCHEME = 'claro-media';
export const MEDIA_HOST = 'media';
export const THUMB_HOST = 'thumb';
const TOKEN_RE = /^[0-9a-f]{32}$/;
const THUMB_KEY_RE = /^[0-9a-f]{64}$/;

/** Fonte das miniaturas prontas (ThumbnailService). */
export interface ThumbnailFiles {
  fileForKey(key: string): string | undefined;
}

export function thumbUrlForKey(key: string): string {
  return `${MEDIA_SCHEME}://${THUMB_HOST}/${key}`;
}

const CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export function mediaUrlForToken(token: string): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${token}`;
}

export interface ByteRange {
  start: number;
  end: number; // inclusivo
}

/**
 * Interpreta um cabeçalho Range de intervalo único em bytes.
 * Retorna null sem cabeçalho, 'invalid' quando não satisfazível.
 */
export function parseRange(header: string | null, size: number): ByteRange | null | 'invalid' {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return 'invalid';
  if (size === 0) return 'invalid';
  if (match[1] === '') {
    // Sufixo: últimos N bytes.
    const suffix = Number(match[2]);
    if (suffix === 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (!Number.isSafeInteger(start) || start >= size || end < start) return 'invalid';
  return { start, end };
}

const textResponse = (status: number, body: string) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/** Trata uma requisição do protocolo. Testável sem Electron (Request/Response nativos). */
export interface MediaProtocolOptions {
  /**
   * Origens da própria página do app que podem ler a mídia com CORS (necessário para
   * o grafo Web Audio da mixagem, D-037). Qualquer outra origem não recebe
   * Access-Control-Allow-Origin.
   */
  allowedOrigins?: readonly string[];
}

export async function handleMediaRequest(
  request: Request,
  access: MediaAccess,
  thumbs?: ThumbnailFiles,
  options: MediaProtocolOptions = {},
): Promise<Response> {
  if (request.method !== 'GET') return textResponse(405, 'Método não permitido.');
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return textResponse(400, 'URL inválida.');
  }
  const token = url.pathname.replace(/^\//, '');
  if (url.protocol === `${MEDIA_SCHEME}:` && url.hostname === THUMB_HOST) {
    return handleThumbRequest(url, token, thumbs);
  }
  if (
    url.protocol !== `${MEDIA_SCHEME}:` ||
    url.hostname !== MEDIA_HOST ||
    url.search !== '' ||
    !TOKEN_RE.test(token)
  ) {
    return textResponse(400, 'Recurso de mídia inválido.');
  }
  const filePath = access.pathForToken(token);
  if (!filePath || !hasExtension(filePath, MEDIA_EXTENSIONS)) {
    return textResponse(403, 'Mídia não autorizada.');
  }
  let size: number;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return textResponse(404, 'Mídia não encontrada.');
    size = info.size;
  } catch {
    return textResponse(404, 'Mídia não encontrada.');
  }

  const ext = path.extname(filePath).slice(1).toLowerCase();
  const headers = new Headers({
    'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const origin = request.headers.get('Origin');
  if (origin !== null && options.allowedOrigins?.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  const range = parseRange(request.headers.get('Range'), size);
  if (range === 'invalid') {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers.set('Content-Length', String(size === 0 ? 0 : end - start + 1));
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  if (size === 0) return new Response(null, { status: 200, headers });

  const stream = createReadStream(filePath, { start, end, flags: 'r' });
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: range ? 206 : 200,
    headers,
  });
}

/** Miniatura gerada nesta sessão: só chaves emitidas pelo serviço, só JPEG do cache. */
async function handleThumbRequest(
  url: URL,
  key: string,
  thumbs: ThumbnailFiles | undefined,
): Promise<Response> {
  if (url.search !== '' || !THUMB_KEY_RE.test(key)) {
    return textResponse(400, 'Miniatura inválida.');
  }
  const file = thumbs?.fileForKey(key);
  if (!file) return textResponse(404, 'Miniatura não encontrada.');
  try {
    const info = await stat(file);
    if (!info.isFile()) return textResponse(404, 'Miniatura não encontrada.');
    const stream = createReadStream(file, { flags: 'r' });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(info.size),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return textResponse(404, 'Miniatura não encontrada.');
  }
}
