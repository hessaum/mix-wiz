// Lab equity engine (SPEC §2.8 "Engine", "Policies", "Questions", D12). Owner: WP9. Runs inside the compute worker.
//
// Modes
// - exact: every player is an exact hand with a deterministic policy (pat / fixed k / keep), no history and no
//   require clause, and Π C(unseen, k_i) ≤ 2,000,000. Every draw outcome is enumerated (all equally likely).
// - mc: seeded sfc32 Monte Carlo. Hands of class / range / node players are sampled from per-class `.bin` index lists;
//   a trial whose hands collide is redrawn whole (exact conditional distribution). History rounds of sampled players are
//   simulated before the remaining rounds and a trial is rejected unless the player's policy drew exactly the recorded
//   count (an exact hand is the current hand: its history is informational); require clauses reject the same way
//   (acceptance rate reported). Stops at the sample budget, the time budget or SE < 0.1%. A request may run as parts
//   on the worker pool (`slot`; equityParts.ts / the worker client's fan-out); one engine runs one part.
//
// Policies: `f<k>` and `k:` fix the first remaining draw (f<k> on an exact hand: the best k-set by a nested CRN search
// against the actual opponents, seeded by the situation only, so it is deterministic; the chosen keep is printed, e.g.
// "P1 fixed D1 (keep 7-5-4-3)"); later draws follow the natural rule. Exact enumeration weights each leaf by its
// probability, so branches whose later natural draws differ in size stay correct.
//
// Split pots: win = scoop; tie = a genuinely shared half; halfLow / halfHigh = the player's share of each half actually
// awarded (Archie can award the whole pot to one side). eqDist: P1's equity conditional on each P2 hand (20 buckets).
// - tier-model: when the game's card-exact evaluator is not verified (D12): post-tier distributions through
//   `card_model.transition.t` and `card_model.equity.share` (no card removal; multiway rescales the product to 1).
//
// Common random numbers: the "hero" (the compared player, else P1) draws from the END of the shuffled stub and every
// other player from the FRONT, so the hero's alternative policies (Compare, Best discard, the max policy's inner runs)
// see the same opponents' final hands and the same replacement cards.
//
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2).
import type { GameSlug } from '../contracts/ids.ts';
import type { CardModel } from '../contracts/data.ts';
import type { Clause, DrawPolicy, EquityRequest, EquityResult, PlayerSpec, Question } from '../contracts/lab.ts';
import { cardFromId, tryCardId } from './cards.ts';
import { CLASS_CATALOG, SHORT } from './classes.ts';
import { POST_LABELS } from './postLabels.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from './lookup.ts';
import { sfc32 } from './rng.ts';
import { finishEquity, slotSeed, slotShare, type EquityFinishMeta, type EquityPartResult, type EquitySlot, type EquityStats } from './equityParts.ts';
import { compileHandDsl, dslNeeds, newDslHandFeat, parseHandDsl, setDslHandFeat, type DslWeightFn } from './handDsl.ts';
import { evalSupported } from './eval/index.ts';
import { handSizeOf, isSplitPotGame, makeShowdown } from './eval/award.ts';
import { badugiPostBucket4, badugiPreBucket4 } from './eval/badugi.ts';
import { deuceLowCode } from './eval/lowball.ts';
import { keepForDraw, keepMasks, naturalDrawOfClass, rankDiscardOptions, tierEquityVs } from './discard.ts';

export interface EquityBudget { maxMs: number; maxSamples: number }

type SolverPolicy = Extract<DrawPolicy, { kind: 'solver' }>;
type NodeSpec = Extract<PlayerSpec, { kind: 'node' }>;

/** Data the engine needs besides the request (supplied by the worker handler; tests pass tables read from disk). */
export interface EquityEnv {
  /** Raw `.bin` pre / post tables of the game (2,598,960 bytes, colex-indexed). Badugi needs none. */
  pre?: Uint8Array | null;
  post?: Uint8Array | null;
  /** Display pre classes in file order (default: the class catalogue). */
  classSlugs?: readonly string[] | null;
  /** `card_model` of the game: tier model, the fixed-k discard ranking and the nextDraw fallback. */
  cardModel?: CardModel | null;
  /** Borrowed natural σ per display class `[pat, d1, d2, d3]` (draws.oop of the game's cash-100 RangeFile). */
  naturalSigma?: readonly (readonly number[])[] | null;
  /** Solver σ per display class `[pat, d1, d2, d3]` at a node (policy `s:`); null when unavailable. */
  solverSigma?: (p: SolverPolicy) => readonly (readonly number[])[] | null;
  /** Reach-weighted class weights of a "From Study" player (per display class); null when unavailable. */
  nodeClassWeights?: (p: NodeSpec) => readonly number[] | null;
  /** User `$macro` library for range text. */
  dslMacros?: Readonly<Record<string, string>>;
  /** Overrides the D12 evaluator gate (tests). */
  evalOk?: boolean;
  /** Clock (ms). */
  now?: () => number;
}

/** Exact-mode outcome cap (§2.8). */
export const EXACT_MAX_OUTCOMES = 2_000_000;
/** MC stops once P1's standard error is below this (0.1%). */
export const EQUITY_SE_TARGET = 0.001;
/** Inner samples of the `max` policy (§1.3.1). */
export const MAX_POLICY_INNER = 2000;
/** Inner trials per batch of the `f<k>` keep search (it stops at a batch boundary once the leader is separated). */
export const POLICY_BATCH = 2000;
/** Paired z-score a keep must beat the natural keep by (and the leader every other keep by, to stop early). */
export const KEEP_SEP_Z = 2;
/** CRN trials used for Best discard / Next-draw. */
export const DISCARD_TRIALS = 20_000;
/** eqDist bucket count. */
export const EQ_DIST_BINS = 20;

// ───────────── combinatorics ─────────────
const BIN: number[][] = (() => {
  const t: number[][] = [];
  for (let n = 0; n <= 52; n++) { t.push([]); for (let k = 0; k <= 5; k++) t[n].push(k === 0 ? 1 : n === 0 ? 0 : t[n - 1][k - 1] + (k <= n - 1 ? t[n - 1][k] : 0)); }
  return t;
})();
const nck = (n: number, k: number): number => (k < 0 || n < k ? 0 : k <= 5 ? BIN[n][k] : NaN);
function nckBig(n: number, k: number): number { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return Math.round(r); }

/** Colex index of a hand (any order; 4 or 5 cards). */
function colexAny(h: ArrayLike<number>, o: number, n: number): number {
  const s = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = h[o + i];
    let j = i;
    while (j > 0 && s[j - 1] > v) { s[j] = s[j - 1]; j--; }
    s[j] = v;
  }
  let x = 0;
  for (let i = 0; i < n; i++) x += BIN[s[i]][i + 1];
  return x;
}
/** Writes the sorted ids of colex index `x` (n cards) into out[o..]. */
function unrankInto(x: number, n: number, out: Int32Array | number[], o: number): void {
  let a = 51;
  for (let i = n - 1; i >= 0; i--) {
    while (BIN[a][i + 1] > x) a--;
    out[o + i] = a;
    x -= BIN[a][i + 1];
    a--;
  }
}

// ───────────── per-game tables ─────────────
interface GameTables {
  game: GameSlug; size: number; nHands: number; slugs: string[]; nClasses: number; nTiers: number;
  classOfIdx(idx: number): number; tierOfIdx(idx: number): number; hasPost: boolean;
  lists: Uint32Array[] | null;
}
const listCache = new WeakMap<object, Uint32Array[]>();
let badugiPre: Uint8Array | null = null;

function buildTables(game: GameSlug, env: EquityEnv): GameTables {
  const size = handSizeOf(game);
  const nHands = nck(52, size);
  const slugs = [...(env.classSlugs ?? CLASS_CATALOG[game].map((c) => c.slug))];
  const nTiers = POST_LABELS[game]?.length ?? 10;
  let classOfIdx: (i: number) => number;
  let tierOfIdx: (i: number) => number;
  let hasPost: boolean;
  let key: object | null = null;
  if (game === 'badugi') {
    if (!badugiPre) {
      badugiPre = new Uint8Array(nHands);
      const h = [0, 0, 0, 0];
      for (let i = 0; i < nHands; i++) { unrankInto(i, 4, h, 0); badugiPre[i] = badugiPreBucket4(h); }
    }
    const bp = badugiPre;
    classOfIdx = (i) => bp[i];
    const h = [0, 0, 0, 0];
    tierOfIdx = (i) => { unrankInto(i, 4, h, 0); return badugiPostBucket4(h); };
    hasPost = true;
    key = bp;
  } else {
    const pre = env.pre ?? null;
    if (pre) {
      classOfIdx = game === 'deuce' ? (i) => DEUCE_PRE_BUCKET_TO_CLASS[pre[i]] ?? pre[i] : (i) => pre[i];
      key = pre;
    } else classOfIdx = () => -1;
    const post = env.post ?? null;
    tierOfIdx = post ? (i) => post[i] : () => -1;
    hasPost = !!post;
  }
  let lists: Uint32Array[] | null = null;
  if (key) {
    lists = listCache.get(key) ?? null;
    if (!lists) {
      const counts = new Uint32Array(64);
      for (let i = 0; i < nHands; i++) counts[classOfIdx(i)]++;
      lists = Array.from({ length: slugs.length }, (_, c) => new Uint32Array(counts[c] ?? 0));
      const fill = new Uint32Array(64);
      for (let i = 0; i < nHands; i++) { const c = classOfIdx(i); if (c < lists.length) lists[c][fill[c]++] = i; }
      listCache.set(key, lists);
    }
  }
  return { game, size, nHands, slugs, nClasses: slugs.length, nTiers, classOfIdx, tierOfIdx, hasPost, lists };
}

// ───────────── hand sources ─────────────
interface Source {
  exact: number[] | null;
  /** Samples a colex index (null when the range is empty). */
  sample: ((rand: () => number) => number) | null;
  /** Fraction of all dealt hands (exact: 1 / C(52,n)). */
  share: number;
  text: string;
}

