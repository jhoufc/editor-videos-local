/**
 * Projetos recentes (CARTA 005.1, D-057). Lista local em `userData/recent-projects.json`,
 * separada dos `.clarocut`: caminho, nome exibido e última abertura bem-sucedida; até
 * RECENT_LIMIT itens; escrita atômica. Arquivo corrompido é ignorado (lista vazia) sem
 * impedir o app de abrir. O renderer só recebe IDs opacos, nunca escolhe caminhos.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, pathKey } from './files';
import { log } from './logger';

export const RECENT_LIMIT = 10;

export interface RecentEntry {
  path: string;
  name: string;
  lastOpenedAt: string;
}

export interface RecentView {
  id: string;
  name: string;
  fileName: string;
  folder: string;
  lastOpenedAt: string;
  available: boolean;
}

export const recentId = (filePath: string) =>
  createHash('sha256').update(pathKey(filePath)).digest('hex').slice(0, 24);

const isEntry = (v: unknown): v is RecentEntry =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as RecentEntry).path === 'string' &&
  path.isAbsolute((v as RecentEntry).path) &&
  typeof (v as RecentEntry).name === 'string' &&
  typeof (v as RecentEntry).lastOpenedAt === 'string';

export class RecentProjects {
  constructor(
    private readonly file: string,
    private readonly exists: (p: string) => Promise<boolean>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async load(): Promise<RecentEntry[]> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return [];
    }
    try {
      const data = JSON.parse(text) as unknown;
      const items = (data as { items?: unknown }).items;
      if (!Array.isArray(items)) throw new Error('formato');
      return items.filter(isEntry).slice(0, RECENT_LIMIT);
    } catch {
      log('warn', 'recent_projects_corrupt'); // sem caminhos no log
      return [];
    }
  }

  private async save(items: RecentEntry[]): Promise<void> {
    await atomicWriteFile(this.file, JSON.stringify({ version: 1, items }, null, 2));
  }

  async list(): Promise<RecentView[]> {
    const items = await this.load();
    return Promise.all(
      items.map(async (e) => ({
        id: recentId(e.path),
        name: e.name,
        fileName: path.basename(e.path),
        folder: path.dirname(e.path),
        lastOpenedAt: e.lastOpenedAt,
        available: await this.exists(e.path),
      })),
    );
  }

  /** Registra abertura/salvamento bem-sucedido (vai para o topo; mantém o limite). */
  async touch(filePath: string, name: string): Promise<void> {
    const key = pathKey(filePath);
    const items = (await this.load()).filter((e) => pathKey(e.path) !== key);
    items.unshift({ path: filePath, name, lastOpenedAt: this.now().toISOString() });
    await this.save(items.slice(0, RECENT_LIMIT)).catch(() =>
      log('warn', 'recent_projects_write_failed'),
    );
  }

  async pathFor(id: string): Promise<string | undefined> {
    return (await this.load()).find((e) => recentId(e.path) === id)?.path;
  }

  /** Tira da lista (não apaga o arquivo do projeto). */
  async remove(id: string): Promise<boolean> {
    const items = await this.load();
    const kept = items.filter((e) => recentId(e.path) !== id);
    if (kept.length === items.length) return false;
    await this.save(kept);
    return true;
  }
}
