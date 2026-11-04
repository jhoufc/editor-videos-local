import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access, open, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

export const MAX_PATH_LENGTH = 4096;

/** Chave de comparação de caminhos (Windows não diferencia maiúsculas). */
export function pathKey(filePath: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = path.resolve(filePath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function hasExtension(filePath: string, extensions: readonly string[]): boolean {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return extensions.includes(ext);
}

/** Validação sintática de caminho vindo do renderer (sem tocar o disco). */
export function isSafeAbsolutePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PATH_LENGTH &&
    !value.includes('\0') &&
    path.isAbsolute(value)
  );
}

export type FileAccess = 'ok' | 'missing' | 'permission' | 'not-file';

/** Diagnóstico de leitura de um arquivo (sem abri-lo para escrita). */
export async function checkFileAccess(filePath: string): Promise<FileAccess> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return 'not-file';
    await access(filePath, fsConstants.R_OK);
    return 'ok';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'EACCES' || code === 'EPERM' ? 'permission' : 'missing';
  }
}

export async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/**
 * Escrita atômica: grava em arquivo temporário no mesmo diretório, faz fsync
 * e renomeia por cima do destino. Em falha, o destino anterior permanece intacto.
 */
export async function atomicWriteFile(target: string, content: string): Promise<void> {
  const dir = path.dirname(target);
  const temp = path.join(dir, `.${path.basename(target)}.tmp-${randomBytes(6).toString('hex')}`);
  const handle = await open(temp, 'wx');
  try {
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}