function classMatches(slug: string, short: string | undefined, pats: readonly string[]): boolean {
  return pats.some((p) => {
    const q = p.replace(/^#/, '');
    if (q.endsWith('*')) return slug.startsWith(q.slice(0, -1));
    return q === slug || (short != null && q === short);
  });
}

function classSource(t: GameTables, weights: readonly number[], text: string): Source {
  if (!t.lists) throw new Error(`${t.game}: the pre table is needed for class ranges`);
  const lists = t.lists;
  const cum: number[] = [];
  let tot = 0;
  let combos = 0;
  for (let c = 0; c < t.nClasses; c++) {
    const w = Math.max(0, weights[c] ?? 0) * (lists[c]?.length ?? 0);
    tot += w;
    combos += Math.min(1, Math.max(0, weights[c] ?? 0)) * (lists[c]?.length ?? 0);
    cum.push(tot);
  }
  if (!(tot > 0)) return { exact: null, sample: null, share: 0, text };
  return {
    exact: null, text, share: combos / t.nHands,
    sample: (rand) => {
      const x = rand() * tot;
      let c = 0;
      while (c < cum.length - 1 && cum[c] <= x) c++;
      const l = lists[c];
      return l[Math.floor(rand() * l.length)];
    },
  };
}

interface RangeScan { idx: Uint32Array; cum: Float64Array | null; share: number }
const rangeCache = new Map<string, RangeScan>();

function scanSampler(scan: RangeScan): (rand: () => number) => number {
  const { idx, cum } = scan;
  if (!cum) return (rand) => idx[Math.floor(rand() * idx.length)];
  return (rand) => {
    const x = rand() * cum[cum.length - 1];
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] <= x) lo = m + 1; else hi = m; }
    return idx[lo];
  };
}

/** Builds a range index from (colex, weight) pairs. */
class ScanSink {
  idxs: number[] = [];
  ws: number[] = [];
  allOne = true;
  sumW = 0;
  add(i: number, w: number): void { if (w > 0) { this.idxs.push(i); this.ws.push(w); if (w !== 1) this.allOne = false; this.sumW += Math.min(1, w); } }
  done(nHands: number): RangeScan {
    let cum: Float64Array | null = null;
    if (!this.allOne) { cum = new Float64Array(this.ws.length); let s = 0; for (let j = 0; j < this.ws.length; j++) { s += this.ws[j]; cum[j] = s; } }
    return { idx: Uint32Array.from(this.idxs), cum, share: this.sumW / nHands };
  }
}

/** Every hand, one compiled-weight call each (needed when the range names exact hands: the weight depends on the colex). */
function scanAllHands(t: GameTables, fn: DslWeightFn): RangeScan {
  const feat = newDslHandFeat();
  const sink = new ScanSink();
  const ids = t.size === 5 ? [0, 0, 0, 0, 0] : [0, 0, 0, 0];
  let i = 0;
  const visit = () => { setDslHandFeat(feat, ids, t.classOfIdx(i), i); sink.add(i, fn(feat)); i++; };
  if (t.size === 5) {
    for (let e = 4; e < 52; e++) for (let d = 3; d < e; d++) for (let c = 2; c < d; c++) for (let b = 1; b < c; b++) for (let a = 0; a < b; a++) { ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d; ids[4] = e; visit(); }
  } else {
    for (let d = 3; d < 52; d++) for (let c = 2; c < d; c++) for (let b = 1; b < c; b++) for (let a = 0; a < b; a++) { ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d; visit(); }
  }
  return sink.done(t.nHands);
}

const SUIT_SUBSETS: number[][] = [[0], [1, 2, 4, 8], [3, 5, 6, 9, 10, 12], [7, 11, 13, 14], [15]];
/**
 * Fast index for ranges that name no exact hand. Their compiled weight reads only the rank multiset, the flush flag,
 * the number of suits and (class / percent items) the display class, so the hands are walked rank multiset by rank
 * multiset and the weight is evaluated once per (multiset, flush, suit count, class) — a few thousand calls instead of
 * C(52, n). `equity.test.ts` checks it against `scanAllHands` on ranges of every kind.
 */
function scanByRankClass(t: GameTables, fn: DslWeightFn, useClass: boolean): RangeScan {
  const n = t.size;
  const feat = newDslHandFeat();
  const sink = new ScanSink();
  const memo = new Float64Array(2 * 5 * 65);
  const stamp = new Int32Array(2 * 5 * 65);
  let gen = 0;
  const groups: { r: number; c: number }[] = [];
  const ids = new Array<number>(n).fill(0);
  const fill = (g: number, pos: number, colex: number, suitMask: number): void => {
    if (g === groups.length) {
      const sc = (suitMask & 1) + ((suitMask >> 1) & 1) + ((suitMask >> 2) & 1) + ((suitMask >> 3) & 1);
      const flush = n >= 5 && sc === 1 ? 1 : 0;
      const cls = useClass ? t.classOfIdx(colex) : -1;
      if (cls > 63) { setDslHandFeat(feat, ids, cls, colex); sink.add(colex, fn(feat)); return; }
      const k = (flush * 5 + sc) * 65 + cls + 1;
      if (stamp[k] !== gen) { setDslHandFeat(feat, ids, cls, colex); memo[k] = fn(feat); stamp[k] = gen; }
      sink.add(colex, memo[k]);
      return;
    }
    const { r, c } = groups[g];
    for (const m of SUIT_SUBSETS[c]) {
      let x = colex;
      let p = pos;
      for (let su = 0; su < 4; su++) if (m & (1 << su)) { const id = r * 4 + su; ids[p] = id; x += BIN[id][p + 1]; p++; }
      fill(g + 1, p, x, suitMask | m);
    }
  };
  const multiset = (left: number, minRank: number): void => {
    if (left === 0) { gen++; fill(0, 0, 0, 0); return; }
    for (let r = minRank; r < 13; r++) {
      for (let c = 1; c <= Math.min(4, left); c++) {
        groups.push({ r, c });
        multiset(left - c, r + 1);
        groups.pop();
      }
    }
  };
  multiset(n, 0);
  return sink.done(t.nHands);
}

/** A DSL range player: the matching hands with their weights in [0, 1], indexed once per (game, text) and cached. */
function rangeSource(t: GameTables, text: string, env: EquityEnv): Source {
  const short = SHORT[t.game] ?? [];
  const label = CLASS_CATALOG[t.game];
  const parsed = parseHandDsl(text, t.game, { classes: t.slugs.map((slug, i) => ({ slug, short: short[i], label: label.find((c) => c.slug === slug)?.label })), macros: env.dslMacros });
  if (!parsed.ok) throw new Error(`Range: ${parsed.error} (at ${parsed.at})`);
  const key = `${t.game}|${t.lists ? 'T' : '-'}|${parsed.text}`;
  let hit = rangeCache.get(key);
  if (!hit) {
    const shares = t.lists ? t.lists.map((l) => l.length / t.nHands) : null;
    const fn: DslWeightFn = compileHandDsl(parsed.ast, { classShares: shares });
    const needs = dslNeeds(parsed.ast);
    hit = needs.exact ? scanAllHands(t, fn) : scanByRankClass(t, fn, needs.classes);
    rangeCache.set(key, hit);
    if (rangeCache.size > 6) rangeCache.delete(rangeCache.keys().next().value as string);
  }
  if (!hit.idx.length) return { exact: null, sample: null, share: 0, text };
  return { exact: null, text, share: hit.share, sample: scanSampler(hit) };
}

/** Test hook: the range index both ways (fast multiset walk and the per-hand scan), as sorted colex → weight. */
export function rangeIndexForTest(game: GameSlug, text: string, env: EquityEnv, slow: boolean): Map<number, number> {
  const t = buildTables(game, env);
  const short = SHORT[game] ?? [];
  const parsed = parseHandDsl(text, game, { classes: t.slugs.map((slug, i) => ({ slug, short: short[i] })) });
  if (!parsed.ok) throw new Error(parsed.error);
  const fn = compileHandDsl(parsed.ast, { classShares: t.lists ? t.lists.map((l) => l.length / t.nHands) : null });
  const scan = slow ? scanAllHands(t, fn) : scanByRankClass(t, fn, dslNeeds(parsed.ast).classes);
  const out = new Map<number, number>();
  scan.idx.forEach((x, j) => out.set(x, scan.cum ? scan.cum[j] - (j ? scan.cum[j - 1] : 0) : 1));
  return out;
}

function parseCardsStrict(cards: readonly string[], what: string): number[] {
  return cards.map((c) => {
    const id = tryCardId(c);
    if (id == null) throw new Error(`${what}: invalid card "${c}"`);
    return id;
  });
}

// ───────────── policies ─────────────
interface PolicyCtx { hand: number[]; cls: number; round: number; first: boolean; rand: () => number }
type PolicyFn = (c: PolicyCtx) => number[];

const rkv = (id: number): number => (id >> 2) + 2;
/** Made low hand and its top card for the heuristic presets (deuce / badeucy: 2-7, others ace-low); null = not made. */
function madeLowTop(game: GameSlug, hand: readonly number[]): number | null {
  if (game === 'deuce' || game === 'badeucy') {
    if (hand.length !== 5) return null;
    const code = deuceLowCode(hand);
    if (code >> 20 !== 0) return null; // pair, straight, flush … (category ≠ high card)
    return Math.max(...hand.map(rkv));
  }
  const vals = hand.map((c) => (rkv(c) === 14 ? 1 : rkv(c)));
  if (game === 'badugi') {
    const suits = new Set(hand.map((c) => c & 3));
    return new Set(vals).size === 4 && suits.size === 4 ? Math.max(...vals) : null;
  }
  return new Set(vals).size === 5 ? Math.max(...vals) : null;
}

const ACE_LOW_TEXT: readonly GameSlug[] = ['a5', 'badacey', 'archie', 'badugi'];
/** Kept cards in rank form as the Lab prints them ("7-5-4-3"; ace low in the ace-to-five games). */
export function keepText(game: GameSlug, ids: readonly number[]): string {
  const aceLow = ACE_LOW_TEXT.includes(game);
  return ids.map((c) => { const r = rkv(c); return aceLow && r === 14 ? 1 : r; }).sort((a, b) => b - a).map((r) => 'A23456789TJQKA'[r - 1]).join('-');
}

const HEURISTIC_TEXT: Record<'break9' | 'neverBreak8' | 'pat10', string> = {
  break9: 'heuristic: break 9-low or worse',
  neverBreak8: 'heuristic: never break 8s',
  pat10: 'heuristic: pat 10-low or better',
};

const sampleK = (row: readonly number[] | undefined, rand: () => number): number => {
  if (!row) return 0;
  let tot = 0;
  for (let k = 0; k < 4; k++) tot += Math.max(0, row[k] ?? 0);
  if (!(tot > 0)) return 0;
  let x = rand() * tot;
  for (let k = 0; k < 4; k++) { x -= Math.max(0, row[k] ?? 0); if (x < 0) return k; }
  return 3;
};

