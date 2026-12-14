// Card helpers for the Practice engine (pure; relative imports so node --test runs it). Card strings are "7s"
// (rank 2..9 T J Q K A, suit c d h s); ids follow the `.bin` index: id = (rank − 2)·4 + suit (SPEC §0.3).
import type { GameSlug } from '../../../contracts/ids.ts';

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export const SUIT_GLYPH: Record<string, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };

export function cardId(c: string): number {
  const r = RANKS.indexOf(c[0]?.toUpperCase() ?? '');
  const s = SUITS.indexOf(c[1]?.toLowerCase() ?? '');
  return r < 0 || s < 0 ? -1 : r * 4 + s;
}
export function cardOf(id: number): string { return `${RANKS[Math.floor(id / 4)]}${SUITS[id % 4]}`; }
export function rankOf(c: string): number { return RANKS.indexOf(c[0]) + 2; }
export function suitOf(c: string): string { return c[1]; }

export const FULL_DECK: readonly string[] = Array.from({ length: 52 }, (_, i) => cardOf(i));

/** Parses "9s7d5c4h2c" (10 chars) or "9s 7d 5c 4h 2c"; null when invalid or duplicated. */
export function parseHand(text: string): string[] | null {
  const t = text.replace(/[\s,]+/g, '').replace(/10/g, 'T');
  if (t.length % 2 !== 0) return null;
  const out: string[] = [];
  for (let i = 0; i < t.length; i += 2) {
    const c = `${t[i].toUpperCase()}${t[i + 1].toLowerCase()}`;
    if (cardId(c) < 0 || out.includes(c)) return null;
    out.push(c);
  }
  return out;
}
export function handText(cards: readonly string[]): string { return cards.join(''); }

/** Fisher–Yates with a float generator. */
export function shuffled<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const binom = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
};

/** Colex index of a 5-card hand: sort ids a0 < … < a4, idx = Σ C(a_i, i + 1) (SPEC §0.3). */
export function colexIndex(cards: readonly string[]): number {
  const ids = cards.map(cardId).sort((a, b) => a - b);
  return ids.reduce((s, a, i) => s + binom(a, i + 1), 0);
}

// ───────────── display ordering ─────────────
type LowKind = 'deuce' | 'ace' | 'high';
function lowKind(game: GameSlug): LowKind {
  if (game === 'high') return 'high';
  if (game === 'a5' || game === 'badacey' || game === 'archie') return 'ace';
  return 'deuce';
}
/** Rank value used for display order and the heuristic pick (A low in A-5-style games). */
export function rankValue(c: string, game: GameSlug): number {
  const r = rankOf(c);
  return lowKind(game) === 'ace' && r === 14 ? 1 : r;
}

/** Cards sorted high → low for display ("9-7-5-4-2"). */
export function sortForDisplay(cards: readonly string[], game: GameSlug): string[] {
  return [...cards].sort((a, b) => rankValue(b, game) - rankValue(a, game) || SUITS.indexOf(suitOf(b)) - SUITS.indexOf(suitOf(a)));
}

/** "8-5-3-2" (ranks only, high first). */
export function ranksLabel(cards: readonly string[], game: GameSlug): string {
  return sortForDisplay(cards, game).map((c) => (c[0] === 'T' ? 'T' : c[0])).join('-');
}

// ───────────── heuristic keep (fallback when no card-model ranking is available) ─────────────
function combos<T>(xs: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (xs.length < k) return [];
  const [h, ...t] = xs;
  return [...combos(t, k - 1).map((c) => [h, ...c]), ...combos(t, k)];
}

/**
 * Best keep of `5 − k` cards by a simple per-game rule (used only when the card-model ranking is unavailable; the
 * UI then says "heuristic pick"). Lowball: distinct ranks, lowest top card first (2-7 avoids straights and flushes
 * among the kept cards). High: largest rank groups, then highest ranks.
 */
export function heuristicKeep(game: GameSlug, hand: readonly string[], k: number): string[] {
  const keepN = Math.max(0, Math.min(hand.length, hand.length - k));
  if (keepN === hand.length) return [...hand];
  const kind = lowKind(game);
  let best: string[] = [];
  let bestScore: number[] | null = null;
  for (const keep of combos(hand, keepN)) {
    let score: number[];
    if (kind === 'high') {
      const counts = new Map<number, number>();
      keep.forEach((c) => counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1));
      const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
      score = groups.flatMap(([r, n]) => [-n, -r]);
    } else {
      const vals = keep.map((c) => rankValue(c, game)).sort((a, b) => b - a);
      const paired = new Set(vals).size !== vals.length ? 1 : 0;
      let penalty = 0;
      if (kind === 'deuce' && keep.length >= 3) {
        const suits = new Set(keep.map(suitOf));
        if (suits.size === 1) penalty += 1;
        const sorted = [...vals].sort((a, b) => a - b);
        if (sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1)) penalty += 1;
      }
      score = [paired, penalty, ...vals];
    }
    if (bestScore == null || lexLess(score, bestScore)) { bestScore = score; best = keep; }
  }
  return best;
}
function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}
