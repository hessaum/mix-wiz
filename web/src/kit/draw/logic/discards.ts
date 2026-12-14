// Discard sets (SPEC §2.5.8 Draw Lab): all 32 subsets of a 5-card hand grouped by k = number of cards thrown. Pure.
import type { GameSlug } from '../../../contracts/ids.ts';
import { combinations, sortForGame } from './cards.ts';

export interface DiscardSet { key: string; k: number; keep: string[]; discard: string[] }

/** Canonical key of a discard set: the discarded cards sorted as strings, joined by ",". "" = pat. */
export function discardKey(discard: readonly string[]): string { return [...discard].sort().join(','); }

/** Every discard set of the hand (2^n), grouped by k ascending; each group in combination order. */
export function allDiscards(game: GameSlug, hand: readonly string[]): DiscardSet[][] {
  const groups: DiscardSet[][] = [];
  for (let k = 0; k <= hand.length; k++) {
    groups.push(combinations(hand, k).map((discard) => {
      const keep = sortForGame(game, hand.filter((c) => !discard.includes(c)));
      return { key: discardKey(discard), k, keep, discard: sortForGame(game, discard) };
    }));
  }
  return groups;
}

/** Index of the best entry by `score` (higher is better), or −1 when none has a score. */
export function bestIndex<T>(items: readonly T[], score: (t: T) => number | null | undefined): number {
  let best = -1;
  let bv = -Infinity;
  items.forEach((t, i) => {
    const v = score(t);
    if (v != null && Number.isFinite(v) && v > bv + 1e-12) { bv = v; best = i; }
  });
  return best;
}

/** Why the Draw Lab cannot rank this hand here (null = it can): Badugi (no card model), no exact 5-card hand, or not a draw node. */
export function drawLabBlocker(game: string, hand: readonly string[], nodeIsDraw: boolean): 'badugi' | 'no-hand' | 'not-draw' | null {
  if (game === 'badugi') return 'badugi';
  if (hand.length !== 5 || new Set(hand).size !== 5) return 'no-hand';
  if (!nodeIsDraw) return 'not-draw';
  return null;
}