// ───────────── result accumulation ─────────────
/** Open-addressing table: non-negative int key → (Σ w·x, Σ w·x², Σ w). Used for eqDist (one slot per opponent hand). */
class SumTable {
  keys = new Int32Array(1024).fill(-1);
  sum = new Float64Array(1024);
  sum2 = new Float64Array(1024);
  w = new Float64Array(1024);
  size = 0;
  add(key: number, x: number, w: number): void {
    if ((this.size + 1) * 2 > this.keys.length) this.grow();
    const mask = this.keys.length - 1;
    let h = (Math.imul(key, 0x9e3779b1) >>> 0) & mask;
    while (this.keys[h] !== -1 && this.keys[h] !== key) h = (h + 1) & mask;
    if (this.keys[h] === -1) { this.keys[h] = key; this.size++; }
    this.sum[h] += w * x;
    this.sum2[h] += w * x * x;
    this.w[h] += w;
  }
  private grow(): void {
    const { keys, sum, sum2, w } = this;
    const n = keys.length * 2;
    this.keys = new Int32Array(n).fill(-1);
    this.sum = new Float64Array(n);
    this.sum2 = new Float64Array(n);
    this.w = new Float64Array(n);
    this.size = 0;
    for (let j = 0; j < keys.length; j++) {
      if (keys[j] < 0) continue;
      const mask = n - 1;
      let h = (Math.imul(keys[j], 0x9e3779b1) >>> 0) & mask;
      while (this.keys[h] !== -1) h = (h + 1) & mask;
      this.keys[h] = keys[j]; this.sum[h] = sum[j]; this.sum2[h] = sum2[j]; this.w[h] = w[j]; this.size++;
    }
  }
}

interface Acc {
  /** Total weight (MC: trials; exact: probability mass, 1 when complete). */
  n: number;
  /** Exact leaves enumerated (the reported sample count in exact mode). */
  leaves: number;
  sum: Float64Array; sum2: Float64Array; win: Float64Array; tie: Float64Array; scoop: Float64Array; low: Float64Array;
  /** Split games: total weight of the low / high halves actually awarded (Archie may award one half, or none, of it). */
  lowAw: number; highAw: number;
  tiers: Float64Array[]; how: number; groups: SumTable | null; classes: Map<number, [number, number]>;
}
function newAcc(P: number, nTiers: number, eqDist: boolean): Acc {
  return {
    n: 0, leaves: 0, sum: new Float64Array(P), sum2: new Float64Array(P), win: new Float64Array(P), tie: new Float64Array(P), scoop: new Float64Array(P),
    low: new Float64Array(P), lowAw: 0, highAw: 0, tiers: Array.from({ length: P }, () => new Float64Array(nTiers)), how: 0,
    groups: eqDist ? new SumTable() : null, classes: new Map(),
  };
}

/** Players, hands, history and per-round snapshots of one trial. */
interface Trial {
  start: Int32Array; idx: Int32Array; cls: Int32Array; hands: Int32Array; drew: Int8Array; snaps: Int32Array; exhausted: boolean;
}

export interface EquityRun {
  /** Runs for at most `maxMs` and returns the current estimate (`done` once finished; a split part carries `part`). */
  step(maxMs: number): EquityPartResult & { done: boolean };
  readonly done: boolean;
  /**
   * Role in a split request (equityParts.ts): 'solo' runs the whole request (no slot, one part, or a request that cannot
   * be split, in part 0); 'part' runs its share of an MC request; 'skip' has nothing to do (unsplittable, part > 0).
   */
  readonly role: 'solo' | 'part' | 'skip';
}

interface Opts { req: EquityRequest; seed: number; budget: EquityBudget; env: EquityEnv; slot: EquitySlot | null }

/** Short label of a draw policy ("fixed D1", "pat", "heuristic: …"). */
export function drawPolicyLabel(p: DrawPolicy): string {
  switch (p.kind) {
    case 'pat': return 'pat';
    case 'fixed': return p.k === 0 ? 'pat' : `fixed D${p.k}`;
    case 'keep': return `keep ${p.keep.join('')}`; // card ids: the game is unknown here (the engine prints rank form)
    case 'solver': return 'solver σ';
    case 'maxEquity': return 'max equity';
    case 'natural': return 'natural draw';
    case 'heuristic': return HEURISTIC_TEXT[p.id];
  }
}

/**
 * Cheap pre-run validation (no tables, no sampling): the first problem as a sentence, or null when the request can run.
 * Covers what would otherwise surface as an engine failure: player count, cards (format, hand size, duplicates, cards
 * held twice), class slugs of the game, range syntax, keep policies (exact hand, kept cards from the hand), and player
 * indexes of Compare / How often / Require clauses. The worker handler runs it first and rejects with
 * "Invalid input: …" (an input error: retrying cannot help).
 */
export function validateEquityRequest(req: EquityRequest, macros?: Readonly<Record<string, string>>): string | null {
  const g = req.game;
  const catalog = CLASS_CATALOG[g];
  if (!catalog) return `Unknown game "${g}"`;
  const P = req.players.length;
  if (P < 2) return 'Equity needs at least two players';
  if (P > 6) return 'At most six players';
  const size = handSizeOf(g);
  for (const d of req.dead) if (tryCardId(d) == null) return `Dead cards: invalid card "${d}"`;
  const short = SHORT[g] ?? [];
  const holder = new Map<number, number>();
  const hands: (number[] | null)[] = [];
  for (let i = 0; i < P; i++) {
    const p = req.players[i];
    const who = `P${i + 1}`;
    hands.push(null);
    switch (p.kind) {
      case 'hand': {
        const ids: number[] = [];
        for (const c of p.cards) { const id = tryCardId(c); if (id == null) return `${who}: invalid card "${c}"`; ids.push(id); }
        if (ids.length !== size) return `${who}: ${g} hands hold ${size} cards`;
        if (new Set(ids).size !== ids.length) return `${who}: duplicate card`;
        for (const id of ids) {
          const h = holder.get(id);
          if (h != null) return `${cardFromId(id)} is held by P${h + 1} and ${who}`;
          holder.set(id, i);
        }
        hands[i] = ids;
        break;
      }
      case 'classes': {
        if (!p.classes.length) return `${who}: no class selected`;
        for (const { key } of p.classes) if (!catalog.some((c, j) => classMatches(c.slug, short[j], [key]))) return `${who}: "${key}" is not a class of this game (${g})`;
        break;
      }
      case 'range': {
        const r = parseHandDsl(p.text, g, { classes: catalog.map((c, j) => ({ slug: c.slug, short: short[j], label: c.label })), macros });
        if (!r.ok) return `${who}: ${r.error}`;
        break;
      }
      case 'node': break;
    }
  }
  const checkPolicy = (pol: DrawPolicy | null, i: number): string | null => {
    if (pol?.kind !== 'keep') return null;
    const h = hands[i];
    if (!h) return `P${i + 1}: keep needs an exact hand`;
    for (const c of pol.keep) { const id = tryCardId(c); if (id == null || !h.includes(id)) return `P${i + 1}: kept card ${c} is not in the hand`; }
    return null;
  };
  for (let i = 0; i < P; i++) { const e = checkPolicy(req.players[i].policy, i); if (e) return e; }
  const cp = req.comparePolicy;
  if (cp) {
    if (cp.player < 0 || cp.player >= P) return `Compare: there is no P${cp.player + 1}`;
    const e = checkPolicy(cp.policy, cp.player);
    if (e) return `Compare: ${e}`;
  }
  const clauses = [...(req.require ?? []), ...(req.howOften?.clauses ?? [])];
  if (req.howOften && (req.howOften.player < 0 || req.howOften.player >= P)) return `How often: there is no P${req.howOften.player + 1}`;
  for (const c of clauses) if (c.p < 0 || c.p >= P) return `Clause: there is no P${c.p + 1}`;
  return null;
}

/**
 * Builds the engine for one request; `step` advances it (worker: ~100 ms slices between cancel checks). With `slot`
 * (count > 1) it runs one part of a split request: an MC run without eqDist / Next-draw takes its `slotShare` of
 * `budget.maxSamples` (and of the Best-discard trials) with the seed `slotSeed(seed, slot)`, stops early at the SE
 * target scaled by √count (so the merged SE meets it), and streams mergeable accumulators; anything else runs whole
 * in part 0 while the other parts skip. Setup (exact plan, sequential-deal pilot, `max` / `f<k>` keeps) uses the request
 * seed in every part, so all parts resolve the same policies.
 */
export function createEquityRun(req: EquityRequest, seed: number, budget: EquityBudget, env: EquityEnv = {}, slot: EquitySlot | null = null): EquityRun {
  return new Engine({ req, seed, budget, env, slot });
}

/** Exact / MC / tier-model equity (§2.8), synchronously; `onProgress` gets an estimate every ~100 ms. */
export function computeEquity(req: EquityRequest, seed: number, budget: EquityBudget, onProgress?: (r: EquityResult) => void, env: EquityEnv = {}): EquityResult {
  const run = createEquityRun(req, seed, budget, env);
  for (;;) {
    const r = run.step(100);
    if (r.done) { const { done, ...res } = r; void done; return res; }
    onProgress?.(r);
  }
}

class Engine implements EquityRun {
  done = false;
  private readonly o: Opts;
  private readonly g: GameSlug;
  private readonly t: GameTables;
  private readonly size: number;
  private readonly P: number;
  private readonly R: number;
  private readonly startRound: number[];
  /** History of each sampled player (null for exact hands and players without one). */
  private readonly hist: (readonly number[] | null)[];
  private readonly sources: Source[] = [];
  private readonly policies: PolicyFn[] = [];
  private readonly policyText: string[] = [];
  private readonly warnings: string[] = [];
  private readonly hero: number;
  private altPolicy: PolicyFn | null = null;
  private altText = '';
  private readonly showdown: (buf: ArrayLike<number>, n: number, out: Float64Array, outLow?: Float64Array) => void;
  private rand: () => number;
  role: 'solo' | 'part' | 'skip' = 'solo';
  /** This run's share of the request (all of it unless it is a split part). */
  private maxSamples: number;
  private seTarget = EQUITY_SE_TARGET;
  private bdTarget: number;
  private readonly now: () => number;
  private readonly t0: number;
  private mode: 'exact' | 'mc' | 'tier-model';
  private readonly acc: Acc;
  private attempts = 0;
  private rejected = 0;
  private collisions = 0;
  private exactGen: Generator<void> | null = null;
  private prepared = false;
  private readonly want: Set<Question>;
  // CRN extras
  private cmp = { n: 0, sum: 0, sum2: 0, sumAlt: 0 };
  private bd: { masks: number[]; n: number; sum: Float64Array; sum2: Float64Array } | null = null;
  private reservoir: Int32Array[] = [];
  private tierModel: EquityResult | null = null;
  private auxLeft = 0;
  // scratch
  private readonly out: Float64Array;
  private readonly outLow: Float64Array;
  private readonly finals: Int32Array;
  private trial: Trial;
  private stub = new Int32Array(64);
  private front = 0;
  private end = 0;
  private muck: number[] = [];
  private readonly used = new Uint8Array(52);
  private seqDeal = false;
  private readonly dead: number[];

