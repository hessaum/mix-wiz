// Catch map cells (SPEC §2.5.5, CatchMapProps). Pure.
// A 13-cell rank strip in the game's rank order; 52 cells (4 suit rows) only where suits matter. Each cell: the post
// tier the kept core makes with that card (exact, hand-table lookup), the solver mix of that tier row at the first
// post-draw decision of the selected matchup, and model equity vs the opponent's post reach. Held / dead ranks are hatched.
import type { CatchMapProps } from '../../../contracts/ui.ts';
import type { GameSlug } from '../../../contracts/ids.ts';
import { cardId, cardOf, rankOf, rankOrder, suitsMatter } from './cards.ts';

export type CatchCell = CatchMapProps['cells'][number];

export interface CatchInputs {
  game: GameSlug;
  hand: readonly string[];
  dead: readonly string[];
  /** Post tier of keep + card, by card id (only live cards need an entry). */
  tierOf(cardId: number): number | null;
  mixOf(tier: number): number[] | null;
  equityOf(tier: number): number | null;
}

/** Live suits (0..3) of a rank given the hand and dead cards. */
export function liveSuits(rank: number, hand: readonly string[], dead: readonly string[]): number[] {
  const gone = new Set([...hand, ...dead].map(cardId));
  return [0, 1, 2, 3].filter((s) => !gone.has(cardId(cardOf(rank, s))));
}

/** Most frequent value (ties → the lower, i.e. better, tier). */
export function modeOf(vals: readonly number[]): number | null {
  if (!vals.length) return null;
  const n = new Map<number, number>();
  vals.forEach((v) => n.set(v, (n.get(v) ?? 0) + 1));
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

export function buildCatchCells(inp: CatchInputs): CatchCell[] {
  const order = rankOrder(inp.game);
  const held = new Set(inp.hand.map(rankOf));
  const gone = new Set([...inp.hand, ...inp.dead].map(cardId));
  const fill = (tier: number | null) => ({
    tier,
    mix: tier == null ? null : inp.mixOf(tier),
    equity: tier == null ? null : inp.equityOf(tier),
  });
  if (suitsMatter(inp.game)) {
    const cells: CatchCell[] = [];
    for (let suit = 0; suit < 4; suit++) {
      for (const rank of order) {
        const id = cardId(cardOf(rank, suit));
        const blocked = gone.has(id);
        cells.push({ rank, suit, blocked, ...fill(blocked ? null : inp.tierOf(id)) });
      }
    }
    return cells;
  }
  return order.map((rank) => {
    const suits = liveSuits(rank, inp.hand, inp.dead);
    const tiers = suits.map((s) => inp.tierOf(cardId(cardOf(rank, s)))).filter((t): t is number => t != null);
    const blocked = held.has(rank) || suits.length === 0;
    return { rank, suit: null, blocked, ...fill(modeOf(tiers)) };
  });
}

/**
 * Probability of catching a cell. The cell's own `p` wins when present (the Lab `nextDraw` answer weights each card by the
 * sampled opponents' hands, so Σp = 1 and an exact opponent's cards get 0); otherwise live cards of the cell / all live cards.
 */
export function catchProb(cell: Pick<CatchCell, 'rank' | 'suit' | 'p'>, hand: readonly string[], dead: readonly string[]): number {
  if (cell.p != null && Number.isFinite(cell.p)) return Math.max(0, cell.p);
  const gone = new Set([...hand, ...dead].map(cardId));
  const live = 52 - gone.size;
  if (live <= 0) return 0;
  if (cell.suit != null) return gone.has(cardId(cardOf(cell.rank, cell.suit))) ? 0 : 1 / live;
  return liveSuits(cell.rank, hand, dead).length / live;
}

/**
 * Probability-weighted summary over the strip: P(improve vs pat equity), expected equity after the draw (Σ p·equity over
 * the catchable cells, renormalized over the cells that carry a finite equity).
 */
export function catchSummary(cells: readonly CatchCell[], hand: readonly string[], dead: readonly string[], equityBefore: number | null) {
  let exp = 0;
  let mass = 0;
  let better = 0;
  for (const c of cells) {
    if (c.equity == null || !Number.isFinite(c.equity)) continue;
    const p = catchProb(c, hand, dead);
    if (p <= 0) continue;
    exp += p * c.equity;
    mass += p;
    if (equityBefore != null && c.equity > equityBefore + 1e-9) better += p;
  }
  return { expected: mass > 0 ? exp / mass : null, pBetter: equityBefore == null || mass <= 0 ? null : better / mass };
}
