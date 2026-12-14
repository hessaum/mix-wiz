// Exact-hand helpers for the Detail panel (SPEC §0.3 hand tables, §2.3.7). Pure.
// Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3); colex index of the sorted ids = Σ C(a_i, i+1).
import type { GameSlug } from '@contracts';
import { DEUCE_BUCKET_TO_CLASS } from './equity.ts';

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
const SUIT_GLYPH: Record<string, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };
const GLYPH_SUIT: Record<string, string> = { '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

export function cardIdOf(card: string): number | null {
  const r = RANKS.indexOf(card[0]?.toUpperCase() ?? '');
  const s = SUITS.indexOf(card[1]?.toLowerCase() ?? '');
  return r < 0 || s < 0 ? null : r * 4 + s;
}
export function cardOfId(id: number): string { return `${RANKS[Math.floor(id / 4)]}${SUITS[id % 4]}`; }

/** Loose parser: "7s5d4c3h2s", "7♠5♦4♣3♥2♠", "10s9d…", "7s 5d,4c 3h 2s". Null when invalid or duplicated. */
export function parseHand(text: string, n = 5): string[] | null {
  const t = text.replace(/10/g, 'T').replace(/[♣♦♥♠]/g, (g) => GLYPH_SUIT[g] ?? g).replace(/[\s,]+/g, '');
  if (t.length !== n * 2) return null;
  const out: string[] = [];
  for (let i = 0; i < t.length; i += 2) {
    const c = `${t[i].toUpperCase()}${t[i + 1].toLowerCase()}`;
    if (cardIdOf(c) == null || out.includes(c)) return null;
    out.push(c);
  }
  return out;
}

const binom = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
};

/** Colex index of a 5-card hand (0 … 2,598,959). */
export function colexOf(cards: readonly string[]): number | null {
  const ids = cards.map(cardIdOf);
  if (ids.some((x) => x == null) || new Set(ids).size !== ids.length) return null;
  const a = (ids as number[]).slice().sort((x, y) => x - y);
  return a.reduce((t, x, i) => t + binom(x, i + 1), 0);
}

/** `.bin` pre byte → display class index (deuce: 13 refined buckets → 11 classes). */
export function preByteToClass(game: GameSlug, byte: number): number {
  return game === 'deuce' ? DEUCE_BUCKET_TO_CLASS[byte] ?? byte : byte;
}

/** Blocker region per game (§0.3): deuce / badeucy 2–7, a5 / badacey / archie A–5, high T–A. */
export function blockerRegion(game: GameSlug): { ranks: string; label: string } | null {
  if (game === 'deuce' || game === 'badeucy') return { ranks: '234567', label: '2–7' };
  if (game === 'a5' || game === 'badacey' || game === 'archie') return { ranks: 'A2345', label: 'A–5' };
  if (game === 'high') return { ranks: 'TJQKA', label: 'T–A' };
  return null;
}
/** Blocker tier: cards of the hand in the region, capped at 4 (4 means 4+). */
export function blockerTierOf(game: GameSlug, cards: readonly string[]): { tier: number; ranks: string[] } | null {
  const reg = blockerRegion(game);
  if (!reg) return null;
  const ranks = cards.map((c) => c[0].toUpperCase()).filter((r) => reg.ranks.includes(r));
  return { tier: Math.min(4, ranks.length), ranks };
}

export function prettyCard(c: string): string { return `${c[0] === 'T' ? '10' : c[0]}${SUIT_GLYPH[c[1]] ?? c[1]}`; }
export function suitOf(c: string): 'c' | 'd' | 'h' | 's' { return (c[1] as 'c' | 'd' | 'h' | 's') ?? 's'; }