  constructor(o: Opts) {
    this.o = o;
    const { req, env } = o;
    this.g = req.game;
    this.size = handSizeOf(req.game);
    this.now = env.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.t0 = this.now();
    this.rand = sfc32(o.seed >>> 0);
    this.maxSamples = o.budget.maxSamples;
    this.bdTarget = Math.min(DISCARD_TRIALS, o.budget.maxSamples);
    this.want = new Set(req.questions);
    if (req.players.length < 2) throw new Error('Equity needs at least two players');
    if (req.players.length > 6) throw new Error('At most six players');
    this.P = req.players.length;
    this.hero = req.comparePolicy?.player ?? 0;
    this.t = buildTables(req.game, env);
    this.showdown = makeShowdown(req.game);
    this.out = new Float64Array(this.P);
    this.outLow = new Float64Array(this.P);
    this.finals = new Int32Array(this.P * this.size);
    this.dead = parseCardsStrict(req.dead, 'Dead cards');
    // History constrains sampled players only: an exact hand is the CURRENT hand (its history is the past, §2.8
    // "applied to the sampled hand"), so it starts at the first remaining round and nothing about it is rejected.
    this.hist = req.players.map((p) => (p.kind !== 'hand' && p.history?.length ? p.history : null));
    const H = Math.max(0, ...this.hist.map((h) => h?.length ?? 0));
    this.R = H + req.drawsRemaining;
    this.startRound = this.hist.map((h) => H - (h?.length ?? 0));
    req.players.forEach((p, i) => {
      if (p.kind === 'hand' && p.history?.length) this.warnings.push(`P${i + 1}: an exact hand is the current hand — its draw history is informational and rejects nothing`);
    });
    this.acc = newAcc(this.P, this.t.nTiers, this.want.has('eqDist'));
    this.trial = this.newTrial();

    const exactCount = req.players.filter((p) => p.kind === 'hand').length;
    req.players.forEach((p, i) => {
      this.sources.push(this.sourceOf(p, i));
      const pol = this.defaultPolicy(p, exactCount);
      const { fn, text } = this.policyOf(pol, i);
      this.policies.push(fn);
      this.policyText.push(`P${i + 1} ${this.R - this.startRound[i] <= 0 && !this.hist[i] ? 'no draw' : text}`);
    });
    const held = new Set<number>();
    for (const src of this.sources) for (const c of src.exact ?? []) { if (held.has(c)) throw new Error(`Two players hold the same card (${cardFromId(c)})`); held.add(c); }
    if (req.comparePolicy) {
      const { fn, text } = this.policyOf(req.comparePolicy.policy, req.comparePolicy.player);
      this.altPolicy = fn;
      this.altText = `P${req.comparePolicy.player + 1} ${text}`;
      if (this.R === 0) this.warnings.push('Compare: no draws remain, both policies stand pat');
    }
    if (this.want.has('research')) this.warnings.push('Research is read from the solution file (equity_research), not simulated');

    const evalOk = env.evalOk ?? evalSupported(req.game);
    if (!evalOk) {
      this.mode = 'tier-model';
      this.warnings.push(`Card-exact evaluator for ${req.game} not yet verified — showing tier-model equity (no card removal)`);
      this.applySlot();
      return;
    }
    const ex = this.exactPlan();
    if (req.method === 'mc') this.mode = 'mc';
    else if (ex.ok) this.mode = 'exact';
    else {
      this.mode = 'mc';
      if (req.method === 'exact') this.warnings.push(`Exact not possible (${ex.reason}); running Monte Carlo`);
    }
    if (this.mode === 'mc' && this.sources.filter((s) => !s.exact).length >= 2) {
      // pilot: with many sampled players almost every whole deal collides; deal sequentially instead
      const rand = sfc32((o.seed ^ 0x9e3779b9) >>> 0);
      let ok = 0;
      for (let k = 0; k < 400; k++) if (this.deal(rand)) ok++;
      if (ok < 20) {
        this.seqDeal = true;
        this.warnings.push('Many players: hands are dealt one player at a time (card removal between ranges is approximate)');
      }
    }
    const p1 = this.sources[0].exact;
    if ((this.want.has('bestDiscard') || this.want.has('nextDraw')) && !p1) this.warnings.push('Best discard and Next-draw map need an exact P1 hand');
    if (this.want.has('bestDiscard') && p1 && this.R > 0) {
      if (this.hero !== 0) this.warnings.push('Best discard is skipped while comparing another player');
      else if (this.startRound[0] !== 0 || this.R - this.startRound[0] < 1) this.warnings.push('Best discard needs P1 to draw next');
      else { const masks = keepMasks(this.size); this.bd = { masks, n: 0, sum: new Float64Array(masks.length), sum2: new Float64Array(masks.length) }; }
    }
    if (this.want.has('nextDraw') && this.R === 0) this.warnings.push('Next-draw map needs at least one draw remaining');
    if (this.mode === 'exact' && (this.bd || (this.want.has('nextDraw') && p1 && this.R > 0))) this.auxLeft = Math.min(DISCARD_TRIALS, o.budget.maxSamples);
    this.applySlot();
  }

  /** Splits the MC budget for a part of a fanned-out request (createEquityRun), or marks the part solo / skip. */
  private applySlot(): void {
    const slot = this.o.slot;
    if (!slot || slot.count <= 1) return;
    // eqDist (per-opponent-hand means) and Next-draw (a reservoir of final hands) do not merge from sums
    const splittable = this.mode === 'mc' && !this.want.has('eqDist') && !this.want.has('nextDraw');
    if (!splittable) { this.role = slot.index === 0 ? 'solo' : 'skip'; if (this.role === 'skip') this.done = true; return; }
    this.role = 'part';
    this.rand = sfc32(slotSeed(this.o.seed, slot));
    this.maxSamples = slotShare(this.o.budget.maxSamples, slot);
    this.bdTarget = slotShare(Math.min(DISCARD_TRIALS, this.o.budget.maxSamples), slot);
    this.seTarget = EQUITY_SE_TARGET * Math.sqrt(slot.count);
  }

  // ── setup ──
  private newTrial(): Trial {
    const P = this.P;
    const S = this.size;
    const R = Math.max(1, this.R);
    return { start: new Int32Array(P * S), idx: new Int32Array(P), cls: new Int32Array(P), hands: new Int32Array(P * S), drew: new Int8Array(P * R).fill(-1), snaps: new Int32Array(P * R * S), exhausted: false };
  }

  private sourceOf(p: PlayerSpec, i: number): Source {
    const t = this.t;
    switch (p.kind) {
      case 'hand': {
        const ids = parseCardsStrict(p.cards, `P${i + 1}`);
        if (ids.length !== this.size) throw new Error(`P${i + 1}: ${this.g} hands hold ${this.size} cards`);
        if (new Set(ids).size !== ids.length) throw new Error(`P${i + 1}: duplicate card`);
        return { exact: ids, sample: null, share: 1 / t.nHands, text: p.cards.join('') };
      }
      case 'classes': {
        const w = new Array<number>(t.nClasses).fill(0);
        const short = SHORT[this.g] ?? [];
        for (const { key, weight } of p.classes) {
          let hit = false;
          t.slugs.forEach((s, c) => { if (classMatches(s, short[c], [key])) { w[c] = Math.max(w[c], weight); hit = true; } });
          if (!hit) throw new Error(`P${i + 1}: unknown class "${key}"`);
        }
        return classSource(t, w, p.classes.map((c) => `#${c.key}`).join(','));
      }
      case 'range': return rangeSource(t, p.text, this.o.env);
      case 'node': {
        const w = this.o.env.nodeClassWeights?.(p) ?? null;
        if (!w) {
          this.warnings.push(`P${i + 1}: the Study range is not available here — using every dealt hand`);
          return classSource(t, new Array<number>(t.nClasses).fill(1), 'any');
        }
        return classSource(t, w, 'study range');
      }
    }
  }

  private defaultPolicy(p: PlayerSpec, exactCount: number): DrawPolicy {
    if (p.policy) return p.policy;
    if (p.kind === 'hand') {
      if (p.discards && p.discards.length) return { kind: 'keep', keep: p.cards.filter((c) => !p.discards?.includes(c)) };
      return exactCount === 1 ? { kind: 'maxEquity' } : { kind: 'pat' };
    }
    return { kind: 'natural' };
  }

  private naturalK(cls: number, rand: () => number): number {
    const g = this.g;
    if (g === 'deuce' || g === 'a5' || g === 'badugi') return naturalDrawOfClass(g, cls);
    const row = this.o.env.naturalSigma?.[cls];
    return row ? sampleK(row, rand) : naturalDrawOfClass(g, cls);
  }

  private policyOf(pol: DrawPolicy, i: number): { fn: PolicyFn; text: string } {
    const g = this.g;
    const size = this.size;
    const natural: PolicyFn = (c) => keepForDraw(g, c.hand, this.naturalK(c.cls, c.rand));
    const borrowed = !(g === 'deuce' || g === 'a5' || g === 'badugi');
    const naturalText = borrowed ? (this.o.env.naturalSigma ? 'natural draw (borrowed σ)' : 'natural draw (rule)') : 'natural draw';
    switch (pol.kind) {
      case 'pat': return { fn: (c) => c.hand, text: 'pat' };
      case 'fixed': {
        const k = pol.k;
        return {
          // `f<k>` fixes the FIRST remaining draw only; later rounds follow the natural keep rule (as `k:` and `max` do)
          fn: (c) => {
            if (!c.first) return natural(c);
            if (k === 0) return c.hand;
            if (this.sources[i].exact) return this.bestKeep(i, k);
            return keepForDraw(g, c.hand, k);
          },
          text: k === 0 ? 'pat' : `fixed D${k}`,
        };
      }
      case 'keep': {
        const keep = parseCardsStrict(pol.keep, `P${i + 1} keep`);
        const src = this.sources[i];
        if (!src.exact) throw new Error(`P${i + 1}: keep needs an exact hand`);
        if (keep.some((c) => !src.exact?.includes(c))) throw new Error(`P${i + 1}: kept cards must come from the hand`);
        return { fn: (c) => (c.first ? keep : natural(c)), text: keep.length === size ? 'pat' : `keep ${keepText(g, keep)}` };
      }
      case 'natural': return { fn: natural, text: naturalText };
      case 'heuristic': {
        if (g === 'high' || g === 'archie') {
          this.warnings.push(`P${i + 1}: ${HEURISTIC_TEXT[pol.id]} is defined for lowball games; using the natural draw`);
          return { fn: natural, text: naturalText };
        }
        const id = pol.id;
        return {
          fn: (c) => {
            const top = madeLowTop(g, c.hand);
            if (top == null) return natural(c);
            if (id === 'pat10') return top <= 10 ? c.hand : keepForDraw(g, c.hand, 1);
            if (top <= 8) return c.hand;
            const base = keepForDraw(g, c.hand, 1);
            if (id === 'break9') return base;
            // never break 8s: 9-low or worse is broken only for a smooth draw (the kept four ≤ 7)
            const lowTop = Math.max(...base.map((x) => (rkv(x) === 14 ? (g === 'deuce' || g === 'badeucy' ? 14 : 1) : rkv(x))));
            return lowTop <= 7 ? base : c.hand;
          },
          text: HEURISTIC_TEXT[id],
        };
      }
      case 'solver': {
        const sig = this.o.env.solverSigma?.(pol) ?? null;
        if (!sig) {
          this.warnings.push(`P${i + 1}: solver σ unavailable here — using the natural draw`);
          return { fn: natural, text: naturalText };
        }
        return { fn: (c) => { const row = sig[c.cls]; return keepForDraw(g, c.hand, row && row.some((x) => x > 0) ? sampleK(row, c.rand) : this.naturalK(c.cls, c.rand)); }, text: 'solver σ' };
      }
      case 'maxEquity': {
        if (!this.sources[i].exact) {
          this.warnings.push(`P${i + 1}: max equity needs an exact hand — using the natural draw`);
          return { fn: natural, text: naturalText };
        }
        return { fn: (c) => (c.first ? this.bestKeep(i, null) : natural(c)), text: 'max equity' };
      }
    }
  }

