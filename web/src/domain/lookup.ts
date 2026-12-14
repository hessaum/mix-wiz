// Instant JS first guess of a hand's class / post tier (deuce and a5 only; D24) and the `.bin` byte mapping. Pure module.
// Owner: WP0b. Ported from the legacy lib/cards.ts (a faithful port of the Rust classifiers). The `.bin` hand tables are
// the source of truth: callers show this guess immediately and replace it with the table result.
import type { GameSlug } from '../contracts/ids.ts';
import { cardId, rankOf, suitOf } from './cards.ts';

/** Deuce `.bin` pre byte (13 refined buckets) → display class index (§0.3). */
export const DEUCE_PRE_BUCKET_TO_CLASS: readonly number[] = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Display class index of a raw `.bin` pre byte (deuce maps 13 refined buckets to 11 classes; other games: identity). */
export function preByteToClass(game: GameSlug, byte: number): number {
  return game === 'deuce' ? (DEUCE_PRE_BUCKET_TO_CLASS[byte] ?? byte) : byte;
}

/** Games with a JS first-guess classifier. */
export const FIRST_GUESS_GAMES: readonly GameSlug[] = ['deuce', 'a5'];
/** Games with `.bin` hand tables (every single-draw game; Badugi has none). */
export const BIN_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];

// ───────────── 2-7 evaluator (lower code = better; straights and flushes count against) ─────────────
const CAT = { HighCard: 0, OnePair: 1, TwoPair: 2, Trips: 3, Straight: 4, Flush: 5, FullHouse: 6, Quads: 7, StraightFlush: 8 } as const;

interface LowRank { code: number; category: number; tb: number[] }

function eval27(cards: readonly number[]): LowRank {
  const ranks = cards.map(rankOf).sort((a, b) => b - a);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const counts = new Array<number>(15).fill(0);
  for (const r of ranks) counts[r]++;
  const groups: [number, number][] = [];
  for (let r = 14; r >= 2; r--) if (counts[r] > 0) groups.push([counts[r], r]);
  groups.sort((a, b) => b[0] - a[0]);
  const ng = groups.length;
  const straight = ng === 5 && ranks[0] - ranks[4] === 4;
  let category: number;
  if (ng === 5) category = straight && flush ? CAT.StraightFlush : flush ? CAT.Flush : straight ? CAT.Straight : CAT.HighCard;
  else if (ng === 4) category = CAT.OnePair;
  else if (ng === 3) category = groups[0][0] === 3 ? CAT.Trips : CAT.TwoPair;
  else category = groups[0][0] === 4 ? CAT.Quads : CAT.FullHouse;
  const tb = [0, 0, 0, 0, 0];
  if (category === CAT.Straight || category === CAT.StraightFlush) tb[0] = ranks[0];
  else for (let i = 0; i < ng; i++) tb[i] = groups[i][1];
  const code = (category << 20) | (tb[0] << 16) | (tb[1] << 12) | (tb[2] << 8) | (tb[3] << 4) | tb[4];
  return { code, category, tb };
}

function liveDeck(dead: readonly number[]): number[] {
  const used = new Array<boolean>(52).fill(false);
  for (const c of dead) used[c] = true;
  const out: number[] = [];
  for (let i = 0; i < 52; i++) if (!used[i]) out.push(i);
  return out;
}

