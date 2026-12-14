// EV loss per row and action (SPEC §4.5.3). Pure module (relative `.ts` imports). Owner: WP0b.
import type { NodeView } from '../../contracts/node.ts';
import { INDIFF_BB, ROW_ON } from './rowStatus.ts';

export interface EvLossView { evBest: number[]; loss: number[][]; lossPct: number[][] | null; indifferent: boolean[]; best: number[] }

/** evBest[c] = max_a EV; loss = evBest − EV; lossPct = 100·loss / pot; indifferent = top-two in-support gap < 0.05 bb. */
export function evLossAt(node: NodeView): EvLossView | null {
  const ev = node.ev;
  if (!ev) return null;
  const evBest: number[] = [];
  const best: number[] = [];
  const indifferent: boolean[] = [];
  const loss = ev.map((row, c) => {
    let b = -1; let bv = -Infinity;
    row.forEach((v, a) => { if (Number.isFinite(v) && v > bv + 1e-12) { bv = v; b = a; } });
    evBest[c] = b < 0 ? NaN : bv;
    best[c] = b;
    const support = row.map((v, a) => ({ v, a })).filter(({ v, a }) => Number.isFinite(v) && (node.strategy[c]?.[a] ?? 0) > ROW_ON).sort((x, y) => y.v - x.v);
    indifferent[c] = support.length >= 2 && support[0].v - support[1].v < INDIFF_BB;
    return row.map((v) => (Number.isFinite(v) && b >= 0 ? bv - v : NaN));
  });
  const pot = node.potBb;
  const lossPct = pot != null && pot > 0 ? loss.map((row) => row.map((v) => (Number.isFinite(v) ? (100 * v) / pot : NaN))) : null;
  return { evBest, loss, lossPct, indifferent, best };
}