  private keepCache = new Map<number, number[]>();
  /**
   * Keep set of an exact hand chosen by nested Monte Carlo against the actual opponents (common random numbers: every
   * candidate is scored on the same deals and the same replacement cards): `k = null` is the `max` policy (all keep
   * sets, ≤ MAX_POLICY_INNER inner trials, §1.3.1), a number is policy `f<k>` (the best k-set, i.e. the Best discard
   * ranking restricted to k, with the same CRN trial budget as that ranking: batches of POLICY_BATCH up to
   * DISCARD_TRIALS, stopping early once the leader is separated from every other k-set).
   * The natural keep (`keepForDraw`) is the null choice: another keep replaces it only when it beats it by more than
   * KEEP_SEP_Z paired standard errors, so a noisy near tie never flips the keep (7s5d4c3h9s f1 keeps 7-5-4-3).
   * Runs before the first real trial (it reuses the engine's trial state). Its random stream depends only on the
   * situation (not the run's seed), so the chosen keep is deterministic, as §2.8 asks of `f<k>`.
   */
  private bestKeep(i: number, k: number | null): number[] {
    const key = i * 8 + (k ?? 7);
    const hit = this.keepCache.get(key);
    if (hit) return hit;
    const hand = this.sources[i].exact as number[];
    const S = this.size;
    const masks = keepMasks(S).filter((m) => k == null || S - popcount(m) === k);
    const keepOf = (m: number) => hand.filter((_, j) => m & (1 << j));
    const rand = sfc32((0x5eed_7a11 ^ Math.imul(colexAny(hand, 0, S) + 1, 0x9e3779b1) ^ key) >>> 0);
    const natural = keepForDraw(this.g, hand, k ?? this.naturalK(this.classOfHand(hand, 0), rand));
    // provisional value while the inner run evaluates (re-entrant policy calls)
    this.keepCache.set(key, natural);
    if (masks.length === 1) this.keepCache.set(key, keepOf(masks[0]));
    if (masks.length <= 1) return this.keepCache.get(key) as number[];
    let natMask = 0;
    natural.forEach((c) => { natMask |= 1 << hand.indexOf(c); });
    const nat = masks.indexOf(natMask);
    const M = masks.length;
    const cap = k == null ? MAX_POLICY_INNER : DISCARD_TRIALS;
    const xs = new Float32Array(cap * M);
    let n = 0;
    let tries = 0;
    let pick = -1;
    while (n < cap && tries < cap * 50) {
      tries++;
      if (this.runTrial(rand, false, i) !== 'ok') continue;
      const shares = this.heroVariants(i, masks, null);
      if (!shares) continue;
      xs.set(shares, n * M);
      n++;
      if (n === cap || (n % POLICY_BATCH === 0)) {
        const d = decideKeep(xs, n, M, nat);
        pick = d.pick;
        if (d.settled) break;
      }
    }
    if (n > 0 && n % POLICY_BATCH !== 0 && n !== cap) pick = decideKeep(xs, n, M, nat).pick;
    if (pick >= 0) this.keepCache.set(key, keepOf(masks[pick]));
    return this.keepCache.get(key) as number[];
  }

  private exactPlan(): { ok: boolean; outcomes: number; reason: string } {
    const req = this.o.req;
    if (req.require?.length) return { ok: false, outcomes: 0, reason: 'require clauses reject trials' };
    if (this.hist.some((h) => h)) return { ok: false, outcomes: 0, reason: 'history rejects trials' };
    let unseen = 52;
    const used = new Set<number>(this.dead);
    for (const s of this.sources) { if (!s.exact) return { ok: false, outcomes: 0, reason: 'not every player is an exact hand' }; s.exact.forEach((c) => used.add(c)); }
    unseen -= used.size;
    let outcomes = 1;
    const exactCount = req.players.length;
    // fixed / keep decide the first draw; later rounds use the natural rule, deterministic unless it samples a borrowed σ
    const naturalDet = this.g === 'deuce' || this.g === 'a5' || this.g === 'badugi' || !this.o.env.naturalSigma;
    const firstOnly = (pol: DrawPolicy) => pol.kind === 'fixed' || pol.kind === 'keep';
    const kFirst = (pol: DrawPolicy): number | null => (pol.kind === 'pat' ? 0 : pol.kind === 'fixed' ? pol.k : pol.kind === 'keep' ? this.size - pol.keep.length : null);
    const laterMax = Math.min(3, this.size - 1);
    for (let i = 0; i < this.P; i++) {
      const pol = this.defaultPolicy(req.players[i], exactCount);
      const k = kFirst(pol);
      if (k == null) return { ok: false, outcomes: 0, reason: `P${i + 1} policy is not deterministic` };
      if (firstOnly(pol) && this.R > 1 && !naturalDet) return { ok: false, outcomes: 0, reason: 'later draws follow a sampled natural σ' };
      for (let r = 0; r < this.R; r++) {
        // later rounds of fixed / keep: bounded by the largest natural draw
        const kr = r === 0 || !firstOnly(pol) ? k : laterMax;
        outcomes *= nckBig(unseen, kr);
        unseen -= kr;
      }
    }
    if (req.comparePolicy) {
      const a = req.comparePolicy.policy;
      if (kFirst(a) == null || (firstOnly(a) && this.R > 1 && !naturalDet)) return { ok: false, outcomes, reason: 'the compared policy is not deterministic' };
    }
    if (unseen < 0) return { ok: false, outcomes, reason: 'not enough cards' };
    return outcomes <= EXACT_MAX_OUTCOMES ? { ok: true, outcomes, reason: '' } : { ok: false, outcomes, reason: `${outcomes.toLocaleString('en-US')} outcomes (> 2,000,000)` };
  }

  // ── hands ──
  private classOfHand(h: ArrayLike<number>, o: number): number { return this.t.classOfIdx(colexAny(h, o, this.size)); }
  private tierOfHand(h: ArrayLike<number>, o: number): number { return this.t.tierOfIdx(colexAny(h, o, this.size)); }

  /** Deals starting hands; 'collide' when sampled hands overlap (the whole trial is redrawn). */
  private deal(rand: () => number): boolean {
    const S = this.size;
    const tr = this.trial;
    this.used.fill(0);
    for (const d of this.dead) this.used[d] = 1;
    // exact hands first (their own discards may also be listed as dead)
    for (let i = 0; i < this.P; i++) {
      const ex = this.sources[i].exact;
      if (!ex) continue;
      for (let j = 0; j < S; j++) {
        const c = ex[j];
        if (this.used[c] === 2) throw new Error('Two players hold the same card');
        this.used[c] = 2;
        tr.start[i * S + j] = c;
      }
      tr.idx[i] = 0;
    }
    for (let i = 0; i < this.P; i++) {
      const src = this.sources[i];
      if (src.exact) continue;
      if (!src.sample) throw new Error(`P${i + 1}: the range is empty`);
      let tries = 0;
      for (;;) {
        const x = src.sample(rand);
        tr.idx[i] = x;
        unrankInto(x, S, tr.start, i * S);
        let clash = false;
        for (let j = 0; j < S; j++) if (this.used[tr.start[i * S + j]]) { clash = true; break; }
        if (!clash) break;
        // whole-trial rejection is exact; sequential dealing (redraw only this player) is the multiway fallback
        if (!this.seqDeal || ++tries > 500) return false;
      }
      for (let j = 0; j < S; j++) this.used[tr.start[i * S + j]] = 2;
    }
    return true;
  }

  private shuffleStub(rand: () => number): void {
    let L = 0;
    for (let c = 0; c < 52; c++) if (!this.used[c]) this.stub[L++] = c;
    for (let i = L - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const x = this.stub[i]; this.stub[i] = this.stub[j]; this.stub[j] = x; }
    this.front = 0;
    this.end = L;
    this.muck.length = 0;
  }