function forEachCombo(arr: readonly number[], k: number, cb: (combo: number[]) => boolean | void): void {
  const n = arr.length;
  if (k > n) return;
  if (k === 0) { cb([]); return; }
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    if (cb(idx.map((i) => arr[i])) === true) return;
    let i = k - 1;
    while (i >= 0 && idx[i] === i + n - k) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** Smallest achievable no-pair 2-7 high card drawing exactly k cards (null when none). */
function bestLowHigh27(hand: readonly number[], k: number): number | null {
  const live = liveDeck(hand);
  let best: number | null = null;
  forEachCombo(hand, k, (discard) => {
    const kept = hand.filter((c) => !discard.includes(c));
    forEachCombo(live, k, (draw) => {
      const r = eval27(kept.concat(draw));
      if (r.category === CAT.HighCard) best = best === null ? r.tb[0] : Math.min(best, r.tb[0]);
      return best === 7;
    });
    return best === 7;
  });
  return best;
}

function classifyDeuce(hand: readonly number[]): string {
  const r = eval27(hand);
  if (r.category === CAT.HighCard) {
    if (r.tb[0] === 7) return 'pat7';
    if (r.tb[0] === 8) return 'pat8';
    if (r.tb[0] === 9) return 'pat9';
    if (r.tb[0] === 10) return 'pat10';
  }
  const b1 = bestLowHigh27(hand, 1);
  if (b1 === 7) return 'draw1_7';
  if (b1 === 8) return 'draw1_8';
  if (b1 === 9) return 'draw1_9';
  if (b1 === 10) return 'draw1_10';
  const b2 = bestLowHigh27(hand, 2);
  if (b2 !== null && b2 <= 8) return 'draw2_strong';
  if (b2 === 9 || b2 === 10) return 'draw2_weak';
  return 'draw3_plus';
}

/** Deuce post bucket (crates/deuce-game abstraction.rs `post_bucket`). */
function postDeuce(hand: readonly number[]): number {
  const r = eval27(hand);
  if (r.category === CAT.HighCard) {
    const tb = r.tb;
    if (tb[0] === 7) return tb[1] === 5 && tb[2] === 4 && tb[3] === 3 && tb[4] === 2 ? 0 : 1;
    if (tb[0] === 8) return tb[1] === 7 ? 3 : 2;
    if (tb[0] === 9) return 4;
    if (tb[0] === 10) return 5;
    if (tb[0] === 11) return 6;
    return 7;
  }
  return r.category === CAT.OnePair ? 8 : 9;
}

// ───────────── A-5 (ace low; straights and flushes do not count) ─────────────
const aceLowVal = (c: number) => (rankOf(c) === 14 ? 1 : rankOf(c));

function madeLowHighA5(hand: readonly number[]): number | null {
  const seen = new Array<boolean>(15).fill(false);
  let hi = 0;
  for (const c of hand) {
    const v = aceLowVal(c);
    if (seen[v]) return null;
    seen[v] = true;
    if (v > hi) hi = v;
  }
  return hi;
}

function bestLowHighA5(hand: readonly number[], k: number): number | null {
  const live = liveDeck(hand);
  let best: number | null = null;
  forEachCombo(hand, k, (discard) => {
    const kept = hand.filter((c) => !discard.includes(c));
    forEachCombo(live, k, (draw) => {
      const hi = madeLowHighA5(kept.concat(draw));
      if (hi !== null) best = best === null ? hi : Math.min(best, hi);
      return best === 5;
    });
    return best === 5;
  });
  return best;
}

function classifyA5(hand: readonly number[]): string {
  const m = madeLowHighA5(hand);
  if (m !== null) {
    if (m <= 6) return 'pat6';
    if (m === 7) return 'pat7';
    if (m === 8) return 'pat8';
    if (m === 9) return 'pat9';
    if (m === 10) return 'pat10';
  }
  const b1 = bestLowHighA5(hand, 1);
  if (b1 !== null && b1 <= 6) return 'draw1_6';
  if (b1 === 7) return 'draw1_7';
  if (b1 === 8) return 'draw1_8';
  if (b1 === 9 || b1 === 10) return 'draw1_rough';
  const b2 = bestLowHighA5(hand, 2);
  if (b2 !== null && b2 <= 7) return 'draw2_strong';
  if (b2 === 8 || b2 === 9 || b2 === 10) return 'draw2_weak';
  return 'draw3_plus';
}

/** A-5 post bucket (crates/deuce-game games/a5.rs `post_bucket_of`). */
function postA5(hand: readonly number[]): number {
  const h = madeLowHighA5(hand);
  if (h !== null) {
    if (h <= 5) return 0;
    if (h <= 11) return h - 5;
    return 7;
  }
  const seen = new Array<number>(15).fill(0);
  for (const c of hand) seen[aceLowVal(c)]++;
  const pairs = seen.filter((n) => n >= 2).length;
  const trips = seen.some((n) => n >= 3);
  return pairs === 1 && !trips ? 8 : 9;
}

function idsOf(hand: readonly string[]): number[] | null {
  if (hand.length !== 5) return null;
  try {
    const ids = hand.map(cardId);
    return new Set(ids).size === 5 ? ids : null;
  } catch {
    return null;
  }
}

/** Instant JS first guess of a hand's display class (deuce/a5 only; replaced by the `.bin` result, D24). */
export function classifyFirstGuess(game: GameSlug, hand: readonly string[]): string | null {
  const ids = idsOf(hand);
  if (!ids) return null;
  if (game === 'deuce') return classifyDeuce(ids);
  if (game === 'a5') return classifyA5(ids);
  return null;
}

/** Instant JS first guess of the post tier index the hand makes if it stands pat (deuce/a5 only). */
export function postTierFirstGuess(game: GameSlug, hand: readonly string[]): number | null {
  const ids = idsOf(hand);
  if (!ids) return null;
  if (game === 'deuce') return postDeuce(ids);
  if (game === 'a5') return postA5(ids);
  return null;
}
