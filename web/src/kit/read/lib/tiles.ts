// Tile model of the Class Matrix (SPEC §2.3.2, §2.3.4): fill height by scale, per-view metric and heat input.
// Pure; the component maps `heat` to colours with the theme.
import type { NodeView, OffPathClass, RowStatus, ViewMode } from '@contracts';
import { actionIndex, diffActionKey, diffVsBase, fmtEv, fmtLoss, fmtPctSmart, nodeEvOf, rowEv, rowEvFacts, rowLoss } from './model.ts';
import { rowEqr } from './equity.ts';

export type HeatKind = 'div' | 'seq' | null;
export interface TileModel {
  key: string;
  idx: number;
  status: RowStatus;
  /** 0..1 fill height (scale). */
  h: number;
  /** Reach-derived text for the top-right corner ("2.8%"); null when not shown. */
  reachText: string | null;
  /** Bottom-right metric text (EV, loss, Δ, equity…); null for plain Strategy. */
  metric: string | null;
  /** Heat input: diverging value with its max abs, or sequential 0..1; null → strategy fill. */
  heat: { kind: 'div'; x: number; maxAbs: number; band: number } | { kind: 'seq'; t: number } | null;
  /** EV list for the `all` view. */
  all: { idx: number; ev: number | null; best: boolean }[] | null;
  indifferent: boolean;
  /** Filters (§2.3.7): 0 = filtered out (dimmed), fractions re-weight the fill; null = no narrowing filter. */
  pass: number | null;
}

export interface TileInput {
  node: NodeView;
  reach: ArrayLike<number> | null;
  view: ViewMode;
  scale: 'rh' | 'fh' | 'nm';
  /** Per-row metric for eq / seq / eqr (equity) or imp (improve %). */
  metric?: readonly (number | null)[] | null;
  actionFilter?: readonly string[];
  cmp?: readonly [string, string];
  diffBase?: NodeView | null;
  evUnit: 'bb' | 'pot';
  potBb: number | null;
  offPath: OffPathClass;
  cmpThresholdBb?: number;
  anteBb?: number;
  /** Filter weights per row (FilterPanel / usePassing); null = no narrowing filter. */
  pass?: readonly number[] | null;
  /** Bar scaling of the filters: Share of range (fill × weight) or Within class (fill unchanged, only dimming). */
  passScaling?: 'range' | 'full';
}

const STRATEGY_VIEWS: ReadonlySet<ViewMode> = new Set<ViewMode>(['s', 'sev', 'seq', 'all']);
export function isStrategyView(v: ViewMode): boolean { return STRATEGY_VIEWS.has(v); }