  private refill(rand: () => number): void {
    const pool = [...this.stub.subarray(this.front, this.end), ...this.muck];
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const x = pool[i]; pool[i] = pool[j]; pool[j] = x; }
    if (pool.length > this.stub.length) this.stub = new Int32Array(pool.length + 16);
    this.stub.set(pool);
    this.front = 0;
    this.end = pool.length;
    this.muck = [];
    this.trial.exhausted = true;
  }

  /**
   * Plays player i's rounds. Returns false when a history count is not met. `fromEnd`: the hero's side of the stub.
   * `override`: keep mask for the player's first round (CRN variants); `strict`: fail instead of refilling.
   */
  private playPlayer(i: number, rand: () => number, fromEnd: boolean, policy: PolicyFn, override: number | null, strict: boolean, hand: Int32Array, o: number, record: boolean): boolean {
    const S = this.size;
    const R = this.R;
    const hist = this.hist[i];
    const tr = this.trial;
    const cur: number[] = new Array<number>(S);
    for (let j = 0; j < S; j++) cur[j] = tr.start[i * S + j];
    for (let r = this.startRound[i]; r < R; r++) {
      const first = r === this.startRound[i];
      let keep: number[];
      if (first && override != null) keep = cur.filter((_, j) => override & (1 << j));
      else keep = policy({ hand: cur, cls: this.classOfHand(cur, 0), round: r, first, rand });
      const k = S - keep.length;
      const hr = r - this.startRound[i];
      if (hist && hr < hist.length && hist[hr] !== k) return false;
      if (record) tr.drew[i * Math.max(1, R) + r] = k;
      if (k > 0) {
        if (this.end - this.front < k) { if (strict) return false; this.refill(rand); }
        for (const c of cur) if (!keep.includes(c)) this.muck.push(c);
        for (let j = 0; j < keep.length; j++) cur[j] = keep[j];
        for (let j = keep.length; j < S; j++) cur[j] = fromEnd ? this.stub[--this.end] : this.stub[this.front++];
      }
      if (record) for (let j = 0; j < S; j++) tr.snaps[(i * Math.max(1, R) + r) * S + j] = cur[j];
    }
    for (let j = 0; j < S; j++) hand[o + j] = cur[j];
    return true;
  }

  /** One trial: deal, play (others from the front, hero from the end), check clauses. Leaves finals in `trial.hands`. */
  private runTrial(rand: () => number, record: boolean, hero = this.hero): 'ok' | 'collide' | 'reject' {
    if (!this.deal(rand)) return 'collide';
    const tr = this.trial;
    tr.exhausted = false;
    for (let i = 0; i < this.P; i++) tr.cls[i] = this.classOfHand(tr.start, i * this.size);
    if (record) tr.drew.fill(-1);
    this.shuffleStub(rand);
    this.heroSeed = (rand() * 4294967296) >>> 0;
    for (let i = 0; i < this.P; i++) {
      if (i === hero) continue;
      if (!this.playPlayer(i, rand, false, this.policies[i], null, false, tr.hands, i * this.size, record)) return 'reject';
    }
    this.frontAfterOthers = this.front;
    this.endBeforeHero = this.end;
    if (!this.playPlayer(hero, mulberry(this.heroSeed), true, this.policies[hero], null, false, tr.hands, hero * this.size, record)) return 'reject';
    if (record && this.o.req.require?.length && !this.clausesHold(this.o.req.require)) return 'reject';
    return 'ok';
  }
  private heroSeed = 0;
  private frontAfterOthers = 0;
  private endBeforeHero = 0;

  /** Hero's pot share under each keep-mask variant (or an alternative policy), same opponents; null when the trial cannot be replayed. */
  private heroVariants(hero: number, masks: number[] | null, alt: PolicyFn | null): Float64Array | null {
    const tr = this.trial;
    if (tr.exhausted) return null;
    const S = this.size;
    const fin = this.finals;
    fin.set(tr.hands);
    const variants = masks ? masks.length : 1;
    const res = new Float64Array(variants);
    const saveMuck = this.muck.length;
    for (let v = 0; v < variants; v++) {
      this.front = this.frontAfterOthers;
      this.end = this.endBeforeHero;
      const pol = alt ?? this.policies[hero];
      const ok = this.playPlayer(hero, mulberry(this.heroSeed), true, pol, masks ? masks[v] : null, true, fin, hero * S, false);
      this.muck.length = saveMuck;
      if (!ok || this.end < this.front) return null;
      this.showdown(fin, this.P, this.out);
      res[v] = this.out[hero];
    }
    return res;
  }

  private clausesHold(cs: readonly Clause[]): boolean {
    const S = this.size;
    const tr = this.trial;
    const R = Math.max(1, this.R);
    for (const c of cs) {
      const p = c.p;
      if (p < 0 || p >= this.P) return false;
      switch (c.pred) {
        case 'classAt': {
          const cls = tr.cls[p];
          const short = SHORT[this.g]?.[cls];
          if (cls < 0 || !classMatches(this.t.slugs[cls] ?? '', short, c.classes)) return false;
          break;
        }
        case 'contains': {
          let hit = false;
          for (let j = 0; j < S; j++) if ((tr.start[p * S + j] >> 2) + 2 === c.rank) hit = true;
          if (!hit) return false;
          break;
        }
        case 'drew': {
          const r = c.round - 1;
          if (r < 0 || r >= this.R || tr.drew[p * R + r] !== c.k) return false;
          break;
        }
        case 'tierAfter': {
          const r = c.round - 1;
          if (r < 0 || r >= this.R || tr.drew[p * R + r] < 0) return false;
          const tier = this.tierOfHand(tr.snaps, (p * R + r) * S);
          if (tier < 0 || tier > c.tierAtMost) return false;
          break;
        }
      }
    }
    return true;
  }

  /** Adds the trial's showdown to the accumulators (MC: weight 1; exact: the leaf's probability). */
  private record(w = 1): void {
    const P = this.P;
    const S = this.size;
    const tr = this.trial;
    const a = this.acc;
    const split = isSplitPotGame(this.g);
    const out = this.out;
    const outLow = this.outLow;
    this.showdown(tr.hands, P, out, outLow);
    a.n += w;
    let lowTot = 0;
    let highTot = 0;
    if (split) {
      for (let i = 0; i < P; i++) { lowTot += outLow[i]; highTot += out[i] - outLow[i]; }
      a.lowAw += w * lowTot;
      a.highAw += w * highTot;
    }
    for (let i = 0; i < P; i++) {
      const s = out[i];
      a.sum[i] += w * s;
      a.sum2[i] += w * s * s;
      if (s > 1 - 1e-9) { a.win[i] += w; a.scoop[i] += w; }
      else if (split) {
        // a tie is a genuinely shared half; winning one half outright and losing the other is neither win nor tie
        const lo = outLow[i];
        const hi = s - lo;
        if ((lo > 1e-9 && lo < lowTot - 1e-9) || (hi > 1e-9 && hi < highTot - 1e-9)) a.tie[i] += w;
      } else if (s > 1e-9) a.tie[i] += w;
      if (split) a.low[i] += w * outLow[i];
      if (this.want.has('tiers') && this.t.hasPost) { const t = this.tierOfHand(tr.hands, i * S); if (t >= 0) a.tiers[i][t] += w; }
    }
    // eqDist: P1's equity conditional on each P2 hand (slot = P2's dealt hand; other players averaged over)
    if (a.groups) a.groups.add(this.sources[1].exact ? 0 : tr.idx[1], out[0], w);
    if (this.want.has('classTable')) {
      const gr = a.classes.get(tr.cls[0]) ?? [0, 0];
      gr[0] += w * out[0]; gr[1] += w;
      a.classes.set(tr.cls[0], gr);
    }
    const how = this.o.req.howOften;
    if (how && how.clauses.length && this.clausesHold(how.clauses)) a.how += w;
  }

  private extras(): void {
    const tr = this.trial;
    if (this.altPolicy && !tr.exhausted) {
      const base = this.out[this.hero];
      const alt = this.heroVariants(this.hero, null, this.altPolicy);
      if (alt) { const d = alt[0] - base; this.cmp.n++; this.cmp.sum += d; this.cmp.sum2 += d * d; this.cmp.sumAlt += alt[0]; }
    }
    if (this.bd && this.bd.n < this.bdTarget) {
      const v = this.heroVariants(0, this.bd.masks, null);
      if (v) { this.bd.n++; for (let m = 0; m < v.length; m++) { this.bd.sum[m] += v[m]; this.bd.sum2[m] += v[m] * v[m]; } }
    }
    if (this.want.has('nextDraw') && this.sources[0].exact && this.R > 0 && this.reservoir.length < 4000) {
      this.reservoir.push(Int32Array.from(tr.hands));
    }
  }

  // ── stepping ──
  step(maxMs: number): EquityPartResult & { done: boolean } {
    if (this.done) return { ...this.result(), done: true };
    const stopAt = this.now() + maxMs;
    const deadline = this.t0 + this.o.budget.maxMs;
    if (this.mode === 'tier-model') {
      this.tierModel = this.runTierModel();
      this.done = true;
      return { ...this.tierModel, done: true };
    }
    if (!this.prepared) {
      this.prepared = true;
      // the max policy's inner runs use the engine's trial state, so they run before the first real trial
      // the resolved keep is printed with the policy ("P1 fixed D1 (keep 7-5-4-3)")
      const prep = (pol: DrawPolicy, i: number): string | null => {
        if (!this.sources[i].exact || this.R - this.startRound[i] <= 0) return null;
        let keep: number[] | null = null;
        if (pol.kind === 'maxEquity') keep = this.bestKeep(i, null);
        else if (pol.kind === 'fixed' && pol.k > 0) keep = this.bestKeep(i, pol.k);
        if (!keep) return null;
        return keep.length === this.size ? ' (pat)' : ` (keep ${keepText(this.g, keep)})`;
      };
      const exactCount = this.o.req.players.filter((p) => p.kind === 'hand').length;
      this.o.req.players.forEach((p, i) => { const t = prep(this.defaultPolicy(p, exactCount), i); if (t) this.policyText[i] += t; });
      if (this.o.req.comparePolicy) { const t = prep(this.o.req.comparePolicy.policy, this.o.req.comparePolicy.player); if (t) this.altText += t; }
    }
    if (this.mode === 'exact') this.stepExact(stopAt);
    else this.stepMc(stopAt);
    if (this.now() >= deadline && !this.done) {
      this.done = true;
      if (this.mode === 'exact') this.warnings.push('Time budget reached before the enumeration finished; the result is partial');
    }
    return { ...this.result(), done: this.done };
  }

  private stepMc(stopAt: number): void {
    const max = this.maxSamples;
    const rand = this.rand;
    let iter = 0;
    while (this.acc.n < max) {
      if ((++iter & 63) === 0 && this.now() >= stopAt) return;
      this.attempts++;
      const r = this.runTrial(rand, true);
      if (r === 'collide') {
        this.collisions++;
        if (this.collisions > 1e6 && this.acc.n === 0) { this.giveUp(); return; }
        continue;
      }
      if (r === 'reject') { this.rejected++; if (this.rejected > 2e6 && this.acc.n < 10) { this.giveUp(); return; } continue; }
      this.record();
      this.extras();
      if (this.acc.n >= 2000 && (this.acc.n & 255) === 0 && this.se0() < this.seTarget && !this.needsMore()) { this.done = true; return; }
    }
    this.done = true;
  }

  /** Stops a run that cannot collect samples, blaming the clauses / history when any trial was dealt but rejected. */
  private giveUp(): void {
    this.warnings.push(this.rejected > 0 ? 'Almost every trial is rejected — widen the range or change the policy' : 'The ranges leave no legal deal');
    this.done = true;
  }

  /** CRN extras still collecting (Best discard keeps sampling until its own target). */
  private needsMore(): boolean { return !!this.bd && this.bd.n < this.bdTarget; }

  private stepExact(stopAt: number): void {
    let iter = 0;
    while (this.exactPhase === 'main' || this.exactPhase === 'alt') {
      if (!this.exactGen) {
        for (let i = 0; i < this.P; i++) this.trial.start.set(this.sources[i].exact as number[], i * this.size);
        this.used.fill(0);
        for (const d of this.dead) this.used[d] = 1;
        for (let i = 0; i < this.P; i++) for (const c of this.sources[i].exact as number[]) this.used[c] = 1;
        for (let i = 0; i < this.P; i++) this.trial.cls[i] = this.classOfHand(this.trial.start, i * this.size);
        const pols = [...this.policies];
        if (this.exactPhase === 'alt' && this.altPolicy) pols[this.hero] = this.altPolicy;
        this.exactGen = this.enumerate(pols, this.exactPhase === 'alt');
      }
      for (;;) {
        if ((++iter & 511) === 0 && this.now() >= stopAt) return;
        if (this.exactGen.next().done) break;
      }
      this.exactGen = null;
      this.exactPhase = this.exactPhase === 'main' && this.altPolicy ? 'alt' : 'aux';
    }
    // auxiliary CRN Monte Carlo for Best discard / Next-draw (32 keep sets × outcomes would not fit the exact cap)
    while (this.auxLeft > 0) {
      if ((++iter & 63) === 0 && this.now() >= stopAt) return;
      const saved = this.trial;
      this.trial = this.auxTrial ?? (this.auxTrial = this.newTrial());
      const r = this.runTrial(this.rand, false, 0);
      if (r === 'ok') {
        this.showdown(this.trial.hands, this.P, this.out);
        if (this.bd) { const v = this.heroVariants(0, this.bd.masks, null); if (v) { this.bd.n++; for (let m = 0; m < v.length; m++) { this.bd.sum[m] += v[m]; this.bd.sum2[m] += v[m] * v[m]; } } }
        if (this.want.has('nextDraw') && this.reservoir.length < 4000) this.reservoir.push(Int32Array.from(this.trial.hands));
        this.auxLeft--;
      }
      this.trial = saved;
    }
    this.done = true;
  }
  private exactPhase: 'main' | 'alt' | 'aux' = 'main';
  private altSum = 0;
  private altN = 0;
  private auxTrial: Trial | null = null;

  /** Exact enumeration: every player in seat order draws every round; all k-subsets of the remaining cards. */
  private *enumerate(pols: PolicyFn[], altMode: boolean): Generator<void> {
    const S = this.size;
    const P = this.P;
    const R = this.R;
    const tr = this.trial;
    const cur: number[][] = [];
    for (let i = 0; i < P; i++) cur.push(Array.from(tr.start.subarray(i * S, i * S + S)));
    const avail = new Uint8Array(52);
    for (let c = 0; c < 52; c++) avail[c] = this.used[c] ? 0 : 1;
    const steps: { i: number; r: number }[] = [];
    for (let r = 0; r < R; r++) for (let i = 0; i < P; i++) steps.push({ i, r });
    const hero = this.hero;
    // leaves are weighted by their probability (Π 1 / C(pool, k)): later natural draws may differ in size per branch
    const leaf = (w: number) => {
      for (let i = 0; i < P; i++) for (let j = 0; j < S; j++) tr.hands[i * S + j] = cur[i][j];
      if (altMode) { this.showdown(tr.hands, P, this.out); this.altSum += w * this.out[hero]; this.altN += w; } else { this.record(w); this.acc.leaves++; }
    };
    const classOf = (h: number[]) => this.classOfHand(h, 0);
    const rand = this.rand;
    const rec = function* (s: number, w: number): Generator<void> {
      if (s === steps.length) {
        leaf(w);
        yield;
        return;
      }
      const { i, r } = steps[s];
      const hand = cur[i];
      const keep = pols[i]({ hand, cls: classOf(hand), round: r, first: r === 0, rand });
      const k = S - keep.length;
      tr.drew[i * Math.max(1, R) + r] = k;
      if (k === 0) { yield* rec(s + 1, w); return; }
      const saved = [...hand];
      const pool: number[] = [];
      for (let c = 0; c < 52; c++) if (avail[c]) pool.push(c);
      const idx = new Int32Array(k);
      for (let j = 0; j < k; j++) idx[j] = j;
      if (k > pool.length) return;
      const wc = w / nckBig(pool.length, k);
      for (;;) {
        for (let j = 0; j < keep.length; j++) hand[j] = keep[j];
        for (let j = 0; j < k; j++) { hand[keep.length + j] = pool[idx[j]]; avail[pool[idx[j]]] = 0; }
        for (let j = 0; j < S; j++) tr.snaps[(i * Math.max(1, R) + r) * S + j] = hand[j];
        yield* rec(s + 1, wc);
        for (let j = 0; j < k; j++) avail[pool[idx[j]]] = 1;
        let x = k - 1;
        while (x >= 0 && idx[x] === pool.length - k + x) x--;
        if (x < 0) break;
        idx[x]++;
        for (let j = x + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
      }
      for (let j = 0; j < S; j++) hand[j] = saved[j];
    };
    yield* rec(0, 1);
  }


  private se0(): number {
    const a = this.acc;
    if (a.n < 2) return Infinity;
    const m = a.sum[0] / a.n;
    const v = Math.max(0, a.sum2[0] / a.n - m * m);
    return Math.sqrt(v / a.n);
  }

  // ── tier model ──
  private runTierModel(): EquityResult {
    const cm = this.o.env.cardModel;
    const base: EquityResult = { method: 'tier-model', samples: 0, se: null, players: [], policyText: this.policyText, warnings: this.warnings };
    if (!cm) { this.warnings.push('Tier model needs the card model of the game'); base.players = this.sources.map(() => ({ equity: NaN, win: NaN, tie: NaN })); return base; }
    if (this.R > 1) this.warnings.push('The tier model covers one draw; later draws are ignored');
    const dists = this.o.req.players.map((p, i) => this.tierDistOf(p, i, cm));
    const share = cm.equity.share;
    const P = this.P;
    const eq = new Array<number>(P).fill(0);
    for (let i = 0; i < P; i++) {
      for (let t = 0; t < dists[i].length; t++) {
        if (!dists[i][t]) continue;
        let prod = 1;
        for (let j = 0; j < P; j++) {
          if (j === i) continue;
          let e = 0;
          for (let u = 0; u < dists[j].length; u++) e += dists[j][u] * (share[t]?.[u] ?? 0);
          prod *= e;
        }
        eq[i] += dists[i][t] * prod;
      }
    }
    const tot = eq.reduce((s, x) => s + x, 0);
    if (P > 2) this.warnings.push('Multiway tier model: product of heads-up shares, rescaled to sum to 1 (approximation)');
    base.players = eq.map((e, i) => ({ equity: tot > 0 ? e / tot : 1 / P, win: tot > 0 ? e / tot : 1 / P, tie: 0, tiers: this.want.has('tiers') ? Array.from(dists[i]) : undefined }));
    if (this.want.has('bestDiscard') && this.sources[0].exact && this.t.hasPost) {
      const opp = dists[1];
      const tierOf = (ids: ArrayLike<number>) => this.t.tierOfIdx(colexAny(ids, 0, this.size));
      const h = this.sources[0].exact;
      base.bestDiscard = rankDiscardOptions(this.g, h.map(cardFromId), this.dead.filter((d) => !h.includes(d)).map(cardFromId), Float64Array.from(opp), share, { tierOf, nTiers: this.t.nTiers });
    }
    return base;
  }

  /** Post-tier distribution of a player under the card model (exact hands: own bucket; ranges: class mix by prior). */
  private tierDistOf(p: PlayerSpec, i: number, cm: CardModel): Float64Array {
    const nT = cm.equity.share.length;
    const out = new Float64Array(nT);
    const bucketW = new Float64Array(cm.pre_prior.length);
    const src = this.sources[i];
    const g = this.g;
    const toDisplay = (b: number) => (g === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS[b] ?? b : b);
    if (src.exact) {
      const idx = colexAny(src.exact, 0, this.size);
      if (this.R === 0) { const t = this.t.tierOfIdx(idx); if (t >= 0) out[t] = 1; return out; }
      const b = g === 'badugi' ? badugiPreBucket4(src.exact) : (this.o.env.pre?.[idx] ?? -1);
      if (b >= 0) bucketW[b] = 1;
    } else {
      // class weights from a sampled estimate of the source (cheap and exact enough for class mixes)
      const rand = sfc32(0x7e1e5 + i);
      const counts = new Float64Array(this.t.nClasses);
      for (let s = 0; s < 4000 && src.sample; s++) counts[this.t.classOfIdx(src.sample(rand))]++;
      for (let b = 0; b < bucketW.length; b++) {
        const c = toDisplay(b);
        let denom = 0;
        for (let bb = 0; bb < bucketW.length; bb++) if (toDisplay(bb) === c) denom += cm.pre_prior[bb];
        bucketW[b] = denom > 0 ? (counts[c] ?? 0) * cm.pre_prior[b] / denom : 0;
      }
    }
    const pol = this.defaultPolicy(p, this.o.req.players.filter((x) => x.kind === 'hand').length);
    let tot = 0;
    for (let b = 0; b < bucketW.length; b++) {
      if (!bucketW[b]) continue;
      const cls = toDisplay(b);
      const ks = new Float64Array(4);
      if (this.R === 0 || pol.kind === 'pat') ks[0] = 1;
      else if (pol.kind === 'fixed') ks[pol.k] = 1;
      else if (pol.kind === 'keep') ks[Math.min(3, this.size - pol.keep.length)] = 1;
      else if (pol.kind === 'solver') { const row = this.o.env.solverSigma?.(pol)?.[cls]; if (row) row.forEach((v, k) => { if (k < 4) ks[k] = v; }); else ks[naturalDrawOfClass(g, cls)] = 1; }
      else if (g !== 'deuce' && g !== 'a5' && g !== 'badugi' && this.o.env.naturalSigma?.[cls]) this.o.env.naturalSigma[cls].forEach((v, k) => { if (k < 4) ks[k] = v; });
      else ks[naturalDrawOfClass(g, cls)] = 1;
      const ksum = ks.reduce((s, x) => s + x, 0) || 1;
      for (let k = 0; k < 4; k++) {
        if (!ks[k]) continue;
        const row = cm.transition.t[b]?.[k];
        if (!row) continue;
        for (let t = 0; t < nT; t++) { const v = bucketW[b] * (ks[k] / ksum) * (row[t] ?? 0); out[t] += v; tot += v; }
      }
    }
    if (tot > 0) for (let t = 0; t < nT; t++) out[t] /= tot;
    return out;
  }

  // ── result ──
  /** The accumulators as plain additive sums (what a split part ships and the merge adds up). */
  private stats(): EquityStats {
    const a = this.acc;
    const bd = this.bd;
    return {
      n: a.n, rejected: this.rejected, sum: Array.from(a.sum), sum2: Array.from(a.sum2), win: Array.from(a.win), tie: Array.from(a.tie),
      scoop: Array.from(a.scoop), low: Array.from(a.low), lowAw: a.lowAw, highAw: a.highAw, tiers: a.tiers.map((t) => Array.from(t)), how: a.how,
      classes: [...a.classes.entries()].map(([c, [x, k]]) => [c, x, k]), cmp: { ...this.cmp },
      bd: bd ? { n: bd.n, sum: Array.from(bd.sum), sum2: Array.from(bd.sum2) } : null,
    };
  }

  private finishMeta(): EquityFinishMeta {
    const how = this.o.req.howOften;
    const hand = this.sources[0].exact;
    return {
      split: isSplitPotGame(this.g),
      tiers: !this.want.has('tiers') ? 'off' : this.t.hasPost ? 'on' : 'noPost',
      howPlayer: how && how.clauses.length ? how.player : null,
      rejecting: !!this.o.req.require?.length || this.hist.some((h) => h),
      classSlugs: this.want.has('classTable') ? [...this.t.slugs] : null,
      compare: this.altPolicy ? { text: this.altText, hero: this.hero } : null,
      bdRows: this.bd && hand
        ? this.bd.masks.map((m) => {
          const disc = hand.filter((_, x) => !(m & (1 << x)));
          return { keep: hand.filter((_, x) => m & (1 << x)).map(cardFromId), discard: disc.map(cardFromId), k: disc.length };
        })
        : null,
    };
  }

  result(): EquityPartResult {
    if (this.tierModel) return this.tierModel;
    const a = this.acc;
    const P = this.P;
    const n = a.n;
    const mc = this.mode !== 'exact';
    const stats = this.stats();
    const meta = this.finishMeta();
    const res: EquityPartResult = finishEquity(stats, meta, {
      method: mc ? 'mc' : 'exact', samples: mc ? n : a.leaves, se: mc ? (Number.isFinite(this.se0()) ? this.se0() : null) : (this.done ? 0 : null),
      warnings: this.warnings, policyText: this.policyText,
    });
    const warnings = res.warnings;
    const players = res.players;
    if (a.groups && n) {
      const g = a.groups;
      const bins = new Array<number>(EQ_DIST_BINS).fill(0);
      let within = 0;
      let dof = 0;
      for (let j = 0; j < g.keys.length; j++) {
        if (g.keys[j] < 0) continue;
        const c = g.w[j];
        const m = g.sum[j] / c;
        bins[Math.min(EQ_DIST_BINS - 1, Math.max(0, Math.floor(m * EQ_DIST_BINS + 1e-9)))] += c / n;
        if (c > 1) { within += Math.max(0, g.sum2[j] - (g.sum[j] * g.sum[j]) / c); dof += c - 1; }
      }
      res.eqDist = { bins };
      if (P > 2) warnings.push('Equity distribution: P1 vs each P2 hand, the other players averaged over');
      // per-hand means from few trials spread the bars; warn when their noise exceeds one bucket (5 pp)
      if (this.mode === 'mc' && g.size > 1 && dof > 0 && Math.sqrt(within / dof / (n / g.size)) > 1 / EQ_DIST_BINS) {
        warnings.push(`Equity distribution: ≈ ${Math.max(1, Math.round(n / g.size))} trials per opponent hand, so the bars are widened by noise; raise the sample budget`);
      }
    }
    if (this.altPolicy && !mc && this.altN) {
      res.compare = { policyText: this.altText, equity: this.altSum / this.altN, se: 0, delta: this.altSum / this.altN - players[this.hero].equity };
    }
    if (this.want.has('nextDraw') && this.reservoir.length && this.sources[0].exact) {
      const nd = this.nextDraw();
      res.nextDraw = nd.cells;
      res.nextDrawKeep = nd.core.map(cardFromId);
    }
    if (this.role === 'part' && this.o.slot) {
      res.part = { kind: 'part', index: this.o.slot.index, count: this.o.slot.count, stats, meta, warnings: [...this.warnings], policyText: [...this.policyText] };
    }
    return res;
  }

  /**
   * P1 drawing one to its 1-card core: per catchable card, the tier (exact `.bin` lookup), the equity vs the sampled
   * opponents' final hands, and `p`, the probability of catching it given those hands (cards the opponents hold are
   * not live). Cells are per rank (suit null, equity weighted by `p` over the suits) unless suits matter: always in
   * High / Badeucy / Badacey / Archie / Badugi, and in 2-7 / A-5 whenever the suits of some rank make different tiers
   * (a 4-flush core). Per-suit output is the full 52-card grid, suit-major rows in the game's rank order; held / dead
   * cards there carry tier −1, equity NaN and p 0. `p` sums to 1 over the cells (Σ p·equity = the expected equity).
   * Also returns the core it drew to (reported as `EquityResult.nextDrawKeep`).
   */
  private nextDraw(): { cells: NextDrawCell[]; core: number[] } {
    const S = this.size;
    const P = this.P;
    const hand = this.sources[0].exact as number[];
    const pol = this.o.req.players[0].policy;
    let core: number[];
    if (pol?.kind === 'keep' && pol.keep.length === S - 1) core = parseCardsStrict(pol.keep, 'P1 keep');
    else core = this.bd?.n ? this.bestCoreFromBd(hand) : keepForDraw(this.g, hand, 1);
    const blocked = new Set([...hand, ...this.dead]);
    const buf = new Int32Array(P * S);
    const out = new Float64Array(P);
    const tierOf = new Int32Array(52).fill(-1);
    const sumOf = new Float64Array(52);
    const mOf = new Float64Array(52);
    let mTot = 0;
    for (let c = 0; c < 52; c++) {
      if (blocked.has(c)) continue;
      const fin = [...core, c];
      tierOf[c] = this.t.hasPost ? this.tierOfHand(fin, 0) : -1;
      for (const opp of this.reservoir) {
        let clash = false;
        for (let i = 1; i < P && !clash; i++) for (let j = 0; j < S; j++) if (opp[i * S + j] === c || core.includes(opp[i * S + j])) { clash = true; break; }
        if (clash) continue;
        buf.set(opp);
        for (let j = 0; j < S; j++) buf[j] = fin[j];
        this.showdown(buf, P, out);
        sumOf[c] += out[0];
        mOf[c]++;
      }
      mTot += mOf[c];
    }
    const order = rankOrderOf(this.g);
    const id = (rank: number, suit: number) => (rank - 2) * 4 + suit;
    let suits = this.g === 'high' || this.g === 'badeucy' || this.g === 'badacey' || this.g === 'archie' || this.g === 'badugi';
    if (!suits) {
      for (const r of order) {
        let t0 = -2;
        for (let su = 0; su < 4; su++) {
          const c = id(r, su);
          if (blocked.has(c)) continue;
          if (t0 === -2) t0 = tierOf[c]; else if (tierOf[c] !== t0) suits = true;
        }
      }
    }
    const pOf = (m: number) => (mTot > 0 ? m / mTot : 0);
    if (suits) {
      const cells: NextDrawCell[] = [];
      for (let su = 0; su < 4; su++) for (const r of order) {
        const c = id(r, su);
        cells.push(blocked.has(c)
          ? { rank: r, suit: su, tier: -1, equity: NaN, p: 0 }
          : { rank: r, suit: su, tier: tierOf[c], equity: mOf[c] ? sumOf[c] / mOf[c] : NaN, p: pOf(mOf[c]) });
      }
      return { cells, core };
    }
    const cells: NextDrawCell[] = [];
    for (const r of order) {
      let s = 0;
      let m = 0;
      let tier = -1;
      let live = 0;
      for (let su = 0; su < 4; su++) {
        const c = id(r, su);
        if (blocked.has(c)) continue;
        live++;
        tier = tierOf[c];
        s += sumOf[c];
        m += mOf[c];
      }
      if (!live) continue;
      cells.push({ rank: r, suit: null, tier, equity: m ? s / m : NaN, p: pOf(m) });
    }
    return { cells, core };
  }

  private bestCoreFromBd(hand: number[]): number[] {
    const bd = this.bd as NonNullable<Engine['bd']>;
    let best = -1;
    let bestEq = -Infinity;
    bd.masks.forEach((m, j) => { if (popcount(m) === hand.length - 1 && bd.sum[j] > bestEq) { bestEq = bd.sum[j]; best = m; } });
    return best < 0 ? keepForDraw(this.g, hand, 1) : hand.filter((_, x) => best & (1 << x));
  }
}

