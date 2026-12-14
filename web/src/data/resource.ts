// useResource (SPEC §4.3; gotchas 17, 24, 70): keyed async data for React with
// - in-flight de-dup: one fetch per key however many components (or StrictMode double mounts) ask for it;
// - stale guard: a component reads only the entry of its current key, so a slow answer for an old key never lands;
// - ref-counted abort: the fetch is aborted only when no subscriber remains (deferred one macrotask, so StrictMode's
//   mount → unmount → mount fetches each URL once);
// - `prev`: the last ready data of a previous key, so switching never unmounts content; `retry`.
// Owner: WP0b. The framework-free `ResourceStore` is exported for tests and non-React callers.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Res, ResStatus } from '../contracts/data.ts';
import { MissingFileError, isAbortError } from './loaders.ts';

export type Fetcher<T> = (signal: AbortSignal, onProgress: (p: { loaded: number; total: number | null }) => void) => Promise<T>;

export interface EntrySnapshot<T> { status: ResStatus; data: T | null; error?: string; progress?: { loaded: number; total: number | null } }

interface Entry<T> {
  key: string; subs: number; ctrl: AbortController | null; gen: number; fetcher: Fetcher<T>;
  snap: EntrySnapshot<T>; listeners: Set<() => void>; releaseTimer: ReturnType<typeof setTimeout> | null; lastEmit: number;
}

/** Plain keyed store behind useResource. */
export class ResourceStore {
  private entries = new Map<string, Entry<unknown>>();
  /** Delay before an unreferenced entry is aborted and dropped (one macrotask by default). */
  private releaseDelayMs: number;
  constructor(opts?: { releaseDelayMs?: number }) { this.releaseDelayMs = opts?.releaseDelayMs ?? 0; }

  /** Adds a subscriber for `key`; starts the fetch when the key has no live entry. */
  acquire<T>(key: string, fetcher: Fetcher<T>): void {
    let e = this.entries.get(key) as Entry<T> | undefined;
    if (!e) {
      e = { key, subs: 0, ctrl: null, gen: 0, fetcher, snap: { status: 'loading', data: null }, listeners: new Set(), releaseTimer: null, lastEmit: 0 };
      this.entries.set(key, e as Entry<unknown>);
      e.subs++;
      this.start(e);
      return;
    }
    e.fetcher = fetcher;
    e.subs++;
    if (e.releaseTimer != null) { clearTimeout(e.releaseTimer); e.releaseTimer = null; }
  }

  /** Drops a subscriber; when none remains (after the release delay) the fetch is aborted and the entry removed. */
  release(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    e.subs = Math.max(0, e.subs - 1);
    if (e.subs > 0 || e.releaseTimer != null) return;
    e.releaseTimer = setTimeout(() => {
      e.releaseTimer = null;
      if (e.subs > 0) return;
      e.ctrl?.abort();
      e.ctrl = null;
      this.entries.delete(key);
    }, this.releaseDelayMs);
  }

  /** Re-runs the fetch of a key (Retry buttons). */
  retry(key: string): void {
    const e = this.entries.get(key);
    if (e) this.start(e);
  }

  peek<T>(key: string): EntrySnapshot<T> | undefined { return this.entries.get(key)?.snap as EntrySnapshot<T> | undefined; }

  subscribe(key: string, cb: () => void): () => void {
    const e = this.entries.get(key);
    if (!e) return () => {};
    e.listeners.add(cb);
    return () => { e.listeners.delete(cb); };
  }

  /** Number of live entries (tests). */
  size(): number { return this.entries.size; }

  private emit(e: Entry<unknown>, snap: EntrySnapshot<unknown>, force: boolean) {
    e.snap = snap;
    const now = Date.now();
    if (!force && now - e.lastEmit < 80) return;
    e.lastEmit = now;
    for (const cb of [...e.listeners]) cb();
  }

