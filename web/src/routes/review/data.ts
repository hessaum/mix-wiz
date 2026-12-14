// Review data: the history store as React state, the analysis engine (trees, off-path, grading), saved filters,
// column config and the Drill / Study handoffs. Owner: WP6.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useHistoryStore } from '@app';
import type { CardModel, DecisionRecord, HandRecord, HistoryStore, SessionRecord, SolutionId, TreeAdapter } from '@contracts';
import { createDerive, historyVersion, loadAdapter, loadCardModel, mistakesSpots, setMistakesSpots, solutionHash, subscribeHistory } from '@data';
import { solutionKey, type ParsedHandText } from '@domain';
import type { ReviewAnalysis, ReviewAnalyzeInput, ReviewEngine } from '@kit/review';
import { analyzeHand, inputFromParsed, locate } from './analyze.ts';

// ───────────── history ─────────────

export type HistoryState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; hands: HandRecord[]; sessions: SessionRecord[]; persistent: boolean };

/** All hands and sessions, re-read after every history write (the page-wide store from `@app`). */
export function useHistory(): HistoryState & { store: HistoryStore; reload(): void } {
  const store = useHistoryStore();
  const v = useSyncExternalStore(subscribeHistory, historyVersion);
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    Promise.all([store.listHands({}), store.listSessions(), store.available().catch(() => false)]).then(
      ([hands, sessions, persistent]) => { if (live) setState({ status: 'ready', hands, sessions, persistent }); },
      (e: unknown) => { if (live) setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
  }, [store, v, nonce]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, store, reload };
}

// ───────────── engine ─────────────

const adapters = new Map<string, Promise<TreeAdapter>>();
const derives = new WeakMap<TreeAdapter, Promise<ReturnType<typeof createDerive>>>();

function adapterFor(sol: SolutionId): Promise<TreeAdapter> {
  const key = solutionKey(sol);
  let p = adapters.get(key);
  if (!p) {
    p = loadAdapter(sol);
    p.catch(() => adapters.delete(key));
    adapters.set(key, p);
  }
  return p;
}

/** Derive with the game's card model (reach-weighted post-draw mixes), as Practice / Study build it; none for Badugi. */
function deriveFor(a: TreeAdapter): Promise<ReturnType<typeof createDerive>> {
  let d = derives.get(a);
  if (!d) {
    const cm: Promise<CardModel | null> = a.sol.game === 'badugi' ? Promise.resolve(null) : loadCardModel(a.sol.game).then((l) => l.data, () => null);
    d = cm.then((model) => createDerive(a, model));
    derives.set(a, d);
  }
  return d;
}

/** The Review engine; `save` writes to the given HistoryStore. */
export function createReviewEngine(store: HistoryStore): ReviewEngine {
  return {
    adapter: adapterFor,
    walk: (adapter, line) => {
      const l = locate(adapter, line);
      return { line: l.line, src: l.src, nodes: l.nodes, actions: l.actions, consumed: l.consumed };
    },
    async analyze(input: ReviewAnalyzeInput): Promise<ReviewAnalysis> {
      const adapter = await adapterFor(input.sol);
      const derive = await deriveFor(adapter);
      const res = analyzeHand(input, {
        adapter,
        offPath: (path) => derive.offPath(path),
        oppMix: (nodeId, path, seat) => {
          const node = adapter.node(nodeId);
          if (!node) return null;
          const reach = derive.reachAlong(path, seat);
          const r = node.rows[0]?.space === 'post' ? reach.post : reach.pre;
          return derive.mix(nodeId, r);
        },
      });
      res.hand.fileHash = solutionHash(adapter);
      return res;
    },
    fromParsed: (p: ParsedHandText, id: string) => inputFromParsed(p, { id }),
    async save(hands: HandRecord[]) {
      for (const h of hands) await store.putHand(h);
    },
  };
}

/** The Review engine bound to the page-wide HistoryStore (`@app`). */
export function useReviewEngine(): ReviewEngine {
  const store = useHistoryStore();
  return useMemo(() => createReviewEngine(store), [store]);
}

/** Known file hashes per solution key (filled as trees load), for the stale notice. */
export function useSolutionHash(sol: SolutionId | null): string | null {
  const key = sol ? solutionKey(sol) : '';
  const [hash, setHash] = useState<{ key: string; hash: string | null }>({ key: '', hash: null });
  useEffect(() => {
    if (!sol) return;
    let live = true;
    adapterFor(sol).then((a) => { if (live) setHash({ key, hash: solutionHash(a) }); }, () => { if (live) setHash({ key, hash: null }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return hash.key === key ? hash.hash : null;
}

// ───────────── saved filters and columns ─────────────

export const FILTERS_KEY = 'mixwiz.reviewFilters.v1';
export const COLUMNS_KEY = 'mixwiz.reviewCols.v1';
export interface SavedFilter { name: string; f: string }

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}

export function loadSavedFilters(): SavedFilter[] {
  const xs = readJson<unknown>(FILTERS_KEY, []);
  return Array.isArray(xs) ? xs.filter((x): x is SavedFilter => !!x && typeof x.name === 'string' && typeof x.f === 'string') : [];
}
export function storeSavedFilters(xs: SavedFilter[]): boolean { return writeJson(FILTERS_KEY, xs); }

export function loadColumns(fallback: readonly string[]): string[] {
  const xs = readJson<unknown>(COLUMNS_KEY, null);
  return Array.isArray(xs) && xs.every((x) => typeof x === 'string') ? (xs as string[]) : [...fallback];
}
export function storeColumns(xs: readonly string[]): boolean { return writeJson(COLUMNS_KEY, xs); }

// ───────────── handoffs ─────────────

/** Adds a decision to the Mistakes deck (deduplicated by solKey + tokens + rowKey). */
export function addToMistakesDeck(h: HandRecord, d: DecisionRecord, cards: string[] | null): boolean {
  const spots = mistakesSpots();
  if (spots.some((x) => x.solKey === d.solKey && x.tokens.join('-') === d.tokens.join('-') && x.rowKey === d.rowKey)) return false;
  setMistakesSpots([...spots, { solKey: d.solKey, tokens: [...d.tokens], ...(d.rowKey ? { rowKey: d.rowKey } : {}), ...(cards && cards.length ? { hand: cards.join('') } : {}), ...(h.seed != null ? { seed: h.seed } : {}) }]);
  return true;
}
