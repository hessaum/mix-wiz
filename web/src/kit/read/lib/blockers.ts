// Blockers (SPEC §2.3.7 "Blockers"): the opponent's next decision on the displayed line, and the per-card table built
// from the worker's card-removed reach vectors. Pure (the adapter / derive are passed in).
import type { DeriveApi, NodeView, PathStep, RowInfo, TreeAdapter } from '@contracts';
import { argmaxAction, mixOf } from './model.ts';

export interface NextOpp { node: NodeView; path: PathStep[]; via: string[] }

/**
 * The opponent's next decision node: from `node`, follow the hero action (the single action filter, else the most
 * frequent one) and then the most frequent action of any other seat, until `oppSeat` acts (≤ 6 steps).
 */
export function nextOppNode(adapter: TreeAdapter, derive: DeriveApi, path: PathStep[], node: NodeView, oppSeat: number, heroAction?: string): NextOpp | null {
  if (node.actor?.seat === oppSeat && node.kind !== 'terminal') return { node, path, via: [] };
  let cur = node;
  let p = path;
  const via: string[] = [];
  for (let step = 0; step < 6; step++) {
    let ai = step === 0 && heroAction ? cur.actions.findIndex((a) => a.key === heroAction) : -1;
    if (ai < 0) {
      const at = cur;
      const reach = ((): Float64Array | null => {
        try {
          const r = derive.reachAlong(p, at.actor?.seat ?? 0);
          return at.rows[0]?.space === 'post' ? r.post : r.pre;
        } catch { return null; }
      })();
      ai = argmaxAction(mixOf(cur, reach && reach.length === cur.rows.length ? reach : null));
    }
    const a = cur.actions[ai];
    if (!a || a.child.state !== 'node' || !a.child.id) return null;
    const child = adapter.node(a.child.id);
    if (!child) return null;
    p = [...p, { nodeId: cur.id, actionIdx: ai, token: a.token }];
    via.push(`${cur.actor?.label ?? ''} ${a.label}`.trim());
    if (child.kind === 'terminal') return null;
    if (child.actor?.seat === oppSeat) return { node: child, path: p, via };
    cur = child;
  }
  return null;
}

export interface BlockerGroup { key: string; label: string; rows: number[] }

/**
 * Δ-reach groups (§2.3.7): made / draw / trash where the rows define them; games without a split show per-class Δ for
 * the top 4 classes of the opponent's range (by reach; display order). Without reach, the first 4 rows.
 */
export function blockerGroups(rows: readonly RowInfo[], reach?: ArrayLike<number> | null): BlockerGroup[] {
  const kinds = (['made', 'draw', 'trash'] as const).filter((k) => rows.some((r) => r.kind === k));
  if (kinds.length >= 2) {
    const label = { made: 'made', draw: 'draw', trash: 'trash' } as const;
    return kinds.map((k) => ({ key: k, label: label[k], rows: rows.map((r, i) => (r.kind === k ? i : -1)).filter((i) => i >= 0) }));
  }
  const idx = rows.map((_, i) => i);
  const top = reach && reach.length === rows.length
    ? idx.filter((i) => (Number(reach[i]) || 0) > 0).sort((a, b) => (Number(reach[b]) || 0) - (Number(reach[a]) || 0)).slice(0, 4).sort((a, b) => a - b)
    : idx.slice(0, 4);
  return top.map((i) => ({ key: `row:${rows[i].key}`, label: rows[i].short || rows[i].label, rows: [i] }));
}

export interface BlockerRow {
  key: string;
  label: string;
  hero: boolean;
  /** Δ share of the opponent's range per group, in percentage points. */
  dGroup: number[];
  /** Δ opponent mix per action of the next node, in percentage points. */
  dMix: number[];
  index: 'removes value' | 'removes draws' | 'neutral';
}

const shareOf = (r: ArrayLike<number>, idx: readonly number[], tot: number) => (tot > 0 ? idx.reduce((s, i) => s + (Number(r[i]) || 0), 0) / tot : 0);
const total = (r: ArrayLike<number>) => { let s = 0; for (let i = 0; i < r.length; i++) s += Number(r[i]) || 0; return s; };

/**
 * Rows of the Blockers table. `out` is the worker result: (cards + hero?) × C, row-major, card rows first and the
 * "your hand" row last when `heroRow` is set.
 */
export function blockerRows(next: NodeView, reach: ArrayLike<number>, out: ArrayLike<number>, cardLabels: readonly string[], heroRow: boolean): BlockerRow[] {
  const C = next.rows.length;
  const groups = blockerGroups(next.rows, reach);
  // Index (§2.3.7) from the sign of the made vs draw Δ; games without a split read the strongest vs the rest of the range.
  const split = groups.some((g) => g.key === 'made');
  const n = next.rows.length;
  const strongRows = Array.from({ length: Math.ceil(n / 3) }, (_, i) => i);
  const drawRows = groups.find((g) => g.key === 'draw')?.rows ?? [];
  const tot0 = total(reach);
  const base = groups.map((g) => shareOf(reach, g.rows, tot0));
  const mix0 = mixOf(next, Float64Array.from(reach));
  const make = (k: number, key: string, label: string, hero: boolean): BlockerRow => {
    const r = Float64Array.from({ length: C }, (_, c) => Number(out[k * C + c]) || 0);
    const t = total(r);
    const dGroup = groups.map((g, gi) => (shareOf(r, g.rows, t) - base[gi]) * 100);
    const mix = mixOf(next, r);
    const dMix = mix.map((x, a) => (x - (mix0[a] ?? 0)) * 100);
    const dMade = split ? dGroup[groups.findIndex((g) => g.key === 'made')] : (shareOf(r, strongRows, t) - shareOf(reach, strongRows, tot0)) * 100;
    const dDraw = split && drawRows.length ? (shareOf(r, drawRows, t) - shareOf(reach, drawRows, tot0)) * 100 : 0;
    let index: BlockerRow['index'] = 'neutral';
    if (dMade <= -0.1 && dMade <= dDraw) index = 'removes value';
    else if (dDraw <= -0.1) index = 'removes draws';
    return { key, label, hero, dGroup, dMix, index };
  };
  const rows = cardLabels.map((lab, k) => make(k, `c${k}`, lab, false));
  if (heroRow) rows.unshift(make(cardLabels.length, 'hero', 'Your hand', true));
  return rows;
}
