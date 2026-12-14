// WP8-local worker: live combo counts of Lab ranges (SPEC §2.8 "Live combo count … per-class breakdown").
// Full enumeration of C(52,5) hands takes ≈ 0.5–1 s, so it runs off the main thread. The `.bin` tables are fetched
// here once per game and kind (URLs come from the data layer on the main thread) and kept for the worker's life.
import { countHandDsl, parseHandDsl, type DslClass } from '../../domain/handDsl.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from '../../domain/lookup.ts';
import type { GameSlug } from '../../contracts/ids.ts';

export interface DslCountReq {
  id: number;
  game: GameSlug;
  text: string;
  classes: DslClass[];
  macros: Record<string, string>;
  dead: number[];
  /** URLs of the `.bin` tables; null when the game has none (Badugi). */
  preUrl: string | null;
  /** Post table: set to break the composition down by post tier (draws remaining 0). */
  postUrl: string | null;
  nPost: number;
}
export type DslCountRes =
  | { id: number; ok: true; combos: number; total: number; share: number; byGroup: number[] | null; exact: boolean; needsTable: boolean; classCounts: number[] | null; ms: number }
  | { id: number; ok: false; error: string; at: number }
  | { id: number; ok: 'loading'; what: string };

const tables = new Map<string, Promise<Uint8Array>>();
function table(url: string): Promise<Uint8Array> {
  let p = tables.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return r.arrayBuffer();
    }).then((b) => new Uint8Array(b));
    p.catch(() => tables.delete(url));
    tables.set(url, p);
  }
  return p;
}
const countsCache = new Map<string, number[]>();
function classCountsOf(url: string, t: Uint8Array, game: GameSlug, n: number): number[] {
  const key = `${url}#${n}`;
  let c = countsCache.get(key);
  if (!c) {
    const raw = new Array<number>(256).fill(0);
    for (let i = 0; i < t.length; i++) raw[t[i]]++;
    c = new Array<number>(n).fill(0);
    for (let b = 0; b < 256; b++) {
      if (!raw[b]) continue;
      const k = game === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS[b] : b;
      if (k != null && k < n) c[k] += raw[b];
    }
    countsCache.set(key, c);
  }
  return c;
}

const post = (m: DslCountRes) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);

self.onmessage = async (ev: MessageEvent<DslCountReq>) => {
  const q = ev.data;
  const t0 = performance.now();
  const parsed = parseHandDsl(q.text, q.game, { classes: q.classes, macros: q.macros });
  if (!parsed.ok) { post({ id: q.id, ok: false, error: parsed.error, at: parsed.at }); return; }
  try {
    let pre: Uint8Array | null = null;
    let postT: Uint8Array | null = null;
    if (q.preUrl) {
      if (!tables.has(q.preUrl)) post({ id: q.id, ok: 'loading', what: 'pre' });
      pre = await table(q.preUrl);
    }
    if (q.postUrl) postT = await table(q.postUrl);
    const nClasses = q.classes.length;
    const classCounts = pre && q.preUrl ? classCountsOf(q.preUrl, pre, q.game, nClasses) : null;
    const r = countHandDsl(parsed.ast, q.game, {
      classTable: pre, bucketMap: q.game === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS : null, nClasses, classCounts,
      groupTable: postT, groupMap: null, nGroups: postT ? q.nPost : undefined, dead: q.dead,
    });
    post({ id: q.id, ok: true, combos: r.combos, total: r.total, share: r.share, byGroup: r.byGroup, exact: r.exact, needsTable: r.needsTable, classCounts, ms: performance.now() - t0 });
  } catch (e) {
    post({ id: q.id, ok: false, error: e instanceof Error ? e.message : String(e), at: -1 });
  }
};
