/**
 * Cache de miniaturas no renderer (D-030). Componentes declaram o que precisam
 * (`want`); a store agrupa pedidos (debounce), envia um ticket crescente por lote
 * (o main descarta trabalhos de tickets antigos ainda na fila) e notifica quando
 * as URLs ficam prontas. Nunca extrai quadros por renderização.
 */
import type { MediaAsset } from '../../domain/project';
import { THUMB_MAX_TIMES_PER_REQUEST } from '../../shared/ipc';

type Entry = { url: string } | 'pending' | 'error';
type Listener = () => void;
export type ThumbRequester = typeof window.claro.requestThumbnails;

const FLUSH_DELAY_MS = 120;
const MAX_CACHE_ENTRIES = 3000;

export class ThumbnailStore {
  private readonly entries = new Map<string, Entry>();
  private readonly wanted = new Map<
    string,
    { assetId: string; path: string; times: Set<number> }
  >();
  private readonly listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticket = 0;
  private version = 0;
  private lastError: string | null = null;

  constructor(private readonly requester: ThumbRequester) {}

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = (): number => this.version;
  getLastError = (): string | null => this.lastError;

  /** Chave inclui o caminho: religar a mídia (D-038) invalida as miniaturas antigas. */
  private static key(assetId: string, path: string, timeUs: number) {
    return `${assetId}|${path}|${timeUs}`;
  }

  get(assetId: string, path: string, timeUs: number): Entry | undefined {
    return this.entries.get(ThumbnailStore.key(assetId, path, timeUs));
  }

  /** Pede os instantes ainda desconhecidos; já prontos/pendentes/erro são ignorados. */
  want(asset: MediaAsset, timesUs: number[]): void {
    let added = false;
    for (const t of timesUs) {
      const key = ThumbnailStore.key(asset.id, asset.path, t);
      if (this.entries.has(key)) continue;
      this.entries.set(key, 'pending');
      const bucketKey = `${asset.id}|${asset.path}`;
      const bucket = this.wanted.get(bucketKey) ?? {
        assetId: asset.id,
        path: asset.path,
        times: new Set<number>(),
      };
      bucket.times.add(t);
      this.wanted.set(bucketKey, bucket);
      added = true;
    }
    if (added && this.timer === null) {
      this.timer = setTimeout(() => void this.flush(), FLUSH_DELAY_MS);
    }
  }

  private notify(): void {
    this.version += 1;
    for (const l of this.listeners) l();
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batch = [...this.wanted.entries()];
    this.wanted.clear();
    if (batch.length === 0) return;
    const ticket = ++this.ticket;
    const calls: Promise<void>[] = [];
    for (const [, { assetId, path, times }] of batch) {
      const all = [...times];
      for (let i = 0; i < all.length; i += THUMB_MAX_TIMES_PER_REQUEST) {
        const chunk = all.slice(i, i + THUMB_MAX_TIMES_PER_REQUEST);
        calls.push(this.send(assetId, path, chunk, ticket));
      }
    }
    await Promise.all(calls);
    this.trim();
    this.notify();
  }

  private async send(assetId: string, path: string, timesUs: number[], ticket: number) {
    let result: Awaited<ReturnType<ThumbRequester>>;
    try {
      result = await this.requester({ path, timesUs, ticket });
    } catch {
      result = { ok: false, error: { code: 'IPC', message: 'Falha ao pedir miniaturas.' } };
    }
    if (!result.ok) {
      this.lastError = result.error.message;
      for (const t of timesUs) this.entries.set(ThumbnailStore.key(assetId, path, t), 'error');
      return;
    }
    for (const item of result.value.items) {
      const key = ThumbnailStore.key(assetId, path, item.timeUs);
      if (item.status === 'ok' && item.url) this.entries.set(key, { url: item.url });
      else if (item.status === 'cancelled')
        this.entries.delete(key); // será pedido de novo se visível
      else this.entries.set(key, 'error');
    }
  }

  /** Limita memória: descarta as entradas mais antigas (as imagens ficam no cache do main). */
  private trim(): void {
    while (this.entries.size > MAX_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.listeners.clear();
  }
}
