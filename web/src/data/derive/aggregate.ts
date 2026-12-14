// Aggregates over a node (SPEC §4.5.3). Pure module (relative `.ts` imports). Owner: WP0b.
// Only `on` rows count; `reach === null` weighs every on row equally (Uniform). Without class priors (`no-priors`)
// the node EV is null: an equal-weight average is not a node value.
import type { NodeView } from '../../contracts/node.ts';

const w = (reach: Float64Array | null, c: number) => (reach ? reach[c] ?? 0 : 1);

/** Caveat for aggregates of a priorless solution (Badugi TD): the mix is an equal-weight class average, not a frequency. */
export const UNWEIGHTED_AGGREGATE_NOTE = 'Unweighted class average: no class priors ship for this game, so this is not the node frequency and no node EV exists.';

/**
 * True when an aggregate at `node` can only be an unweighted class average: no reach vector and the solution ships no
 * class priors (note `no-priors`). Such a mix is labelled, and the node EV is withheld (it would contradict the SB EV
 * certificate: e.g. Badugi TD root +0.71 bb unweighted vs opener_ev_bb +0.044).
 */
export function isUnweightedAggregate(node: Pick<NodeView, 'notes'>, reach: ArrayLike<number> | null): boolean {
  return !reach && node.notes.includes('no-priors');
}

/** mix(n, r)[a] = Σ_on r·σ / Σ_on r (§4.5.3), renormalized so the mix sums to exactly 1 (rounded source rows). */
export function mixAt(node: NodeView, reach: Float64Array | null): number[] {
  const out = new Array<number>(node.actions.length).fill(0);
  let tot = 0;
  node.strategy.forEach((row, c) => {
    if (node.rowStatus[c] !== 'on') return;
    const r = w(reach, c);
    if (!r) return;
    tot += r;
    for (let a = 0; a < out.length; a++) out[a] += r * (row[a] ?? 0);
  });
  if (!(tot > 0)) return out;
  const sum = out.reduce((s, v) => s + v, 0);
  return sum > 0 ? out.map((v) => v / sum) : out;
}

/** actionEv(n, r)[a] = Σ r·σ·EV / Σ r·σ (null when Σ r·σ = 0 or no EV). */
export function actionEvAt(node: NodeView, reach: Float64Array | null): (number | null)[] {
  const ev = node.ev;
  if (!ev) return node.actions.map(() => null);
  return node.actions.map((_, a) => {
    let num = 0; let den = 0;
    node.strategy.forEach((row, c) => {
      if (node.rowStatus[c] !== 'on') return;
      const e = ev[c]?.[a];
      if (e == null || !Number.isFinite(e)) return;
      const rs = w(reach, c) * (row[a] ?? 0);
      num += rs * e; den += rs;
    });
    return den > 0 ? num / den : null;
  });
}

/** nodeEv(n, r) = Σ_c r[c] Σ_a σ·EV / Σ_c r[c] (on rows with a finite EV row). */
export function nodeEvAt(node: NodeView, reach: Float64Array | null): number | null {
  const ev = node.ev;
  if (!ev || isUnweightedAggregate(node, reach)) return null;
  let num = 0; let den = 0;
  node.strategy.forEach((row, c) => {
    if (node.rowStatus[c] !== 'on') return;
    const r = w(reach, c);
    if (!r) return;
    let s = 0;
    for (let a = 0; a < row.length; a++) {
      const sig = row[a] ?? 0;
      if (!sig) continue;
      const e = ev[c]?.[a];
      if (e == null || !Number.isFinite(e)) return;
      s += sig * e;
    }
    num += r * s; den += r;
  });
  return den > 0 ? num / den : null;
}
