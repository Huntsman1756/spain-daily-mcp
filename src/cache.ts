interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

export class TtlCache<T = unknown> {
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private generation = 0;

  constructor(maxEntries = 500) {
    this.maxEntries = Math.max(0, Math.floor(maxEntries));
  }

  get<V = T>(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as V;
  }

  set<V = T>(key: string, value: V, ttlSeconds: number): void {
    if (this.maxEntries <= 0 || ttlSeconds <= 0) return;
    this.pruneExpired();
    if (this.store.has(key)) this.store.delete(key);
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.generation += 1;
    this.store.clear();
  }

  size(): number {
    this.pruneExpired();
    return this.store.size;
  }

  async getOrSet<V = T>(
    key: string,
    ttlSeconds: number | ((value: V) => number),
    loader: () => Promise<V>,
  ): Promise<{ value: V; cached: boolean }> {
    const existing = this.get<V>(key);
    if (existing !== undefined) return { value: existing, cached: true };

    const pending = this.inFlight.get(key);
    if (pending) {
      const value = (await pending) as V;
      return { value, cached: false };
    }

    const startGeneration = this.generation;
    let promise!: Promise<V>;
    promise = (async () => {
      try {
        const value = await loader();
        if (this.generation === startGeneration) {
          this.set(
            key,
            value,
            typeof ttlSeconds === "function" ? ttlSeconds(value) : ttlSeconds,
          );
        }
        return value;
      } finally {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      }
    })();

    this.inFlight.set(key, promise);
    const value = (await promise) as V;
    return { value, cached: false };
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) this.store.delete(key);
    }
  }
}
