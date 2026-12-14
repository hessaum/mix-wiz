// Data hooks of the reports: one solution (adapter + derive + card model) through `useResource`, or a sweep of
// several solutions with per-column status (each column loads on its own; a failed column is "unavailable" without
// failing the report, §2.7). Owner: WP7.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardModel, DeriveApi, Res, SolutionId, TreeAdapter } from '@contracts';
import { createDerive, loadAdapter, loadCardModel, MissingFileError, useResource } from '@data';
import { solutionKey } from '@domain';

export interface SolData { sol: SolutionId; adapter: TreeAdapter; derive: DeriveApi; cardModel: CardModel | null }

const SINGLE_DRAW = new Set(['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie']);

export async function loadSolData(sol: SolutionId, opts: { signal?: AbortSignal; onProgress?(p: { loaded: number; total: number | null }): void; cardModel?: boolean } = {}): Promise<SolData> {
  const adapter = await loadAdapter(sol, { signal: opts.signal, onProgress: opts.onProgress });
  let cardModel: CardModel | null = null;
  if (opts.cardModel && SINGLE_DRAW.has(sol.game)) {
    try { cardModel = (await loadCardModel(sol.game, { signal: opts.signal })).data; } catch { cardModel = null; }
  }
  return { sol, adapter, derive: createDerive(adapter, cardModel), cardModel };
}

/** One solution for a report (`null` → idle). */
export function useSolData(sol: SolutionId | null, cardModel = false): Res<SolData> {
  const key = sol ? `report:${solutionKey(sol)}${cardModel ? ':cm' : ''}` : null;
  return useResource<SolData>(key, (signal, onProgress) => {
    if (!sol) return Promise.reject(new Error('no solution'));
    return loadSolData(sol, { signal, onProgress, cardModel });
  });
}

export interface ColumnState<T> { key: string; sol: SolutionId; status: 'idle' | 'loading' | 'ready' | 'error' | 'missing'; data: T | null; error?: string; progress?: number | null }

/** Ready columns kept across solution-set and line switches, keyed by `<solutionKey>|<loadKey>` (bounded LRU). */
const SWEEP_CACHE_CAP = 64;

/**
 * Loads several solutions with at most `concurrency` requests in flight. Each column reports its own status; a
 * column that fails stays `error` / `missing` and the others keep loading. `enabled = false` loads nothing (used by
 * sweeps that ask for confirmation first).
 *
 * `loadKey` is the identity of `load` (e.g. the line tokens): column state and the ready cache are keyed by
 * `<solutionKey>|<loadKey>`, so a new line recomputes every column, and a solution set that comes back after a
 * switch (cash → mtt → cash) reuses its ready columns instead of waiting on work that was never restarted.
 */
export function useSweep<T>(sols: readonly SolutionId[], load: (sol: SolutionId, signal: AbortSignal) => Promise<T>, enabled = true, concurrency = 3, loadKey = ''): { cols: ColumnState<T>[]; retry(key: string): void } {
  const keys = sols.map(solutionKey).join('|');
  const [state, setState] = useState<Record<string, ColumnState<T>>>({});
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const solsRef = useRef(sols);
  solsRef.current = sols;
  const cacheRef = useRef(new Map<string, ColumnState<T>>());
  const ck = (k: string) => `${k}|${loadKey}`;
  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    const cache = cacheRef.current;
    const list = solsRef.current.map((s) => { const key = solutionKey(s); return { key, ck: `${key}|${loadKey}`, sol: s }; });
    let next = 0;
    let alive = true;
    setState(() => {
      const out: Record<string, ColumnState<T>> = {};
      for (const c of list) out[c.ck] = cache.get(c.ck) ?? { key: c.key, sol: c.sol, status: 'loading', data: null };
      return out;
    });
    const worker = async () => {
      while (alive && next < list.length) {
        const c = list[next++];
        if (cache.has(c.ck)) continue;
        try {
          const data = await loadRef.current(c.sol, ctl.signal);
          if (!alive) return;
          const st: ColumnState<T> = { key: c.key, sol: c.sol, status: 'ready', data };
          cache.delete(c.ck);
          cache.set(c.ck, st);
          while (cache.size > SWEEP_CACHE_CAP) cache.delete(cache.keys().next().value as string);
          setState((prev) => ({ ...prev, [c.ck]: st }));
        } catch (e) {
          if (!alive) return;
          const missing = e instanceof MissingFileError;
          setState((prev) => ({ ...prev, [c.ck]: { key: c.key, sol: c.sol, status: missing ? 'missing' : 'error', data: null, error: e instanceof Error ? e.message : String(e) } }));
        }
      }
    };
    for (let i = 0; i < Math.max(1, concurrency); i++) void worker();
    return () => { alive = false; ctl.abort(); };
  }, [keys, loadKey, enabled, concurrency, nonce]);
  const cols = useMemo(() => sols.map((s) => {
    const k = solutionKey(s);
    return state[`${k}|${loadKey}`] ?? { key: k, sol: s, status: enabled ? 'loading' as const : 'idle' as const, data: null };
  }), [keys, loadKey, state, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    cols,
    retry: (key: string) => {
      cacheRef.current.delete(ck(key));
      setState((p) => { const n = { ...p }; delete n[ck(key)]; return n; });
      setNonce((n) => n + 1);
    },
  };
}
