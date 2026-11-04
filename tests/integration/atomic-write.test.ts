import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atomicWriteFile } from '../../src/main/files';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claro-atomic-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('atomicWriteFile', () => {
  it('cria e substitui o arquivo sem deixar temporários', async () => {
    const target = path.join(dir, 'p.clarocut');
    await atomicWriteFile(target, 'v1');
    await atomicWriteFile(target, 'v2');
    expect(await readFile(target, 'utf8')).toBe('v2');
    expect(await readdir(dir)).toEqual(['p.clarocut']);
  });

  it('preserva o destino anterior quando a escrita falha', async () => {
    const target = path.join(dir, 'p.clarocut');
    await writeFile(target, 'original');
    // Diretório inexistente faz a criação do temporário falhar.
    await expect(
      atomicWriteFile(path.join(dir, 'nao-existe', 'p.clarocut'), 'x'),
    ).rejects.toThrow();
    expect(await readFile(target, 'utf8')).toBe('original');
    expect(await readdir(dir)).toEqual(['p.clarocut']);
  });
});