export function tileModels(inp: TileInput): TileModel[] {
  const { node, reach, view, scale, evUnit, potBb, offPath } = inp;
  const n = node.rows.length;
  const hasReach = !!reach && reach.length === n;
  const r = (i: number) => (hasReach ? Math.max(0, Number(reach![i]) || 0) : 1);
  let maxR = 0, sumR = 0;
  for (let i = 0; i < n; i++) if (node.rowStatus[i] === 'on') { maxR = Math.max(maxR, r(i)); sumR += r(i); }
  const evHidden = offPath === 'A' || offPath === 'C';
  const showEv = (x: number | null) => (evHidden ? '—' : fmtEv(x, evUnit, potBb));

  // per-view numeric values (null = "—")
  let vals: (number | null)[] = new Array(n).fill(null);
  let heatKind: HeatKind = null;
  let band = 0;
  const filt = inp.actionFilter?.length ? actionIndex(node, inp.actionFilter[0]) : -1;
  switch (view) {
    case 'ev': {
      const ne = nodeEvOf(node, reach) ?? 0;
      vals = node.rows.map((_, i) => { const e = rowEv(node, i); return e == null ? null : e - ne; });
      heatKind = 'div';
      break;
    }
    case 'loss':
      vals = node.rows.map((_, i) => (filt >= 0 ? rowLoss(node, i, filt) : rowEvFacts(node, i).mixLoss));
      heatKind = 'seq';
      break;
    case 'cmp': {
      const [ka, kb] = inp.cmp ?? ['', ''];
      const a = actionIndex(node, ka), b = actionIndex(node, kb);
      vals = node.rows.map((_, i) => {
        const ea = node.ev?.[i]?.[a], eb = node.ev?.[i]?.[b];
        return a < 0 || b < 0 || ea == null || eb == null || !Number.isFinite(ea) || !Number.isFinite(eb) ? null : ea - eb;
      });
      heatKind = 'div';
      band = inp.cmpThresholdBb ?? 0.05;
      break;
    }
    case 'eq': case 'imp':
      vals = node.rows.map((_, i) => inp.metric?.[i] ?? null);
      heatKind = 'seq';
      break;
    case 'eqr': {
      const evs = node.rows.map((_, i) => rowEv(node, i));
      const committed = node.potBb == null ? 0 : Math.max(0, (node.potBb - (inp.anteBb ?? 0) - (node.toCallBb ?? 0)) / 2);
      vals = rowEqr(evs, inp.metric ?? [], committed, node.potBb ?? 0).map((x) => (x == null ? null : x - 1));
      heatKind = 'div';
      break;
    }
    case 'rng':
      vals = node.rows.map((_, i) => (maxR > 0 ? r(i) / maxR : null));
      heatKind = 'seq';
      break;
    case 'diff': {
      const key = diffActionKey(node, inp.diffBase, inp.actionFilter?.[0]);
      vals = inp.diffBase && key ? diffVsBase(node, inp.diffBase, key) : vals;
      heatKind = 'div';
      break;
    }
    default: break;
  }
  let maxAbs = 0, maxSeq = 0;
  node.rows.forEach((_, i) => {
    const v = vals[i];
    if (v == null || node.rowStatus[i] !== 'on') return;
    maxAbs = Math.max(maxAbs, Math.abs(v));
    maxSeq = Math.max(maxSeq, v);
  });
  if (view === 'diff') maxAbs = Math.max(maxAbs, 0.25);
  if (view === 'eqr') maxAbs = Math.max(maxAbs, 0.25);

  return node.rows.map((row, i) => {
    const status = node.rowStatus[i];
    const on = status === 'on';
    const pw = inp.pass && inp.pass.length === n ? Math.max(0, Math.min(1, Number(inp.pass[i]) || 0)) : null;
    const h0 = !on ? 1 : scale === 'fh' || !hasReach ? 1 : maxR > 0 ? r(i) / maxR : 0;
    const h = on && pw != null && inp.passScaling !== 'full' ? h0 * pw : h0;
    let reachText: string | null = null;
    if (on && hasReach) {
      if (scale === 'rh' || view === 'rng') reachText = fmtPctSmart(r(i));
      else if (scale === 'nm') reachText = sumR > 0 ? fmtPctSmart(r(i) / sumR) : null;
    }
    const facts = rowEvFacts(node, i);
    let metric: string | null = null;
    let heat: TileModel['heat'] = null;
    let all: TileModel['all'] = null;
    const v = vals[i];
    switch (view) {
      case 'sev': metric = facts.evBest == null ? null : showEv(facts.evBest); break;
      case 'seq': metric = inp.metric?.[i] == null ? null : fmtPctSmart(inp.metric[i] as number); break;
      case 'ev': { const e = rowEv(node, i); metric = e == null ? '—' : showEv(e); break; }
      case 'loss': metric = evHidden ? '—' : fmtLoss(v, evUnit, potBb); break;
      case 'cmp': metric = evHidden ? '—' : v == null ? '—' : fmtEv(v, evUnit, potBb); break;
      case 'eq': case 'imp': metric = v == null ? '—' : fmtPctSmart(v); break;
      case 'eqr': metric = v == null ? '—' : (v + 1).toFixed(2); break;
      case 'rng': metric = reachText; break;
      case 'diff': metric = v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}pp`; break;
      case 'all':
        all = node.actions.map((_, a) => {
          const e = node.ev?.[i]?.[a];
          return { idx: a, ev: e == null || !Number.isFinite(e) || evHidden ? null : e, best: facts.best === a };
        });
        break;
      default: break;
    }
    if (on && v != null && heatKind === 'div') heat = { kind: 'div', x: v, maxAbs: maxAbs || 1, band };
    if (on && v != null && heatKind === 'seq') heat = { kind: 'seq', t: view === 'eq' || view === 'imp' ? v : maxSeq > 0 ? v / maxSeq : 0 };
    return { key: row.key, idx: i, status, h, reachText, metric, heat, all, indifferent: !!node.ev && facts.indifferent, pass: pw };
  });
}
