// Faithful TypeScript port of the Rust 2-7 evaluator + classifier so the hand
// lookup classifies hands identically to the solver. A card is an int 0..51,
// index = (rank-2)*4 + suit, rank 2..14 (ace high).

export const CLASS_SLUGS = [
  "pat7", "pat8", "pat9", "pat10",
  "draw1_7", "draw1_8", "draw1_9", "draw1_10",
  "draw2_strong", "draw2_weak", "draw3_plus",
] as const;
export type ClassSlug = (typeof CLASS_SLUGS)[number];

const RANK_CHARS: Record<string, number> = {
  "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
  T: 10, J: 11, Q: 12, K: 13, A: 14,
};
const SUIT_CHARS: Record<string, number> = { c: 0, d: 1, h: 2, s: 3 };
const RANK_LABEL = ["", "", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUIT_LABEL = ["c", "d", "h", "s"];

export const rankOf = (card: number) => (card >> 2) + 2; // card/4 + 2
export const suitOf = (card: number) => card & 3;
export const cardLabel = (card: number) => RANK_LABEL[rankOf(card)] + SUIT_LABEL[suitOf(card)];

/** Sort numeric cards by rank, highest first (for descending L→R display). */
export const sortCardsDesc = (cards: number[]): number[] =>
  [...cards].sort((a, b) => rankOf(b) - rankOf(a));
/** Sort string cards ("As", "Td", "7h") by rank, highest first. */
export const sortCardStrDesc = (cards: string[]): string[] =>
  [...cards].sort((a, b) => (RANK_CHARS[b[0]?.toUpperCase()] ?? 0) - (RANK_CHARS[a[0]?.toUpperCase()] ?? 0));

/** Parse one card like "7h", "Td", "As" (case-insensitive). */
export function parseCard(s: string): number | null {
  s = s.trim();
  if (s.length !== 2) return null;
  const r = RANK_CHARS[s[0].toUpperCase()];
  const su = SUIT_CHARS[s[1].toLowerCase()];
  if (r === undefined || su === undefined) return null;
  return (r - 2) * 4 + su;
}

/** Parse a 5-card hand from a space-separated string; returns null if invalid. */
export function parseHand(s: string): number[] | null {
  const parts = s.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5) return null;
  const cards: number[] = [];
  for (const p of parts) {
    const c = parseCard(p);
    if (c === null) return null;
    if (cards.includes(c)) return null; // duplicate
    cards.push(c);
  }
  return cards;
}

export const Category = {
  HighCard: 0, OnePair: 1, TwoPair: 2, ThreeOfAKind: 3, Straight: 4,
  Flush: 5, FullHouse: 6, FourOfAKind: 7, StraightFlush: 8,
} as const;
export type Category = (typeof Category)[keyof typeof Category];

export interface Rank {
  code: number; // lower = better
  category: Category;
  tiebreaks: number[]; // length 5, rank values
}

/** Evaluate exactly five cards (array of 5 ints). Lower code = better hand. */
export function eval5(cards: number[]): Rank {
  const ranks = cards.map(rankOf).sort((a, b) => b - a); // desc
  const isFlush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const counts = new Array(15).fill(0);
  for (const r of ranks) counts[r]++;

  // groups (count, rank) in rank-desc order, then stable sort by count desc
  const groups: [number, number][] = [];
  for (let rank = 14; rank >= 2; rank--) if (counts[rank] > 0) groups.push([counts[rank], rank]);
  groups.sort((a, b) => b[0] - a[0]); // stable in modern JS engines; ties keep rank-desc
  const ng = groups.length;

  const isStraight = ng === 5 && ranks[0] - ranks[4] === 4;

  let category: Category;
  if (ng === 5) {
    if (isStraight && isFlush) category = Category.StraightFlush;
    else if (isFlush) category = Category.Flush;
    else if (isStraight) category = Category.Straight;
    else category = Category.HighCard;
  } else if (ng === 4) category = Category.OnePair;
  else if (ng === 3) category = groups[0][0] === 3 ? Category.ThreeOfAKind : Category.TwoPair;
  else category = groups[0][0] === 4 ? Category.FourOfAKind : Category.FullHouse;

  const tb = [0, 0, 0, 0, 0];
  if (category === Category.Straight || category === Category.StraightFlush) {
    tb[0] = ranks[0];
  } else {
    for (let i = 0; i < ng; i++) tb[i] = groups[i][1];
  }
  const code =
    (category << 20) | (tb[0] << 16) | (tb[1] << 12) | (tb[2] << 8) | (tb[3] << 4) | tb[4];
  return { code, category, tiebreaks: tb };
}

function liveDeck(dead: number[]): number[] {
  const used = new Array(52).fill(false);
  for (const c of dead) used[c] = true;
  const out: number[] = [];
  for (let i = 0; i < 52; i++) if (!used[i]) out.push(i);
  return out;
}

// callback k-combination enumeration over indices of `arr`
function forEachCombo(arr: number[], k: number, cb: (combo: number[]) => void) {
  const n = arr.length;
  if (k > n) return;
  const idx = Array.from({ length: k }, (_, i) => i);
  const buf = idx.map((i) => arr[i]);
  for (;;) {
    cb(buf);
    if (k === 0) return;
    let i = k;
    while (i > 0) {
      i--;
      if (idx[i] !== i + n - k) break;
      if (i === 0) return;
    }
    if (idx[i] === i + n - k) return;
    idx[i]++;
    buf[i] = arr[idx[i]];
    for (let j = i + 1; j < k; j++) {
      idx[j] = idx[j - 1] + 1;
      buf[j] = arr[idx[j]];
    }
  }
}

