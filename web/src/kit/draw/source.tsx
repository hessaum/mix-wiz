// Data source of the draw toolkit and the family panels (WP4).
// Every file load and worker call of `@kit/draw` and `@kit/family` goes through this one interface, so the fixtures
// (`#/?gallery=1&kit=draw|family`) can provide real data before the data layer is complete, and so each load is
// de-duplicated per key. The default source is built on `@data` (loaders, adapters, certificates, the worker client).
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CardModel, Certificate, GameSlug, SolutionId, SolutionKey, DiscardRank } from '@contracts';
import {
  call, certificatesFor, ensureFamily, ensureTdEquivalence, loadCardModel, loadClassExampleDraws, loadHumc, loadSpot, loadTd, lookupByte,
  makeSnowReport, makeTdSummary, registerTdSummary,
  type ClassExampleDraws, type ClassInfo, type HumcFile, type SnowReportView, type TdSummaryFile, type TdSummaryView,
} from '@data';
import { POST_LABELS, solutionKey } from '@domain';
import { colexIndex } from './logic/cards.ts';
import { DEUCE_BUCKET_TO_CLASS } from './logic/drawMakes.ts';
import { postLabelsFor } from './logic/labels.ts';

export interface DrawOutcome { k: number; keep: number[]; tiers: ArrayLike<number> }

export interface DrawSource {
  /** card_model (deuce 13 / 10, a5 12 / 10, …); rejects for Badugi (none ships). */
  cardModel(game: GameSlug): Promise<CardModel>;
  classExampleDraws(): Promise<ClassExampleDraws>;
  /** HU class list of the game (RangeFile `classes[]`, same for every depth). */
  preClasses(game: GameSlug): Promise<ClassInfo[]>;
  /** Post-tier labels (sync). */
  postLabels(game: GameSlug): readonly string[];
  humc(sol: SolutionId): Promise<{ file: HumcFile; view: SnowReportView; certs: Certificate[] }>;
  tdSummary(sol: SolutionId): Promise<{ file: TdSummaryFile; view: TdSummaryView; certs: Certificate[]; equivalent: SolutionKey[] | null }>;
  /** Display class index of an exact 5-card hand (hand table pre byte; deuce buckets mapped 13 → 11). */
  classOfHand(game: GameSlug, ids: number[]): Promise<number>;
  /** Post tier of each 5-card hand (hand table post byte). */
  postTiers(game: GameSlug, hands: number[][]): Promise<number[]>;
  drawOutcomes(game: GameSlug, hand: number[], dead: number[]): Promise<DrawOutcome[]>;
  rankDiscards(game: GameSlug, hand: number[], dead: number[], oppPost: Float64Array, share: number[][]): Promise<DiscardRank[]>;
}

/** Memoizes a promise-returning function by key; a rejected promise is dropped so Retry refetches. */
export function memoAsync<A extends unknown[], T>(key: (...a: A) => string, fn: (...a: A) => Promise<T>): (...a: A) => Promise<T> {
  const m = new Map<string, Promise<T>>();
  return (...a: A) => {
    const k = key(...a);
    const hit = m.get(k);
    if (hit) return hit;
    const p = fn(...a);
    m.set(k, p);
    p.catch(() => { if (m.get(k) === p) m.delete(k); });
    return p;
  };
}

