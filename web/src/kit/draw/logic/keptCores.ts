// Kept cores (SPEC §2.5.7): `class_examples_draws[game][class][k]` rendered rank-only ("8-5-3-2 +x"). Pure.
// The examples are full 5-card hands grouped by the draw count the solver favours; the kept core shown is the 5 − k
// cards a player of this game keeps (duplicates and the worst ranks go first). This is a reading aid, labelled as such.
import type { GameSlug } from '../../../contracts/ids.ts';
import { rankChar, rankOf, rankOrder } from './cards.ts';

/** Cards to keep when drawing k from a 5-card hand, best first (game rank order). */
export function keepFor(game: GameSlug, hand: readonly string[], k: number): string[] {
  const ord = rankOrder(game);
  const pos = (c: string) => ord.indexOf(rankOf(c));
  if (game === 'high') {
    // keep the biggest rank groups (pairs, trips), then the highest cards
    const count = new Map<number, number>();
    hand.forEach((c) => count.set(rankOf(c), (count.get(rankOf(c)) ?? 0) + 1));
    const sorted = [...hand].sort((a, b) => (count.get(rankOf(b))! - count.get(rankOf(a))!) || pos(a) - pos(b));
    return sorted.slice(0, Math.max(0, hand.length - k));
  }
  // lowball and split games: one card per rank (lowest first), then fill with duplicates if needed
  const seen = new Set<number>();
  const uniq: string[] = [];
  const dups: string[] = [];
  [...hand].sort((a, b) => pos(a) - pos(b)).forEach((c) => {
    if (seen.has(rankOf(c))) dups.push(c); else { seen.add(rankOf(c)); uniq.push(c); }
  });
  return [...uniq, ...dups].slice(0, Math.max(0, hand.length - k)).sort((a, b) => pos(a) - pos(b));
}

/** Rank-only core string: lowball "8-5-3-2 +x" (worst rank first, as players read lows); high "A-A-K +xx". */
export function coreLabel(game: GameSlug, kept: readonly string[], k: number): string {
  const ord = rankOrder(game);
  const ranks = kept.map(rankOf);
  const sorted = game === 'high' ? ranks : [...ranks].sort((a, b) => ord.indexOf(b) - ord.indexOf(a));
  const body = sorted.map(rankChar).join('-');
  return k > 0 ? `${body} +${'x'.repeat(k)}` : body;
}

/** Distinct cores of a list of example hands for draw count k, most frequent first. */
export function coresOf(game: GameSlug, hands: readonly string[], k: number): { label: string; count: number; example: string }[] {
  const by = new Map<string, { label: string; count: number; example: string }>();
  for (const h of hands) {
    const cards = h.trim().split(/\s+/).filter(Boolean);
    if (cards.length !== 5) continue;
    const label = coreLabel(game, keepFor(game, cards, k), k);
    const cur = by.get(label);
    if (cur) cur.count++; else by.set(label, { label, count: 1, example: h });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}