/** One Next-draw cell: the contract's fields with `p` (catch probability) always set. */
type NextDrawCell = NonNullable<EquityResult['nextDraw']>[number] & { p: number };

/** Catch-map rank order (the order the Catch map lays cells out): 2-7 low ranks up, High aces first, ace-low games A first. */
function rankOrderOf(game: GameSlug): number[] {
  if (game === 'high') return [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
  if (game === 'deuce' || game === 'badeucy') return [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  return [14, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
}

function popcount(x: number): number { let c = 0; while (x) { x &= x - 1; c++; } return c; }

/** Small fast PRNG for the hero's private policy stream (replayed identically for every CRN variant). */
/**
 * Keep decision from CRN inner trials `xs` (n rows × M keep sets): the leader (highest mean, the natural keep on a tie)
 * is picked when it is the natural keep or beats it by more than KEEP_SEP_Z paired standard errors, else the natural
 * keep. `settled`: the leader is separated from every other keep set (more trials would not change the pick).
 */
export function decideKeep(xs: ArrayLike<number>, n: number, M: number, nat: number): { pick: number; settled: boolean } {
  const mean = new Float64Array(M);
  for (let t = 0; t < n; t++) for (let m = 0; m < M; m++) mean[m] += xs[t * M + m];
  for (let m = 0; m < M; m++) mean[m] /= n;
  let L = nat >= 0 ? nat : 0;
  for (let m = 0; m < M; m++) if (mean[m] > mean[L] + 1e-12) L = m;
  const z = (a: number, b: number): number => {
    const dm = mean[a] - mean[b];
    let v = 0;
    for (let t = 0; t < n; t++) { const e = xs[t * M + a] - xs[t * M + b] - dm; v += e * e; }
    const se = n > 1 ? Math.sqrt(v / (n - 1) / n) : Infinity;
    return se > 0 ? dm / se : dm > 1e-12 ? Infinity : 0;
  };
  const pick = nat < 0 || L === nat || z(L, nat) > KEEP_SEP_Z ? L : nat;
  let settled = true;
  for (let m = 0; m < M && settled; m++) if (m !== L && !(z(L, m) > KEEP_SEP_Z)) settled = false;
  return { pick, settled };
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Post-tier distribution of a "typical" opponent: the pre prior pushed through each bucket's natural draw. */
export function naturalPost(cm: CardModel, game: GameSlug): Float64Array {
  const nT = cm.equity.share.length;
  const out = new Float64Array(nT);
  cm.pre_prior.forEach((w, b) => {
    const cls = game === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS[b] ?? b : b;
    const row = cm.transition.t[b]?.[naturalDrawOfClass(game, cls)];
    if (row) for (let t = 0; t < nT; t++) out[t] += w * (row[t] ?? 0);
  });
  return out;
}

/** Card-model equity of a tier distribution vs a post reach (re-exported helper for the worker). */
export function modelEquity(dist: ArrayLike<number>, oppPost: ArrayLike<number>, share: readonly (readonly number[])[]): number { return tierEquityVs(dist, oppPost, share); }
