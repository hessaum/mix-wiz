// Discard toolkit (SPEC §2.5 (d) items 5 and 8, §2.8 policies, §2.9.5 "Discard check"). Owner: WP9.
// - `keepForDraw`: the game's natural keep when drawing exactly k (ports of `Game::keep_given_draw` in crates/deuce-game:
//   2-7 keeps the lowest distinct ranks with the ace HIGH, A-5 / Badeucy / Badacey the lowest distinct ranks ace-low,
//   Archie protects a made qualifying high when its low is hopeless, High keeps a 4-flush / 4-straight base for one-card
//   draws and otherwise pairs-then-high-cards; 4-card Badugi keeps its best badugi).
// - `naturalDrawOfClass`: the Rust `natural_draw` per display pre class (deterministic; the Lab's default for classes
//   and ranges of deuce / a5 / badugi; other games prefer the borrowed solver σ when the caller has it).
// - `drawOutcomeTiers`: exact enumeration of the C(unseen, k) replacements of every keep set (k ≤ 3 by default),
//   as a histogram over the game's post tiers (`.bin` post lookups supplied by the caller).
// - `rankDiscardOptions`: the card-model ranking of all keep sets ("Discard check"): exact final-tier distribution of
//   each keep set × `card_model.equity.share` against the opponent's post reach. No card removal on the opponent side.
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2).
import type { GameSlug } from '../contracts/ids.ts';
import type { DiscardRank } from '../contracts/lab.ts';
import { cardFromId, cardId } from './cards.ts';
import { badugiEval4, badugiPostBucket4 } from './eval/badugi.ts';
import { archieHighQualifies } from './eval/split.ts';
import { defaultImproveTarget } from './postLabels.ts';

/** Maps a hand (card ids, any order) to its post tier (0 = best). */
export type DrawTierFn = (ids: ArrayLike<number>) => number;

const rk = (id: number): number => (id >> 2) + 2; // 2..14, ace = 14
const sv = (id: number): number => id & 3;
const lowVal = (id: number): number => (rk(id) === 14 ? 1 : rk(id));

