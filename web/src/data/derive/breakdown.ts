// Range breakdown (SPEC §4.5.3). Pure module (relative `.ts` imports). Owner: WP0b.
import type { NodeView } from '../../contracts/node.ts';

export interface BreakdownView { rangePct: number[]; performed: number[][]; represented: number[][] }

/** rangePct[c] = r/Σr; performed = σ; represented[a][c] = r·σ / Σ_c' r·σ (sums to 1 per action with any mass). */
export function breakdownAt(node: NodeView, reach: Float64Array | null): BreakdownView {
  const r = node.strategy.map((_, c) => (node.rowStatus[c] === 'impossible' ? 0 : reach ? reach[c] ?? 0 : 1));
  const tot = r.reduce((s, v) => s + v, 0);
  const rangePct = r.map((v) => (tot > 0 ? v / tot : 0));
  const performed = node.strategy.map((row) => row.slice());
  const represented = node.actions.map((_, a) => {
    const col = node.strategy.map((row, c) => r[c] * (row[a] ?? 0));
    const s = col.reduce((x, v) => x + v, 0);
    return col.map((v) => (s > 0 ? v / s : 0));
  });
  return { rangePct, performed, represented };
}
