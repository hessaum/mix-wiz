// Action grouping (All / Grouped / Simple, §2.3.6), verdict text (§2.3.7) and mix helpers shared by every report.
// Pure module (relative `.ts` imports, `import type` from contracts). Owner: WP7.
import type { ActionFamily, ActionView, NodeView } from '../../../contracts/node.ts';
import type { ReportGrouping } from './params.ts';

/** One column of a report: a concrete action (All) or a bucket of actions (Grouped / Simple). */
export interface ActionGroup {
  key: string;
  label: string;
  short: string;
  /** Representative action for the colour (`actionFill`). */
  family: ActionFamily;
  level: number;
  colorKey: string;
  /** Sort rank in display order (aggressive first … fold, draws Pat → D3). */
  rank: number;
}

function rankOf(a: { family: ActionFamily; level: number; key?: string; sizeBb?: number | null; potPct?: number | null }): number {
  switch (a.family) {
    case 'allin': return 0;
    case 'aggressive': return 1 + 1 / (1 + Math.max(0, a.sizeBb ?? a.potPct ?? a.level));
    case 'passive': return 300 + (a.key === 'check' ? 1 : a.key === 'limp' ? 2 : 0);
    case 'fold': return 400;
    case 'draw': return 500 + a.level;
  }
}

function postBucket(a: ActionView): 'small' | 'medium' | 'large' {
  const p = a.potPct;
  if (p == null) return a.level <= 2 ? 'small' : a.level <= 4 ? 'medium' : 'large';
  if (p <= 50) return 'small';
  if (p < 150) return 'medium';
  return 'large';
}

/** The group an action falls into under a grouping mode. */
export function groupOf(a: ActionView, mode: ReportGrouping, street: NodeView['street'] = 'pre'): ActionGroup {
  const base = { family: a.family, level: a.level, colorKey: a.key, rank: rankOf(a) };
  if (mode === 'all') return { key: a.key, label: a.label, short: a.short, ...base };
  if (a.family === 'draw') {
    if (mode === 'simple') return a.level === 0
      ? { key: 'pat', label: 'Pat', short: 'Pat', ...base }
      : { key: 'draw', label: 'Draw', short: 'Draw', family: 'draw', level: 2, colorKey: 'd2', rank: 501 };
    return { key: a.key, label: a.label, short: a.short, ...base };
  }
  if (a.family === 'fold') return { key: 'fold', label: 'Fold', short: 'F', ...base, colorKey: 'fold' };
  if (mode === 'simple') {
    if (a.family === 'passive') return { key: 'passive', label: 'Passive', short: 'Pas', family: 'passive', level: 0, colorKey: 'call', rank: 300 };
    return { key: 'aggressive', label: 'Aggressive', short: 'Agg', family: 'aggressive', level: 3, colorKey: 'agg', rank: 1 };
  }
  // grouped
  if (a.family === 'passive') return { key: a.key, label: a.label.replace(/\s+[\d.]+(bb)?$/, ''), short: a.short.replace(/[\d.]+$/, ''), ...base };
  if (a.family === 'allin') return { key: 'allin', label: 'All-in', short: 'AI', ...base };
  if (street === 'pre') {
    const name = a.level >= 5 ? '4-bet+' : a.level === 4 ? '3-bet' : 'Raise';
    return { key: `agg:L${a.level}`, label: name, short: name === 'Raise' ? 'R' : name.replace('-bet+', 'B+').replace('-bet', 'B'), family: 'aggressive', level: a.level, colorKey: `agg:L${a.level}`, rank: 100 - a.level };
  }
  const b = postBucket(a);
  const lvl = b === 'small' ? 2 : b === 'medium' ? 4 : 5;
  const label = b === 'small' ? 'Bet small (≤ 50%)' : b === 'medium' ? 'Bet medium (75–100%)' : 'Bet large (≥ 150%)';
  return { key: `bet:${b}`, label, short: b === 'small' ? 'Bs' : b === 'medium' ? 'Bm' : 'Bl', family: 'aggressive', level: lvl, colorKey: `bet:${b}`, rank: 100 - lvl };
}