/** Stable sort of a copy by key (Rust `sort_by_key` is stable too). */
function sortedBy(hand: readonly number[], key: (c: number) => number): number[] {
  return hand.map((c, i) => ({ c, i, k: key(c) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.c);
}

function distinctBase(sorted: number[], keep: number, val: (c: number) => number): number[] {
  const kept: number[] = [];
  const seen = new Set<number>();
  for (const c of sorted) {
    if (kept.length === keep) break;
    if (!seen.has(val(c))) { seen.add(val(c)); kept.push(c); }
  }
  for (const c of sorted) {
    if (kept.length === keep) break;
    if (!kept.includes(c)) kept.push(c);
  }
  return kept;
}

/** `lowest_distinct_base`: lowest distinct ranks, ace low. */
function lowestDistinctBase(hand: readonly number[], keep: number): number[] { return distinctBase(sortedBy(hand, lowVal), keep, lowVal); }
/** `lowest_distinct_base_ace_high`: lowest distinct ranks, ace high (2-7: the ace is pitched first). */
function lowestDistinctBaseAceHigh(hand: readonly number[], keep: number): number[] { return distinctBase(sortedBy(hand, rk), keep, rk); }

function rankCounts(hand: readonly number[]): number[] {
  const c = new Array<number>(15).fill(0);
  for (const x of hand) c[rk(x)]++;
  return c;
}

function flushDrawKeep(hand: readonly number[]): number[] | null {
  for (let s = 0; s < 4; s++) {
    const four = hand.filter((c) => sv(c) === s);
    if (four.length === 4) return four;
  }
  return null;
}

function straightDrawKeep(hand: readonly number[]): number[] | null {
  const cardOf: (number | null)[] = new Array<number | null>(15).fill(null);
  for (const c of hand) { cardOf[rk(c)] = c; if (rk(c) === 14) cardOf[1] = c; }
  let best: { oe: boolean; cards: number[] } | null = null;
  for (let lo = 1; lo <= 10; lo++) {
    const ranks: number[] = [];
    for (let r = lo; r < lo + 5; r++) if (cardOf[r] != null) ranks.push(r);
    if (ranks.length !== 4) continue;
    const consecutive = ranks[3] - ranks[0] === 3;
    const oe = consecutive && ranks[0] > 1 && ranks[3] < 14;
    const cards = ranks.map((r) => cardOf[r] as number);
    const uniq = cards.filter((c, i) => i === 0 || c !== cards[i - 1]);
    if (uniq.length !== 4) continue;
    if (!best || (oe && !best.oe)) best = { oe, cards: uniq };
  }
  return best ? best.cards : null;
}

function highKeep(hand: readonly number[], keep: number): number[] {
  if (keep === 4) {
    const f = flushDrawKeep(hand);
    if (f) return f;
    const s = straightDrawKeep(hand);
    if (s) return s;
  }
  const counts = rankCounts(hand);
  const order = hand.map((c, i) => ({ c, i })).sort((a, b) => counts[rk(b.c)] - counts[rk(a.c)] || rk(b.c) - rk(a.c) || a.i - b.i).map((x) => x.c);
  return order.slice(0, keep);
}

function archieDistinctLow(hand: readonly number[]): number {
  const seen = new Set<number>();
  for (const c of hand) if (lowVal(c) <= 6) seen.add(lowVal(c));
  return seen.size;
}

function keepHighBase(hand: readonly number[], keep: number): number[] {
  const count = rankCounts(hand);
  const order = hand.map((c, i) => ({ c, i })).sort((a, b) => {
    const ca = count[rk(a.c)];
    const cb = count[rk(b.c)];
    return Number(cb >= 2) - Number(ca >= 2) || cb - ca || rk(b.c) - rk(a.c) || lowVal(a.c) - lowVal(b.c) || a.i - b.i;
  }).map((x) => x.c);
  return order.slice(0, keep);
}

/** 4-card badugi: keep the cards of the best badugi (largest, then lowest), then the lowest remaining cards. */
function badugiKeep(hand: readonly number[], keep: number): number[] {
  let best: number[] = [];
  let bestS = -1;
  const n = hand.length;
  for (let m = 1; m < 1 << n; m++) {
    const sub = hand.filter((_, i) => m & (1 << i));
    const ranks = new Set(sub.map(lowVal));
    const suits = new Set(sub.map(sv));
    if (ranks.size !== sub.length || suits.size !== sub.length) continue;
    // size first, then lowest top card down (badugi low)
    const desc = sub.map(lowVal).sort((a, b) => b - a);
    let low = 0;
    for (const v of desc) low = low * 16 + (15 - v);
    const s = sub.length * 1e6 + low;
    if (s > bestS) { bestS = s; best = sub; }
  }
  const kept = sortedBy(best, lowVal).slice(0, keep);
  for (const c of sortedBy(hand, lowVal)) { if (kept.length >= keep) break; if (!kept.includes(c)) kept.push(c); }
  return kept;
}

/** Cards kept when drawing exactly `k` under the game's natural keep rule (Rust `keep_given_draw`). */
export function keepForDraw(game: GameSlug, hand: readonly number[], k: number): number[] {
  const keep = Math.max(0, hand.length - k);
  if (keep >= hand.length) return [...hand];
  switch (game) {
    case 'deuce': return lowestDistinctBaseAceHigh(hand, keep);
    case 'high': return highKeep(hand, keep);
    case 'archie': return archieHighQualifies(hand) && archieDistinctLow(hand) <= 2 ? keepHighBase(hand, keep) : lowestDistinctBase(hand, keep);
    case 'badugi': return badugiKeep(hand, keep);
    default: return lowestDistinctBase(hand, keep);
  }
}

/** Rust `natural_draw` per display pre class (shipped class order; deuce maps its 13 refined buckets to 11 classes). */
export const NATURAL_DRAW_BY_CLASS: Record<GameSlug, readonly number[]> = {
  deuce: [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3],
  a5: [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3],
  high: [0, 0, 2, 1, 3, 3, 1, 1, 1, 3, 3],
  // SplitDraw natural_draw_of(pre = low_tier·3 + badugi_tier)
  badeucy: [0, 0, 0, 1, 1, 2, 1, 2, 2, 1, 3, 3],
  badacey: [0, 0, 0, 1, 1, 2, 1, 2, 2, 1, 3, 3],
  // Archie: pre = low_tier·3 + high_tier; weak low keeps a made high and draws 2
  archie: [0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 3, 3],
  badugi: [0, 0, 1, 1, 2, 2, 3],
};

/** Natural draw count of a display pre class (0 when unknown). */
export function naturalDrawOfClass(game: GameSlug, cls: number): number { return NATURAL_DRAW_BY_CLASS[game][cls] ?? 0; }

/** Calls `fn` with every k-combination (as indices into `pool`, ascending) of `pool`. */
export function forEachCombo(n: number, k: number, fn: (idx: Int32Array) => void): void {
  const idx = new Int32Array(k);
  for (let i = 0; i < k; i++) idx[i] = i;
  if (k > n) return;
  for (;;) {
    fn(idx);
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** All keep subsets of a hand as bit masks, ordered by discard count then position. */
export function keepMasks(n: number, maxDiscard = n): number[] {
  const out: number[] = [];
  const full = (1 << n) - 1;
  for (let k = 0; k <= Math.min(n, maxDiscard); k++) {
    const masks: number[] = [];
    for (let m = 0; m <= full; m++) if (n - popcount(m) === k) masks.push(m);
    masks.sort((a, b) => b - a);
    out.push(...masks);
  }
  return out;
}
function popcount(x: number): number { let c = 0; while (x) { x &= x - 1; c++; } return c; }

/** Unseen cards: the 52-card deck minus the hand and the dead cards. */
export function unseenCards(hand: readonly number[], dead: readonly number[]): number[] {
  const used = new Set([...hand, ...dead]);
  const out: number[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) out.push(c);
  return out;
}

/** Exact final-tier distribution of keeping `keep` and drawing `hand.length − keep.length` from `unseen`. */
export function keepTierDistribution(keep: readonly number[], size: number, unseen: readonly number[], tierOf: DrawTierFn, nTiers: number): Float64Array {
  const k = size - keep.length;
  const hist = new Float64Array(nTiers);
  const buf = new Array<number>(size);
  for (let i = 0; i < keep.length; i++) buf[i] = keep[i];
  let total = 0;
  forEachCombo(unseen.length, k, (idx) => {
    for (let j = 0; j < k; j++) buf[keep.length + j] = unseen[idx[j]];
    const t = tierOf(buf);
    if (t >= 0 && t < nTiers) hist[t]++;
    total++;
  });
  if (total > 0) for (let t = 0; t < nTiers; t++) hist[t] /= total;
  return hist;
}

/**
 * Exact draw outcomes of an exact hand (worker `drawOutcomes`): for every keep set drawing k ≤ `maxK`, the distribution
 * of the final post tier over the C(unseen, k) replacements. `keep` holds card ids.
 */
export function drawOutcomeTiers(hand: readonly number[], dead: readonly number[], tierOf: DrawTierFn, nTiers: number, maxK = 3): { k: number; keep: number[]; tiers: Float64Array }[] {
  const unseen = unseenCards(hand, dead);
  return keepMasks(hand.length, maxK).map((m) => {
    const keep = hand.filter((_, i) => m & (1 << i));
    return { k: hand.length - keep.length, keep, tiers: keepTierDistribution(keep, hand.length, unseen, tierOf, nTiers) };
  });
}

/** Model equity of a final-tier distribution vs an opponent post reach (`share[t][u]` = P(tier t beats tier u), ties ½). */
export function tierEquityVs(dist: ArrayLike<number>, oppPost: ArrayLike<number>, share: readonly (readonly number[])[]): number {
  let tot = 0;
  for (let u = 0; u < oppPost.length; u++) tot += oppPost[u];
  if (!(tot > 0)) return NaN;
  let eq = 0;
  for (let t = 0; t < dist.length; t++) {
    if (!dist[t]) continue;
    const row = share[t];
    if (!row) continue;
    let e = 0;
    for (let u = 0; u < oppPost.length; u++) e += (oppPost[u] / tot) * (row[u] ?? 0);
    eq += dist[t] * e;
  }
  return eq;
}

/** Built-in tier function where no `.bin` is needed (4-card Badugi). */
export function builtinTierFn(game: GameSlug): DrawTierFn | null {
  return game === 'badugi' ? (ids) => badugiPostBucket4(ids) : null;
}

export interface DiscardRankOpts {
  /** Post tier of a final hand (`.bin` post lookup); required except for Badugi. */
  tierOf?: DrawTierFn;
  /** Number of post tiers (default: share.length). */
  nTiers?: number;
  /** Target tier for `pAtMost` (default: the game's Improve % target, §2.3.4). */
  target?: number;
  /** Only rank keep sets drawing at most this many cards (default: the whole hand). */
  maxK?: number;
}

/**
 * "Discard check" (§2.5 item 8, §2.9.5): every keep set of an exact hand ranked by card-model equity against the
 * opponent's post reach (`oppPost`, tier-indexed) with `share` = `card_model.equity.share`. Each keep set's final-tier
 * distribution is exact (C(unseen, k) replacements, `.bin` post lookups); the opponent side has no card removal.
 * Sorted best first; `pAtMost` = P(final tier ≤ target).
 */
export function rankDiscardOptions(game: GameSlug, hand: readonly string[], dead: readonly string[], oppPost: Float64Array, share: number[][], opts: DiscardRankOpts = {}): DiscardRank[] {
  const tierOf = opts.tierOf ?? builtinTierFn(game);
  if (!tierOf) throw new Error(`rankDiscardOptions: ${game} needs the post table (tierOf)`);
  const ids = hand.map(cardId);
  const deadIds = dead.map(cardId).filter((d) => !ids.includes(d));
  const nTiers = opts.nTiers ?? share.length;
  const target = opts.target ?? Number(defaultImproveTarget(game).slice(1));
  const unseen = unseenCards(ids, deadIds);
  const out: DiscardRank[] = [];
  for (const m of keepMasks(ids.length, opts.maxK ?? ids.length)) {
    const keep = ids.filter((_, i) => m & (1 << i));
    const disc = ids.filter((_, i) => !(m & (1 << i)));
    const dist = keepTierDistribution(keep, ids.length, unseen, tierOf, nTiers);
    let pAtMost = 0;
    for (let t = 0; t <= Math.min(target, nTiers - 1); t++) pAtMost += dist[t];
    out.push({ keep: keep.map(cardFromId), discard: disc.map(cardFromId), k: disc.length, equity: tierEquityVs(dist, oppPost, share), se: null, pAtMost });
  }
  return out.sort((a, b) => b.equity - a.equity || a.k - b.k);
}

/** Best keep set for exactly `k` discards from a ranking (falls back to the natural keep rule). */
export function bestKeepForK(game: GameSlug, hand: readonly number[], k: number, ranking: readonly DiscardRank[] | null): number[] {
  const best = ranking?.find((r) => r.k === k);
  return best ? best.keep.map(cardId) : keepForDraw(game, hand, k);
}

/** 4-card Badugi size of a hand (1–4), used by the natural policy and the tier model. */
export function badugiSizeOf(ids: ArrayLike<number>): number { return badugiEval4(ids).size; }
