// Card helpers for the draw toolkit (WP4). Pure: no React, no DOM; relative `.ts` imports only, so `node --test` runs it.
// Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3), the same index as the `.bin` hand tables (SPEC §0.3).
import type { GameSlug } from '../../../contracts/ids.ts';

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
export const SUIT_GLYPH: Record<string, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };
const GLYPH_SUIT: Record<string, string> = { '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

/** Rank 2..14 of a card string ("Ks" → 13). */
export function rankOf(card: string): number { return RANK_CHARS.indexOf(card[0].toUpperCase()) + 2; }
/** Suit 0..3 of a card string. */
export function suitOf(card: string): number { return SUIT_CHARS.indexOf(card[1].toLowerCase()); }
export function cardId(card: string): number { return (rankOf(card) - 2) * 4 + suitOf(card); }
export function cardFromId(id: number): string { return RANK_CHARS[Math.floor(id / 4)] + SUIT_CHARS[id % 4]; }
export function cardOf(rank: number, suit: number): string { return RANK_CHARS[rank - 2] + SUIT_CHARS[suit]; }
export function isCard(s: string): boolean { return s.length === 2 && RANK_CHARS.includes(s[0].toUpperCase()) && SUIT_CHARS.includes(s[1].toLowerCase()); }

/** Rank character for display ("T" stays "T", matching the rank-only kept-core notation). */
export function rankChar(rank: number): string { return RANK_CHARS[rank - 2] ?? '?'; }

/**
 * Parses "7s5d4c3h2s", "7♠5♦4♣3♥2♠", "10s9d…", "7s 5d,4c 3h 2s" into normalized card strings ("7s").
 * Returns null on any invalid card or duplicate.
 */
export function parseHand(text: string): string[] | null {
  const t = text.replace(/10/g, 'T').replace(/[♣♦♥♠]/g, (g) => GLYPH_SUIT[g]).replace(/[\s,;/-]+/g, '');
  if (t.length === 0 || t.length % 2 !== 0) return null;
  const out: string[] = [];
  for (let i = 0; i < t.length; i += 2) {
    const c = t[i].toUpperCase() + t[i + 1].toLowerCase();
    if (!isCard(c) || out.includes(c)) return null;
    out.push(c);
  }
  return out;
}

/** Ranks 2..14 in the game's display order (best → worst for the game's main objective). */
export function rankOrder(game: GameSlug): number[] {
  const deuceLow = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const aceLow = [14, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
  const high = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
  switch (game) {
    case 'deuce': case 'badeucy': return deuceLow;
    case 'high': return high;
    case 'a5': case 'badacey': case 'archie': case 'badugi': return aceLow;
  }
}

/** Suits are split (52 cells) only where suits matter (SPEC §2.5: high, badeucy, badacey, archie). */
export function suitsMatter(game: GameSlug): boolean {
  return game === 'high' || game === 'badeucy' || game === 'badacey' || game === 'archie';
}

/** Sorts cards in the game's rank order (best first), suits c,d,h,s as tiebreak. */
export function sortForGame(game: GameSlug, cards: readonly string[]): string[] {
  const ord = rankOrder(game);
  return [...cards].sort((a, b) => ord.indexOf(rankOf(a)) - ord.indexOf(rankOf(b)) || suitOf(a) - suitOf(b));
}

/** Blocker region (§0.3, `BlkKind::of_slug`): a5 / badacey / archie → A, 2–5; high → T–A; others → 2–7. */
export function blockerRegion(game: GameSlug): { label: string; ranks: number[] } {
  if (game === 'a5' || game === 'badacey' || game === 'archie') return { label: 'A–5', ranks: [14, 2, 3, 4, 5] };
  if (game === 'high') return { label: 'T–A', ranks: [10, 11, 12, 13, 14] };
  return { label: '2–7', ranks: [2, 3, 4, 5, 6, 7] };
}

/** Blocker-region copy per game used in sentences ("ranks 2–7", "A–5", "T–A"). */
export function blockerRegionCopy(game: GameSlug): string {
  const r = blockerRegion(game).label;
  return r === '2–7' ? 'ranks 2–7' : r;
}

/**
 * Local blocker tier (same rule as `domain/cards.ts#blockerTier`, used only when that module is unavailable):
 * the number of the hand's cards whose rank lies in the region, capped at 4.
 */
export function blockerTierLocal(game: GameSlug, hand: readonly string[]): number {
  const region = blockerRegion(game).ranks;
  return Math.min(4, hand.filter((c) => region.includes(rankOf(c))).length);
}

/** All 52 card ids not in `excluded`. */
export function liveIds(excluded: readonly number[]): number[] {
  const ex = new Set(excluded);
  const out: number[] = [];
  for (let id = 0; id < 52; id++) if (!ex.has(id)) out.push(id);
  return out;
}

/** k-subsets of `items` in lexicographic index order. */
export function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const rec = (start: number) => {
    if (pick.length === k) { out.push([...pick]); return; }
    for (let i = start; i <= items.length - (k - pick.length); i++) { pick.push(items[i]); rec(i + 1); pick.pop(); }
  };
  rec(0);
  return out;
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}
/** Colex index of 5 card ids (sorted ascending inside): Σ C(a_i, i+1) — the `.bin` hand-table index (§0.3). */
export function colexIndex(ids: readonly number[]): number {
  const a = [...ids].sort((x, y) => x - y);
  return a.reduce((s, v, i) => s + choose(v, i + 1), 0);
}
