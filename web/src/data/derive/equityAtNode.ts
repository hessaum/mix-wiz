// Per-row equity at a node (SPEC §4.5.6). Pure module (relative `.ts` imports). Owner: WP0b.
// - Pre-draw nodes (pre space, street 'pre'): equity_research.table[slug]['1'][pat|draw1|draw2|draw3] for the opponent's draw
//   (`oppDraw`), or the columns weighted by the opponent's draw distribution (`oppDrawMix`, pat/D1/D2/D3). With neither the
//   node has no single per-class number (null): show the class × opponent-draw table (`researchColumns`). Tag 'research'.
// - Post-space nodes with a card model: eq[t] = Σ_u oppPost[u]·share[t][u] / Σ_u oppPost[u]. Tag 'model'.
// - Pre-space draw nodes with a card model: eq[c] = Σ_k σ[c][k] Σ_t T[c][k][t]·eqTier[t] (the class's own draw mix). Tag 'model'.
import type { CardModel } from '../../contracts/data.ts';
import type { NodeView } from '../../contracts/node.ts';
import type { EquityResearch } from '../loaders.ts';
import { classTransition, drawCountOf } from './reach.ts';

const OPP_COLS = ['pat', 'draw1', 'draw2', 'draw3'] as const;

/** Tier-vs-range showdown share from the card model (uniform opponent when `oppPost` is null). */
export function tierEquity(cm: CardModel, oppPost: Float64Array | null): number[] {
  const share = cm.equity.share;
  const n = share.length;
  const opp = oppPost && oppPost.length === n ? oppPost : new Float64Array(n).fill(1);
  const tot = opp.reduce((s, v) => s + v, 0);
  return share.map((row) => (tot > 0 ? row.reduce((s, v, u) => s + v * opp[u], 0) / tot : NaN));
}

/** Research equity of each row vs each opponent draw (pat / D1 / D2 / D3) at a pre-draw node, for the class × draw table. */
export function researchColumns(node: NodeView, research: EquityResearch | null | undefined): ((number | null)[] | null)[] | null {
  const tab = research?.table;
  if (!tab || node.kind === 'terminal' || node.rows[0]?.space !== 'pre') return null;
  return node.rows.map((r) => {
    const cell = tab[r.key]?.['1'];
    return cell ? OPP_COLS.map((c) => (typeof cell[c] === 'number' ? cell[c] : null)) : null;
  });
}

/** Per-row equity at a node (§4.5.6): research table pre-draw, card model after. */
export function equityAtNode(node: NodeView, src: { research?: EquityResearch | null; cardModel?: CardModel | null; oppPost?: Float64Array | null; oppDraw?: number | null; oppDrawMix?: readonly (number | null)[] | null }): { values: (number | null)[]; tag: 'research' | 'model' } | null {
  if (node.kind === 'terminal' || !node.rows.length) return null;
  const space = node.rows[0].space;
  if (space === 'pre' && node.street === 'pre') {
    const tab = src.research?.table;
    if (!tab) return null;
    const k = src.oppDraw;
    const mix = src.oppDrawMix && src.oppDrawMix.length === 4 ? src.oppDrawMix : null;
    if ((k == null || k < 0 || k > 3) && !mix) return null; // no assumed opponent draw distribution
    const values = node.rows.map((r) => {
      const cell = tab[r.key]?.['1'];
      if (!cell) return null;
      if (k != null && k >= 0 && k <= 3) return cell[OPP_COLS[k]] ?? null;
      let acc = 0; let tot = 0;
      OPP_COLS.forEach((c, i) => {
        const wgt = mix?.[i] ?? 0;
        const v = cell[c];
        if (wgt > 0 && typeof v === 'number') { acc += wgt * v; tot += wgt; }
      });
      return tot > 0 ? acc / tot : null;
    });
    return { values, tag: 'research' };
  }
  const cm = src.cardModel;
  if (!cm) return null;
  const eqT = tierEquity(cm, src.oppPost ?? null);
  if (space === 'post') return { values: node.rows.map((_, t) => (Number.isFinite(eqT[t]) ? eqT[t] : null)), tag: 'model' };
  if (node.kind !== 'draw') return null;
  const T = classTransition(cm, node.rows.length);
  const values = node.rows.map((_, c) => {
    if (node.rowStatus[c] === 'impossible') return null;
    let tot = 0; let acc = 0;
    node.actions.forEach((a, ai) => {
      const k = drawCountOf(a.key);
      const s = node.strategy[c]?.[ai] ?? 0;
      if (k == null || !s) return;
      const row = T[c]?.[k];
      if (!row) return;
      tot += s;
      acc += s * row.reduce((x, p, t) => x + p * (eqT[t] ?? 0), 0);
    });
    return tot > 0 ? acc / tot : null;
  });
  return { values, tag: 'model' };
}
