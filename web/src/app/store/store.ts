// Tiny external store for useSyncExternalStore (no state library, SPEC header). Owner: WP0a.
export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(cb: () => void): () => void;
}

export function createStore<T>(initial: T, onChange?: (next: T, prev: T) => void): Store<T> {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const prev = value;
      const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      if (Object.is(v, prev)) return;
      value = v;
      onChange?.(v, prev);
      subs.forEach((cb) => cb());
    },
    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
  };
}

/** Minimal Storage interface (localStorage or a test double). Errors (quota, privacy mode) are swallowed by callers. */
export interface KV {
  getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void;
  /** Key enumeration (Storage has both); optional so plain test doubles still satisfy the interface. */
  readonly length?: number; key?(i: number): string | null;
}

export function safeStorage(): KV | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = '__mixwiz_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function readJson(kv: KV | null, key: string): unknown {
  if (!kv) return null;
  try {
    const raw = kv.getItem(key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeJson(kv: KV | null, key: string, value: unknown): void {
  if (!kv) return;
  try { kv.setItem(key, JSON.stringify(value)); } catch { /* quota or privacy mode */ }
}
