// In-memory LRU tiers (SPEC §4.3, §1.4): big (parsed full / tdwalk trees, cap 2), bin (hand tables, cap 4), small (cap 64).
// Owner: WP0b. `cacheStats()` feeds Settings › Data; `clearMemoryCaches()` empties every tier.

export const CACHE_CAPS = { big: 2, bin: 4, small: 64 } as const;
export type CacheTier = keyof typeof CACHE_CAPS;

export interface Lru<T> { get(key: string): T | undefined; set(key: string, value: T): void; has(key: string): boolean; delete(key: string): void; clear(): void; size(): number; keys(): string[] }

/** Least-recently-used map: `get` refreshes recency; `set` evicts the oldest entries beyond `cap`. */
export function createLru<T>(cap: number, onEvict?: (key: string, value: T) => void): Lru<T> {
  if (!(cap >= 1)) throw new RangeError(`LRU cap must be ≥ 1 (got ${cap})`);
  const m = new Map<string, T>();
  return {
    get(key) {
      if (!m.has(key)) return undefined;
      const v = m.get(key) as T;
      m.delete(key);
      m.set(key, v);
      return v;
    },
    set(key, value) {
      if (m.has(key)) m.delete(key);
      m.set(key, value);
      while (m.size > cap) {
        const oldest = m.keys().next().value as string;
        const v = m.get(oldest) as T;
        m.delete(oldest);
        onEvict?.(oldest, v);
      }
    },
    has: (key) => m.has(key),
    delete: (key) => { m.delete(key); },
    clear: () => m.clear(),
    size: () => m.size,
    keys: () => [...m.keys()],
  };
}

const tiers: { [K in CacheTier]: Lru<unknown> } = {
  big: createLru<unknown>(CACHE_CAPS.big),
  bin: createLru<unknown>(CACHE_CAPS.bin),
  small: createLru<unknown>(CACHE_CAPS.small),
};
const clearListeners = new Set<() => void>();

/** The shared LRU of a tier (keys are file names or derived keys such as `adapter:<solutionKey>`). */
export function tier<T>(t: CacheTier): Lru<T> { return tiers[t] as Lru<T>; }

export function cacheStats(): Record<CacheTier, { entries: number; cap: number; keys: string[] }> {
  const out = {} as Record<CacheTier, { entries: number; cap: number; keys: string[] }>;
  for (const t of Object.keys(CACHE_CAPS) as CacheTier[]) out[t] = { entries: tiers[t].size(), cap: CACHE_CAPS[t], keys: tiers[t].keys() };
  return out;
}

/** Empties every memory tier (Settings › Data › Clear); dependent memo tables register via onCachesCleared. */
export function clearMemoryCaches(): void {
  for (const t of Object.keys(tiers) as CacheTier[]) tiers[t].clear();
  for (const cb of clearListeners) cb();
}

/** Registers a callback run by clearMemoryCaches (returns the unsubscribe function). */
export function onCachesCleared(cb: () => void): () => void {
  clearListeners.add(cb);
  return () => { clearListeners.delete(cb); };
}
