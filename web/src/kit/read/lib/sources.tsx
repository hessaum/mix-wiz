// Data sources used by the reading kit (card model, research table, examples, hand tables, worker), behind one React
// context so the gallery fixtures can inject fetch-based sources while the app uses the `@data` loaders. Each source is
// memoized per key at module level (one request per file per page load; the loaders' own caches sit underneath).
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CardModel, GameSlug } from '@contracts';
import {
  call, ensureTable, loadCardModel, loadClassExampleDraws, loadClassExamples, loadEquityResearch, lookupByte,
  type ClassExampleDraws, type ClassExamples, type EquityResearch,
} from '@data';
import { filePrefix } from '@domain';

export interface ReadSources {
  cardModel(game: GameSlug): Promise<CardModel>;
  research(game: GameSlug): Promise<EquityResearch>;
  classExamples(): Promise<ClassExamples>;
  classExampleDraws(): Promise<ClassExampleDraws>;
  lookupByte(game: GameSlug, kind: 'pre' | 'post', idx: number): Promise<number>;
  worker: typeof call;
}

const memo = new Map<string, Promise<unknown>>();
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = f();
    memo.set(key, p);
    p.catch(() => memo.delete(key)); // failures are retried on the next request
  }
  return p;
}

/**
 * The base worker handlers (`classify`, `sampleClassHands`, `classIndex`) read hand tables that must have been sent with
 * `loadBin` first; `ensureTable` (one fetch per table, cached) does that before the call. WP9's handlers load their own.
 */
const tableAwareCall: typeof call = (async (req: Parameters<typeof call>[0], opts?: Parameters<typeof call>[1]) => {
  if (req.t === 'sampleClassHands') await ensureTable(req.game, req.kind);
  else if (req.t === 'classify' || req.t === 'classIndex') {
    const r = await Promise.allSettled([ensureTable(req.game, 'pre'), ensureTable(req.game, 'post')]);
    if (r.every((x) => x.status === 'rejected')) throw (r[0] as PromiseRejectedResult).reason;
  }
  return call(req, opts);
}) as typeof call;

/** The app's sources: the `@data` loaders, the `.bin` byte lookup and the compute worker. */
export const DATA_SOURCES: ReadSources = {
  cardModel: (game) => once(`cm:${game}`, () => loadCardModel(game).then((r) => r.data)),
  research: (game) => once(`er:${game}`, () => loadEquityResearch(filePrefix(game)).then((r) => r.data)),
  classExamples: () => once('cx', () => loadClassExamples().then((r) => r.data)),
  classExampleDraws: () => once('cxd', () => loadClassExampleDraws().then((r) => r.data)),
  lookupByte: (game, kind, idx) => lookupByte(game, kind, idx),
  worker: tableAwareCall,
};

const Ctx = createContext<ReadSources>(DATA_SOURCES);
export function ReadSourcesProvider({ value, children }: { value: ReadSources; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useReadSources(): ReadSources { return useContext(Ctx); }

export interface AsyncState<T> { status: 'idle' | 'loading' | 'ready' | 'error'; data: T | null; prev: T | null; error?: string }

/**
 * Small async hook for derived, on-demand data (worker results, companion files). Keeps the previous value while a new
 * key loads (stale-while-loading, §2.12) and ignores results of superseded keys. `key = null` → idle.
 */
export function useAsync<T>(key: string | null, run: (signal: AbortSignal) => Promise<T>): AsyncState<T> {
  type S = { key: string | null; data: T | null; prev: T | null; error?: string; done: boolean };
  const [state, setState] = useState<S>({ key: null, data: null, prev: null, done: false });
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; });
  useEffect(() => {
    if (key == null) return;
    const ac = new AbortController();
    runRef.current(ac.signal).then(
      (data) => { if (!ac.signal.aborted) setState({ key, data, prev: data, done: true }); },
      (e: unknown) => { if (!ac.signal.aborted) setState((s) => ({ key, data: null, prev: s.prev, error: e instanceof Error ? e.message : String(e), done: true })); },
    );
    return () => ac.abort();
  }, [key]);
  const prev = state.prev;
  if (key == null) return { status: 'idle', data: null, prev };
  if (state.key !== key || !state.done) return { status: 'loading', data: null, prev };
  if (state.error != null) return { status: 'error', data: null, prev, error: state.error };
  return { status: 'ready', data: state.data, prev };
}

/** True when an error message comes from a not-yet-implemented module (shown as "not available yet", not as a failure). */
export function isPendingImpl(err: string | undefined): boolean { return !!err && /NotImplemented/.test(err); }