/** Smallest achievable no-pair-low high card drawing exactly `numDraw` cards. */
export function bestLowHigh(hand: number[], numDraw: number): number | null {
  const live = liveDeck(hand);
  let best: number | null = null;
  forEachCombo(hand, numDraw, (discard) => {
    if (best === 7) return;
    const kept = hand.filter((c) => !discard.includes(c));
    const final5 = kept.slice();
    forEachCombo(live, numDraw, (draw) => {
      const h = final5.concat(draw);
      const r = eval5(h);
      if (r.category === Category.HighCard) {
        const hi = r.tiebreaks[0];
        best = best === null ? hi : Math.min(best, hi);
      }
    });
  });
  return best;
}

/** Classify a 5-card hand into one of the 11 display classes (matches Rust). */
export function classify(hand: number[]): ClassSlug {
  const r = eval5(hand);
  if (r.category === Category.HighCard) {
    switch (r.tiebreaks[0]) {
      case 7: return "pat7";
      case 8: return "pat8";
      case 9: return "pat9";
      case 10: return "pat10";
    }
  }
  const b1 = bestLowHigh(hand, 1);
  if (b1 === 7) return "draw1_7";
  if (b1 === 8) return "draw1_8";
  if (b1 === 9) return "draw1_9";
  if (b1 === 10) return "draw1_10";
  const b2 = bestLowHigh(hand, 2);
  if (b2 !== null && b2 <= 8) return "draw2_strong";
  if (b2 === 9 || b2 === 10) return "draw2_weak";
  return "draw3_plus";
}

// ---- A-5 (Ace-to-Five) classifier — faithful port of crates/.../games/a5.rs ----
// Ace plays LOW; straights & flushes don't count, so any no-pair hand is a made low
// ranked by its (ace-low) high card.
const aceLow = (card: number) => {
  const r = rankOf(card);
  return r === 14 ? 1 : r;
};
/** High card (ace-low) of a no-pair made low, or null if the hand is paired. */
function madeLowHighA5(hand: number[]): number | null {
  const seen = new Array(15).fill(false);
  let hi = 0;
  for (const c of hand) {
    const v = aceLow(c);
    if (seen[v]) return null;
    seen[v] = true;
    if (v > hi) hi = v;
  }
  return hi;
}
/** Smallest achievable made-low high card (ace-low) drawing exactly `k` cards. */
function bestLowHighA5(hand: number[], k: number): number | null {
  const live = liveDeck(hand);
  let best: number | null = null;
  forEachCombo(hand, k, (discard) => {
    if (best === 5) return; // wheel — can't do better
    const kept = hand.filter((c) => !discard.includes(c));
    forEachCombo(live, k, (draw) => {
      const hi = madeLowHighA5(kept.concat(draw));
      if (hi !== null) best = best === null ? hi : Math.min(best, hi);
    });
  });
  return best;
}
/** Classify a 5-card hand into the A-5 display classes (matches the Rust solver). */
export function classifyA5(hand: number[]): string {
  const m = madeLowHighA5(hand);
  if (m !== null) {
    if (m <= 6) return "pat6";
    if (m === 7) return "pat7";
    if (m === 8) return "pat8";
    if (m === 9) return "pat9";
    if (m === 10) return "pat10";
    // J+ made low falls through and is treated as a draw
  }
  const b1 = bestLowHighA5(hand, 1);
  if (b1 !== null && b1 <= 6) return "draw1_6";
  if (b1 === 7) return "draw1_7";
  if (b1 === 8) return "draw1_8";
  if (b1 === 9 || b1 === 10) return "draw1_rough";
  const b2 = bestLowHighA5(hand, 2);
  if (b2 !== null && b2 <= 7) return "draw2_strong";
  if (b2 === 8 || b2 === 9 || b2 === 10) return "draw2_weak";
  return "draw3_plus";
}

/** Game-aware classification. Returns the solver class slug, or null if the game's
 * classifier isn't ported to the browser yet (2-7 and A-5 are). */
export function classifyGame(hand: number[], game: string): string | null {
  if (game === "deuce") return classify(hand);
  if (game === "a5") return classifyA5(hand);
  return null;
}
export const LOOKUP_GAMES = ["deuce", "a5"];

// Benchmark hand 9-7-5-4-2 (no-pair nine), matching the Rust draw policy.
const BENCHMARK = eval5([
  (9 - 2) * 4 + 0, (7 - 2) * 4 + 1, (5 - 2) * 4 + 2, (4 - 2) * 4 + 3, (2 - 2) * 4 + 0,
]).code;

export interface DrawRec {
  numDraw: number;
  discards: number[];
  pBeat: number;
}

/** Recommended draw (0..3 discards) maximizing P(beat the benchmark nine). */
export function recommendedDraw(hand: number[]): DrawRec {
  const live = liveDeck(hand);
  let best: DrawRec = { numDraw: 0, discards: [], pBeat: -1 };
  for (let k = 0; k <= 3; k++) {
    forEachCombo(hand, k, (discard) => {
      const kept = hand.filter((c) => !discard.includes(c));
      let beats = 0;
      let total = 0;
      const final5 = kept.slice();
      forEachCombo(live, k, (draw) => {
        const r = eval5(final5.concat(draw));
        if (r.code < BENCHMARK) beats++;
        total++;
      });
      const pBeat = total === 0 ? 0 : beats / total;
      if (
        pBeat > best.pBeat + 1e-12 ||
        (Math.abs(pBeat - best.pBeat) < 1e-12 && k < best.numDraw)
      ) {
        best = { numDraw: k, discards: discard.slice(), pBeat };
      }
    });
  }
  return best;
}
