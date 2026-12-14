// Lab › Next-draw map: the engine's `EquityResult.nextDraw` cells → CatchMap cells. Owner: WP8.
// Pure (type-only contracts) so `node --test` runs it.
import type { EquityResult } from '../../contracts/lab.ts';
import type { CatchMapProps } from '../../contracts/ui.ts';

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';

type EngineCell = NonNullable<EquityResult['nextDraw']>[number];

/**
 * Maps the engine's cells for CatchMap: `p` (catch probability) passes through; a tier < 0 ("not catchable") becomes
 * null and a non-finite equity becomes null, so NaN never reaches the map; a cell is blocked when it cannot be caught:
 * `p === 0` (an exact opponent holds it, or every suit of the rank is gone) or the card (per-rank: all four suits) is
 * held by P1 or dead.
 */
export function nextDrawCells(cells: readonly EngineCell[], hand: readonly string[], dead: readonly string[]): CatchMapProps['cells'] {
  const gone = new Set([...hand, ...dead]);
  return cells.map((c) => {
    const r = RANKS[c.rank - 2];
    const held = c.suit != null ? gone.has(`${r}${SUITS[c.suit]}`) : [...SUITS].every((su) => gone.has(`${r}${su}`));
    return {
      rank: c.rank, suit: c.suit, tier: c.tier >= 0 ? c.tier : null, mix: null,
      equity: Number.isFinite(c.equity) ? c.equity : null,
      blocked: c.p === 0 || held,
      ...(c.p != null ? { p: Number.isFinite(c.p) ? c.p : null } : {}),
    };
  });
}