function createDataSource(): DrawSource {
  const cardModel = memoAsync((g: GameSlug) => g, async (g: GameSlug) => (await loadCardModel(g)).data);
  const classExampleDraws = memoAsync(() => 'x', async () => (await loadClassExampleDraws()).data);
  const preClasses = memoAsync((g: GameSlug) => g, async (g: GameSlug) => (await loadSpot(g, 'cash', 100)).data.classes);
  const humc = memoAsync((s: SolutionId) => solutionKey(s), async (sol: SolutionId) => {
    const { data } = await loadHumc(sol.game, sol.fmt, sol.depth);
    return { file: data, view: makeSnowReport(data), certs: certificatesFor(sol, data) };
  });
  const tdSummary = memoAsync((s: SolutionId) => solutionKey(s), async (sol: SolutionId) => {
    const { data } = await loadTd(sol.game, sol.fmt, sol.depth);
    // Equivalence is verified, not assumed (§2.14.4): hash this summary, load + hash the rest of its static depth group,
    // and keep only the members whose hashes agree. Any failure just drops the note.
    try { registerTdSummary(sol, data); } catch { /* the group load below hashes it again */ }
    // (the group comes from the td catalog, so make sure it is loaded; a no-op once it is)
    const equivalent: SolutionKey[] | null = await ensureFamily('td').then(() => ensureTdEquivalence(sol)).catch(() => null);
    return { file: data, view: makeTdSummary(data), certs: certificatesFor(sol, data), equivalent };
  });
  return {
    cardModel, classExampleDraws, preClasses, humc, tdSummary,
    postLabels: (g) => postLabelsFor(g, POST_LABELS),
    classOfHand: async (g, ids) => {
      const b = await lookupByte(g, 'pre', colexIndex(ids));
      return g === 'deuce' ? DEUCE_BUCKET_TO_CLASS[b] ?? b : b;
    },
    postTiers: async (g, hands) => {
      const buf = new Uint8Array(hands.length * 5);
      hands.forEach((h, i) => buf.set(h.slice(0, 5), i * 5));
      const r = await call({ t: 'classify', game: g, hands: buf });
      return Array.from(r.post);
    },
    drawOutcomes: (g, hand, dead) => call({ t: 'drawOutcomes', game: g, hand, dead }),
    rankDiscards: (g, hand, dead, oppPost, share) => call({ t: 'rankDiscards', game: g, hand, dead, oppPost, share }),
  };
}

let defaultSource: DrawSource | null = null;
const SourceCtx = createContext<DrawSource | null>(null);

/** Overrides the data source for a subtree (gallery fixtures). */
export function DrawSourceProvider({ source, children }: { source: DrawSource; children: ReactNode }) {
  return <SourceCtx.Provider value={source}>{children}</SourceCtx.Provider>;
}

export function useDrawSource(): DrawSource {
  const ctx = useContext(SourceCtx);
  if (ctx) return ctx;
  defaultSource ??= createDataSource();
  return defaultSource;
}

// ───────────── async state ─────────────
export interface Async<T> { status: 'idle' | 'loading' | 'ready' | 'error'; data: T | null; prev: T | null; error: string | null; retry(): void }

function message(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/NotImplemented/.test(m)) return 'This computation is not available in this build yet.';
  if (/Missing file/.test(m)) return m.replace('Missing file: ', 'File not available: ');
  return m;
}

/**
 * Runs `fn` whenever `key` changes (null = idle). Keeps the previous result as `prev` while a new key loads (§2.12
 * "loading (switch)"), ignores stale completions, and exposes `retry`.
 */
export function useAsync<T>(key: string | null, fn: () => Promise<T>): Async<T> {
  type S = { key: string | null; data: T | null; prev: T | null; error: string | null; done: boolean };
  const [state, setState] = useState<S>({ key: null, data: null, prev: null, error: null, done: false });
  const [nonce, setNonce] = useState(0);
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  useEffect(() => {
    if (key == null) return;
    let live = true;
    fnRef.current().then(
      (data) => { if (live) setState({ key, data, prev: data, error: null, done: true }); },
      (e: unknown) => { if (live) setState((s) => ({ key, data: null, prev: s.prev, error: message(e), done: true })); },
    );
    return () => { live = false; };
  }, [key, nonce]);
  const retry = () => { setState((s) => ({ ...s, done: false })); setNonce((n) => n + 1); };
  const prev = state.prev;
  if (key == null) return { status: 'idle', data: null, prev, error: null, retry };
  if (state.key !== key || !state.done) return { status: 'loading', data: null, prev, error: null, retry };
  if (state.error != null) return { status: 'error', data: null, prev, error: state.error, retry };
  return { status: 'ready', data: state.data, prev, error: null, retry };
}
