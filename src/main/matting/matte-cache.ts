/**
 * Cache de resultados (CARTA 006, T5, T10). Cada resultado vive em `<raiz>/<id>/` e só aparece
 * ali completo: a escrita acontece em `<raiz>/.tmp-*` e é publicada por rename atômico.
 * Identidade = hash dos parâmetros; o nome do arquivo de mídia não entra nela.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { isMatteResultId } from '../../domain/matte';
import { fail, ok, type Result } from '../../shared/result';

export const MATTE_CACHE_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;
const SAMPLE_BYTES = 1024 * 1024;
const VIDEO_FILE = 'cutout.webm';
const MANIFEST_FILE = 'manifest.json';
const STAGING_PREFIX = '.tmp-';

export interface MatteIdentity {
  /** Conteúdo da mídia, independente do nome ou da pasta. */
  fingerprint: string;
  rangeStartUs: number;
  rangeEndUs: number;
  fps: number;
  width: number;
  height: number;
  downsampleRatio: number;
  modelSha256: string;
  pipelineVersion: number;
}

export interface MatteManifest {
  identity: MatteIdentity;
  frames: number;
  bytes: number;
  sha256: string;
}

export const sha256Hex = (data: string) => createHash('sha256').update(data).digest('hex');

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Tamanho + início e fim do arquivo: rápido e sensível a troca de conteúdo. */
export async function mediaFingerprint(filePath: string): Promise<string> {
  const file = await open(filePath, 'r');
  try {
    const { size } = await file.stat();
    const length = Math.min(SAMPLE_BYTES, size);
    const head = Buffer.alloc(length);
    const tail = Buffer.alloc(length);
    await file.read(head, 0, length, 0);
    await file.read(tail, 0, length, size - length);
    return createHash('sha256').update(String(size)).update(head).update(tail).digest('hex');
  } finally {
    await file.close();
  }
}

/** Ordem fixa de chaves: a mesma entrada sempre gera o mesmo ID. */
export const matteResultId = (i: MatteIdentity) =>
  sha256Hex(
    JSON.stringify([
      i.fingerprint,
      i.rangeStartUs,
      i.rangeEndUs,
      i.fps,
      i.width,
      i.height,
      i.downsampleRatio,
      i.modelSha256,
      i.pipelineVersion,
    ]),
  );

export class MatteCache {
  constructor(
    private readonly root: string,
    private readonly limitBytes = MATTE_CACHE_LIMIT_BYTES,
  ) {}

  private dir(id: string): string {
    if (!isMatteResultId(id)) throw new Error('ID de resultado inválido.');
    return path.join(this.root, id);
  }

  /** Sobras de execuções interrompidas nunca viram resultado. */
  async cleanStaging(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const name of await readdir(this.root)) {
      if (name.startsWith(STAGING_PREFIX)) {
        await rm(path.join(this.root, name), { recursive: true, force: true });
      }
    }
  }

  async createStaging(): Promise<{ dir: string; video: string }> {
    await mkdir(this.root, { recursive: true });
    const dir = await mkdtemp(path.join(this.root, STAGING_PREFIX));
    return { dir, video: path.join(dir, VIDEO_FILE) };
  }

  async publish(id: string, stagingDir: string, manifest: MatteManifest): Promise<void> {
    await writeFile(path.join(stagingDir, MANIFEST_FILE), JSON.stringify(manifest), 'utf8');
    const target = this.dir(id);
    await rm(target, { recursive: true, force: true });
    await rename(stagingDir, target);
    await this.evict(id);
  }

  /** Confere manifesto, identidade, tamanho e hash. Devolve o caminho só se tudo bater. */
  async verify(id: string, fingerprint: string): Promise<Result<string>> {
    const missing = () =>
      fail<string>(
        'MATTE_CACHE_MISSING',
        'O resultado não está mais no cache. Reprocesse o clipe.',
      );
    let manifest: MatteManifest;
    try {
      manifest = JSON.parse(
        await readFile(path.join(this.dir(id), MANIFEST_FILE), 'utf8'),
      ) as MatteManifest;
    } catch {
      return missing();
    }
    const video = path.join(this.dir(id), VIDEO_FILE);
    const invalid = fail<string>(
      'MATTE_CACHE_INVALID',
      'O resultado salvo não corresponde mais a esta mídia. Reprocesse o clipe.',
    );
    if (manifest.identity?.fingerprint !== fingerprint || matteResultId(manifest.identity) !== id) {
      return invalid;
    }
    try {
      const info = await stat(video);
      if (info.size !== manifest.bytes || (await sha256File(video)) !== manifest.sha256) {
        return invalid;
      }
      const now = new Date();
      await utimes(video, now, now); // mais recente na remoção por espaço
    } catch {
      return missing();
    }
    return ok(video);
  }

  /** Limite de disco: remove os usados há mais tempo, nunca o recém-publicado. */
  private async evict(keepId: string): Promise<void> {
    const entries: { id: string; bytes: number; usedMs: number }[] = [];
    for (const id of await readdir(this.root)) {
      if (!isMatteResultId(id)) continue;
      const info = await stat(path.join(this.root, id, VIDEO_FILE)).catch(() => null);
      if (info) entries.push({ id, bytes: info.size, usedMs: info.mtimeMs });
    }
    let total = entries.reduce((sum, e) => sum + e.bytes, 0);
    for (const entry of entries.sort((a, b) => a.usedMs - b.usedMs)) {
      if (total <= this.limitBytes) break;
      if (entry.id === keepId) continue;
      await rm(this.dir(entry.id), { recursive: true, force: true });
      total -= entry.bytes;
    }
  }
}
