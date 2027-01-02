/**
 * 零依赖双句预取缓冲器：
 * 播放第 N 句时并发预取第 N+1 句音频缓冲，并自动淘汰旧条目触发 onEvict（释放 Object URL）。
 */

export interface DualPrefetchOptions<T> {
  fetcher: (index: number, signal?: AbortSignal) => Promise<T>;
  maxEntries?: number;
  onEvict?: (item: T, index: number) => void;
}

interface CacheEntry<T> {
  promise: Promise<T>;
  resolved: boolean;
  value?: T;
  controller: AbortController;
}

export class DualPrefetchBuffer<T> {
  private readonly fetcher: (index: number, signal?: AbortSignal) => Promise<T>;
  private readonly maxEntries: number;
  private readonly onEvict?: (item: T, index: number) => void;
  private readonly cache = new Map<number, CacheEntry<T>>();

  constructor(opts: DualPrefetchOptions<T>) {
    this.fetcher = opts.fetcher;
    this.maxEntries = Math.max(2, opts.maxEntries ?? 3);
    this.onEvict = opts.onEvict;
  }

  get size(): number {
    return this.cache.size;
  }

  has(index: number): boolean {
    return this.cache.has(index);
  }

  getOrFetch(index: number): Promise<T> {
    const existing = this.cache.get(index);
    if (existing) {
      // 刷新 LRU 顺序
      this.cache.delete(index);
      this.cache.set(index, existing);
      return existing.promise;
    }

    const controller = new AbortController();
    const entry: CacheEntry<T> = {
      promise: undefined as unknown as Promise<T>,
      resolved: false,
      controller,
    };

    entry.promise = Promise.resolve()
      .then(() => this.fetcher(index, controller.signal))
      .then((val) => {
        if (this.cache.get(index) === entry) {
          entry.resolved = true;
          entry.value = val;
        } else {
          this.onEvict?.(val, index);
        }
        return val;
      })
      .catch((err) => {
        if (this.cache.get(index) === entry) {
          this.cache.delete(index);
        }
        throw err;
      });

    this.cache.set(index, entry);
    this.evictIfNeeded();
    return entry.promise;
  }

  prefetch(index: number): void {
    if (index < 0 || this.cache.has(index)) return;
    void this.getOrFetch(index).catch(() => {
      /* 后台预取失败静默忽略，实际播到该句时会按需重试或回退 */
    });
  }

  playWithNextPrefetch(index: number, total: number): Promise<T> {
    const current = this.getOrFetch(index);
    if (index + 1 < total) {
      this.prefetch(index + 1);
    }
    return current;
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (!oldest) continue;
      oldest.controller.abort();
      if (oldest.resolved && oldest.value !== undefined) {
        this.onEvict?.(oldest.value, oldestKey);
      }
    }
  }

  clear(): void {
    for (const [idx, entry] of this.cache.entries()) {
      entry.controller.abort();
      if (entry.resolved && entry.value !== undefined) {
        this.onEvict?.(entry.value, idx);
      }
    }
    this.cache.clear();
  }
}