/** Sums a per-action vector into groups (order = display order of the groups). */
export function groupMix(actions: readonly ActionView[], values: readonly number[], mode: ReportGrouping, street: NodeView['street'] = 'pre'): { group: ActionGroup; value: number }[] {
  const out = new Map<string, { group: ActionGroup; value: number }>();
  actions.forEach((a, i) => {
    const g = groupOf(a, mode, street);
    const cur = out.get(g.key);
    const v = Number.isFinite(values[i]) ? values[i] : 0;
    if (cur) cur.value += v;
    else out.set(g.key, { group: g, value: v });
  });
  return [...out.values()].sort((x, y) => x.group.rank - y.group.rank);
}

/** Union of groups over several nodes, in display order (first seen wins ties). */
export function unionGroups(lists: readonly (readonly ActionGroup[])[]): ActionGroup[] {
  const seen = new Map<string, ActionGroup>();
  for (const l of lists) for (const g of l) if (!seen.has(g.key)) seen.set(g.key, g);
  return [...seen.values()].sort((a, b) => a.rank - b.rank);
}

/** Prior- (or reach-) weighted mix over rows; rows with weight 0 or a status other than `on` are skipped. */
export function weightedMix(node: Pick<NodeView, 'strategy' | 'rowStatus' | 'actions'>, weights: ArrayLike<number> | null): number[] {
  const n = node.actions.length;
  const acc = new Array<number>(n).fill(0);
  let tot = 0;
  node.strategy.forEach((row, r) => {
    if (node.rowStatus[r] !== 'on') return;
    const w = weights ? weights[r] ?? 0 : 1;
    if (!(w > 0)) return;
    tot += w;
    for (let a = 0; a < n; a++) acc[a] += w * (row[a] ?? 0);
  });
  return tot > 0 ? acc.map((v) => v / tot) : acc;
}

/** Verdict line (§2.3.7): "Mostly Call 80% · 3-bet 20%", "Always Fold", "Mix: Pat 51% · D1 49%". */
export function verdictOf(labels: readonly string[], mix: readonly number[], minShow = 0.05): string {
  const idx = mix.map((v, i) => ({ v, i })).filter((x) => Number.isFinite(x.v)).sort((a, b) => b.v - a.v || a.i - b.i);
  if (!idx.length || idx[0].v <= 0) return '—';
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  if (idx[0].v >= 0.99) return `Always ${labels[idx[0].i]}`;
  const shown = idx.filter((x) => x.v >= minShow);
  const parts = shown.map((x) => `${labels[x.i]} ${pct(x.v)}`);
  return idx[0].v >= 0.6 ? `Mostly ${parts.join(' · ')}` : `Mix: ${parts.join(' · ')}`;
}

/** Index of the argmax (ties go to display order). */
export function argmax(xs: readonly number[]): number {
  let best = -1;
  let bv = -Infinity;
  xs.forEach((v, i) => { if (Number.isFinite(v) && v > bv + 1e-12) { bv = v; best = i; } });
  return best;
}

/** Default focus action of a node for single-action views (depth heat table, avr ladder): the first aggressive action, else the first action. */
export function defaultFocusAction(actions: readonly ActionView[]): string | null {
  const agg = actions.find((a) => a.family === 'aggressive' || a.family === 'allin');
  if (agg) return agg.key;
  const draw = actions.find((a) => a.family === 'draw' && a.level === 0);
  return draw?.key ?? actions[0]?.key ?? null;
}

export const fmtPct = (v: number | null | undefined, dp = 1): string => (v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(dp)}%`);
export const fmtSigned = (v: number | null | undefined, dp = 2, unit = ''): string =>
  v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}${unit}`;