  private start<T>(e: Entry<T>): void {
    e.ctrl?.abort();
    const ctrl = new AbortController();
    e.ctrl = ctrl;
    const gen = ++e.gen;
    const prevData = e.snap.data;
    const ent = e as Entry<unknown>;
    this.emit(ent, { status: 'loading', data: prevData }, true);
    let p: Promise<T>;
    try {
      p = e.fetcher(ctrl.signal, (progress) => {
        if (gen !== e.gen) return;
        this.emit(ent, { ...e.snap, progress }, false);
      });
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      (data) => {
        if (gen !== e.gen || ctrl.signal.aborted) return;
        e.ctrl = null;
        this.emit(ent, { status: 'ready', data }, true);
      },
      (err: unknown) => {
        if (gen !== e.gen) return;
        if (isAbortError(err) && ctrl.signal.aborted) return;
        e.ctrl = null;
        const missing = err instanceof MissingFileError;
        this.emit(ent, { status: missing ? 'missing' : 'error', data: prevData, error: err instanceof Error ? err.message : String(err) }, true);
      },
    );
  }
}

/** The app-wide store used by useResource. */
export const resourceStore = new ResourceStore();

/** Per-hook-instance view over the store: tracks the current key and the last ready data of earlier keys (`prev`). */
export class Slot<T> {
  key: string | null = null;
  snap: Res<T>;
  private lastReady: { key: string; data: T } | null = null;
  private listeners = new Set<() => void>();
  private store: ResourceStore;
  constructor(store: ResourceStore) { this.store = store; this.snap = Slot.idle<T>(); }

  static idle<T>(): Res<T> { return { status: 'idle', data: null, prev: null, retry: () => {} }; }

  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = () => this.snap;

  attach(key: string, fetcher: Fetcher<T>): () => void {
    this.key = key;
    this.store.acquire(key, fetcher);
    const unsub = this.store.subscribe(key, () => this.update(key, false));
    this.update(key, true);
    return () => { unsub(); this.store.release(key); };
  }

  private update(key: string, force: boolean) {
    if (key !== this.key) return; // stale guard
    const e = this.store.peek<T>(key);
    if (!e) return;
    const prev = this.lastReady && this.lastReady.key !== key ? this.lastReady.data : null;
    if (e.status === 'ready' && e.data != null) this.lastReady = { key, data: e.data };
    const next: Res<T> = { status: e.status, data: e.data, prev, error: e.error, progress: e.progress, retry: () => this.store.retry(key) };
    const s = this.snap;
    if (!force && s.status === next.status && s.data === next.data && s.prev === next.prev && s.error === next.error && s.progress === next.progress) return;
    this.snap = next;
    for (const cb of [...this.listeners]) cb();
  }

  /** The last ready data (any key), used while a new key has no entry yet. */
  lastData(): T | null { return this.lastReady?.data ?? null; }
}

/**
 * Keyed async resource. `key === null` → idle. The fetcher receives an AbortSignal (aborted when no component needs the
 * key any more) and a progress callback. StrictMode-safe: a double mount fetches each key once.
 */
export function useResource<T>(key: string | null, fetcher: Fetcher<T>): Res<T> {
  const [slot] = useState(() => new Slot<T>(resourceStore));
  const latest = useRef(fetcher);
  useLayoutEffect(() => { latest.current = fetcher; }); // the latest fetcher, read only when a fetch starts
  useEffect(() => {
    if (key == null) return;
    return slot.attach(key, (signal, onProgress) => latest.current(signal, onProgress));
  }, [key, slot]);
  const snap = useSyncExternalStore(slot.subscribe, slot.getSnapshot, slot.getSnapshot);
  return useMemo<Res<T>>(() => {
    if (key == null) return { status: 'idle', data: null, prev: snap.data ?? snap.prev ?? null, retry: () => {} };
    if (slot.key !== key || snap.status === 'idle') {
      // the effect for this key has not run yet: report loading with the last ready data as prev
      return { status: 'loading', data: null, prev: snap.data ?? snap.prev ?? slot.lastData(), retry: () => {} };
    }
    return snap;
  }, [key, snap, slot]);
}
