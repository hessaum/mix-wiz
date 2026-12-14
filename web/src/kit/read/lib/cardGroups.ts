// Top card / Top 2 grouping and the Card Matrix (SPEC §2.3.2 "Group by", §2.3.7 "Card Matrix"). Pure.
// Worker `cardMatrix` layout (shared with the worker handler): Float32Array of length 13 · 13 · C,
// index ((hi · 13) + lo) · C + c, where hi / lo are natural rank indices (0 = deuce … 12 = ace) of the hand's highest and
// second-highest card under the game's ordering (ace low in a5 / badacey), and the value is the share of class c's hands
// with that top pair (each class sums to 1 over the lower triangle hi > lo in game order).
import type { GameSlug } from '@contracts';

export const NAT_RANKS = '23456789TJQKA';
export const LOWBALL_CARD_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'badeucy', 'badacey'];
export function aceLow(game: GameSlug): boolean { return game === 'a5' || game === 'badacey' || game === 'archie'; }

/** Natural rank indices in the game's "good first" order (deuce: 2 … A; a5: A, 2 … K). */
export function gameRankOrder(game: GameSlug): number[] {
  const nat = Array.from({ length: 13 }, (_, i) => i);
  return aceLow(game) ? [12, ...nat.slice(0, 12)] : nat;
}
export function rankLabel(r: number): string { const c = NAT_RANKS[r] ?? '?'; return c === 'T' ? '10' : c; }

/** Position of a natural rank in the game's low-first order (higher = worse in lowball). */
export function orderPos(game: GameSlug, r: number): number { return gameRankOrder(game).indexOf(r); }

export interface CardGroup { key: string; label: string; ranks: number[]; share: number[] /* per class */ }

/** Groups for Top card (one rank) or Top 2 (rank pair), each with the per-class share of hands it holds. */
export function cardGroups(game: GameSlug, data: ArrayLike<number>, nClasses: number, mode: 'top' | 'top2'): CardGroup[] {
  const order = gameRankOrder(game);
  const at = (hi: number, lo: number, c: number) => Number(data[((hi * 13) + lo) * nClasses + c]) || 0;
  const out: CardGroup[] = [];
  for (let a = 0; a < 13; a++) {
    const hi = order[a];
    if (mode === 'top') {
      const share = Array.from({ length: nClasses }, (_, c) => { let s = 0; for (let b = 0; b < a; b++) s += at(hi, order[b], c); return s; });
      if (share.some((x) => x > 0)) out.push({ key: `t:${NAT_RANKS[hi]}`, label: `${rankLabel(hi)}-high`, ranks: [hi], share });
    } else {
      for (let b = a - 1; b >= 0; b--) {
        const lo = order[b];
        const share = Array.from({ length: nClasses }, (_, c) => at(hi, lo, c));
        if (share.some((x) => x > 0)) out.push({ key: `t2:${NAT_RANKS[hi]}${NAT_RANKS[lo]}`, label: `${rankLabel(hi)}-${rankLabel(lo)}`, ranks: [hi, lo], share });
      }
    }
  }
  return out;
}

/** Reach-weighted mix of a group: Σ_c r(c)·share(g,c)·σ(c) / Σ_c r(c)·share(g,c), plus the group's reach. */
export function groupMix(group: CardGroup, reach: ArrayLike<number> | null, strategy: readonly (readonly number[])[], on: readonly boolean[], nActions: number): { mix: number[]; reach: number } {
  const mix = new Array<number>(nActions).fill(0);
  let W = 0;
  group.share.forEach((sh, c) => {
    if (!on[c] || sh <= 0) return;
    const w = (reach ? Math.max(0, Number(reach[c]) || 0) : 1) * sh;
    W += w;
    for (let a = 0; a < nActions; a++) mix[a] += w * (strategy[c]?.[a] ?? 0);
  });
  return { mix: W > 0 ? mix.map((x) => x / W) : mix, reach: W };
}
