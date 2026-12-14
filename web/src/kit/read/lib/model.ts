// Strategy-reading model (WP3): pure helpers shared by ClassMatrix, ClassTable, ActionsTable, DetailPanel, RangesTab,
// BreakdownTab and FilterPanel. No React / DOM. Value imports are relative `.ts` paths so `node --test` runs it.
// Formulas follow SPEC §2.3 and §4.5.3 (mix, action EV, node EV, EV loss, breakdown, snow / break).
import type { ActionView, Capabilities, GameSlug, Grouping, NodeView, RowInfo, ViewMode } from '@contracts';
import { INDIFF_BB, ROW_ON } from '../../../data/derive/rowStatus.ts';

// ───────────────────────── rows and weights ─────────────────────────

/** Rows that take part in aggregates: `on` only (fallback, off and impossible are excluded, §2.12). */
export function isOn(node: NodeView, i: number): boolean { return node.rowStatus[i] === 'on'; }

/**
 * Aggregation weights per row: the reach when known (aligned with `node.rows`), else 1; 0 for rows that are not on.
 * When every on row has zero reach (a class-B node viewed with the actor's reach) the weights fall back to uniform,
 * so the node still shows the behavioural mix of its on rows.
 */
export function rowWeights(node: NodeView, reach: ArrayLike<number> | null): number[] {
  const n = node.rows.length;
  const w = new Array<number>(n).fill(0);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (!isOn(node, i)) continue;
    const r = reach && reach.length === n ? Number(reach[i]) : 1;
    w[i] = Number.isFinite(r) && r > 0 ? r : 0;
    total += w[i];
  }
  if (total <= 0) for (let i = 0; i < n; i++) w[i] = isOn(node, i) ? 1 : 0;
  return w;
}

export function sum(xs: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += Number(xs[i]) || 0;
  return s;
}

/** Reach of the on rows (fraction of dealt hands when the reach array comes from priors × σ). */
export function reachTotal(node: NodeView, reach: ArrayLike<number> | null): number | null {
  if (!reach || reach.length !== node.rows.length) return null;
  let s = 0;
  for (let i = 0; i < node.rows.length; i++) if (isOn(node, i)) s += Math.max(0, Number(reach[i]) || 0);
  return s;
}

// ───────────────────────── aggregates (§4.5.3) ─────────────────────────

/** mix(n, r)[a] = Σ_on r·σ / Σ_on r. */
export function mixOf(node: NodeView, reach: ArrayLike<number> | null): number[] {
  const w = rowWeights(node, reach);
  const W = sum(w);
  return node.actions.map((_, a) => {
    if (W <= 0) return 0;
    let s = 0;
    for (let i = 0; i < w.length; i++) if (w[i] > 0) s += w[i] * (node.strategy[i]?.[a] ?? 0);
    return s / W;
  });
}

function evCell(node: NodeView, i: number, a: number): number | null {
  const v = node.ev?.[i]?.[a];
  return v == null || !Number.isFinite(v) ? null : v;
}

/** actionEv[a] = Σ r·σ·EV / Σ r·σ (null without EV or when no on row takes the action). */
export function actionEvOf(node: NodeView, reach: ArrayLike<number> | null): (number | null)[] {
  const w = rowWeights(node, reach);
  return node.actions.map((_, a) => {
    if (!node.ev) return null;
    let num = 0, den = 0;
    for (let i = 0; i < w.length; i++) {
      if (w[i] <= 0) continue;
      const s = node.strategy[i]?.[a] ?? 0;
      const ev = evCell(node, i, a);
      if (ev == null || s <= 0) continue;
      num += w[i] * s * ev;
      den += w[i] * s;
    }
    return den > 0 ? num / den : null;
  });
}

/** Mean EV of one row under its own mix, Σ_a σ·EV (null when an in-support cell has no EV). */
export function rowEv(node: NodeView, i: number): number | null {
  if (!node.ev) return null;
  let s = 0, any = false;
  for (let a = 0; a < node.actions.length; a++) {
    const p = node.strategy[i]?.[a] ?? 0;
    if (p <= 0) continue;
    const ev = evCell(node, i, a);
    if (ev == null) return null;
    s += p * ev;
    any = true;
  }
  return any ? s : null;
}

/** True when aggregates can only be an equal-weight class average (no reach, and the solution ships no class priors). */
export function unweightedAggregate(node: NodeView, reach: ArrayLike<number> | null): boolean {
  return !reach && node.notes.includes('no-priors');
}

/** Tooltip of the "unweighted" tag next to priorless aggregates (Badugi TD). */
export const UNWEIGHTED_TEXT = 'Unweighted class average: no class priors ship for this game, so the mix is not the node frequency and no node EV is shown.';

/** nodeEv = Σ_c r[c] Σ_a σ·EV / Σ_c r[c]; null without class priors (an equal-weight average is not a node value). */
export function nodeEvOf(node: NodeView, reach: ArrayLike<number> | null): number | null {
  if (!node.ev || unweightedAggregate(node, reach)) return null;
  const w = rowWeights(node, reach);
  let num = 0, den = 0;
  for (let i = 0; i < w.length; i++) {
    if (w[i] <= 0) continue;
    const e = rowEv(node, i);
    if (e == null) continue;
    num += w[i] * e;
    den += w[i];
  }
  return den > 0 ? num / den : null;
}

// ───────────────────────── per-row EV facts ─────────────────────────

export interface RowEvFacts {
  best: number | null;          // display index of the best action (ties → display order)
  evBest: number | null;
  evMix: number | null;         // Σσ·EV
  mixLoss: number | null;       // evBest − evMix = Σσ·loss (≈ 0 at equilibrium)
  top2Gap: number | null;       // gap between the top two in-support EVs
  indifferent: boolean;         // top2Gap < INDIFF_BB
}

/** In-support = σ > ROW_ON (0.5%). */
export function rowEvFacts(node: NodeView, i: number, indiffBb = INDIFF_BB): RowEvFacts {
  const none: RowEvFacts = { best: null, evBest: null, evMix: null, mixLoss: null, top2Gap: null, indifferent: false };
  if (!node.ev || node.rowStatus[i] === 'impossible') return none;
  let best: number | null = null, evBest = -Infinity;
  for (let a = 0; a < node.actions.length; a++) {
    const ev = evCell(node, i, a);
    if (ev == null) continue;
    if (ev > evBest + 1e-12) { evBest = ev; best = a; }
  }
  if (best == null) return none;
  const evMix = rowEv(node, i);
  const sup: number[] = [];
  for (let a = 0; a < node.actions.length; a++) {
    const ev = evCell(node, i, a);
    if (ev != null && (node.strategy[i]?.[a] ?? 0) > ROW_ON) sup.push(ev);
  }
  sup.sort((x, y) => y - x);
  const top2Gap = sup.length >= 2 ? sup[0] - sup[1] : null;
  return { best, evBest, evMix, mixLoss: evMix == null ? null : Math.max(0, evBest - evMix), top2Gap, indifferent: top2Gap != null && top2Gap < indiffBb };
}

/** Loss of action a for row i: evBest − EV(a); null without EV. */
export function rowLoss(node: NodeView, i: number, a: number): number | null {
  const f = rowEvFacts(node, i);
  const ev = evCell(node, i, a);
  return f.evBest == null || ev == null ? null : Math.max(0, f.evBest - ev);
}

export type RowType = 'pure' | 'mixed' | 'indiff';
/** Pure: one action ≥ 99%; ≈ Indifferent: top two in-support EVs within INDIFF_BB (EV families only); else Mixed. */
export function rowType(node: NodeView, i: number): RowType {
  const row = node.strategy[i] ?? [];
  if (row.some((p) => p >= 0.99)) return 'pure';
  if (node.ev && rowEvFacts(node, i).indifferent) return 'indiff';
  return 'mixed';
}

/** Argmax action (display order breaks ties). */
export function argmaxAction(row: readonly number[]): number {
  let b = 0;
  for (let a = 1; a < row.length; a++) if ((row[a] ?? 0) > (row[b] ?? 0) + 1e-12) b = a;
  return b;
}

/** "Mostly Call 80% · 3-bet 20%" (§2.3.7 verdict; replaces the binary RAISE/FOLD). */
export function verdictText(actions: readonly ActionView[], row: readonly number[], labelOf: (a: ActionView) => string = (a) => a.label): string {
  if (!actions.length) return '';
  const b = argmaxAction(row);
  const parts = actions
    .map((a, i) => ({ a, p: row[i] ?? 0 }))
    .filter((x) => x.p >= 0.005)
    .sort((x, y) => y.p - x.p)
    .map((x) => `${labelOf(x.a)} ${fmtPctSmart(x.p)}`);
  if ((row[b] ?? 0) >= 0.99) return `Always ${labelOf(actions[b])}`;
  return `Mostly ${parts.join(' · ')}`;
}

// ───────────────────────── breakdown (§4.5.3, §2.3.9) ─────────────────────────

export interface Breakdown { rangePct: number[]; performed: number[][]; represented: number[][] /* [action][row] */ }

export function breakdownOf(node: NodeView, reach: ArrayLike<number> | null): Breakdown {
  const w = rowWeights(node, reach);
  const W = sum(w);
  const rangePct = w.map((x) => (W > 0 ? x / W : 0));
  const performed = node.rows.map((_, i) => node.actions.map((__, a) => node.strategy[i]?.[a] ?? 0));
  const represented = node.actions.map((_, a) => {
    const col = w.map((x, i) => x * (node.strategy[i]?.[a] ?? 0));
    const s = sum(col);
    return col.map((x) => (s > 0 ? x / s : 0));
  });
  return { rangePct, performed, represented };
}

/** Share of the union of actions `acts` made of each row (Shift-click multi-select in Composition). */
export function representedUnion(node: NodeView, reach: ArrayLike<number> | null, acts: readonly number[]): number[] {
  const w = rowWeights(node, reach);
  const col = w.map((x, i) => x * acts.reduce((s, a) => s + (node.strategy[i]?.[a] ?? 0), 0));
  const s = sum(col);
  return col.map((x) => (s > 0 ? x / s : 0));
}

// ───────────────────────── snow / break (§4.5.5) ─────────────────────────

/** Snow = Σ_{draw ∪ trash} r·σ[pat] / Σr; Break = Σ_{made} r·(1 − σ[pat]) / Σr. Null without a made/draw split or Pat. */
export function snowBreakOf(node: NodeView, reach: ArrayLike<number> | null): { snow: number; brk: number } | null {
  const pat = node.actions.findIndex((a) => a.key === 'pat');
  if (pat < 0 || node.kind !== 'draw') return null;
  if (!node.rows.some((r) => r.kind === 'made') || !node.rows.some((r) => r.kind === 'draw' || r.kind === 'trash')) return null;
  const w = rowWeights(node, reach);
  const W = sum(w);
  if (W <= 0) return null;
  let snow = 0, brk = 0;
  node.rows.forEach((r, i) => {
    if (w[i] <= 0) return;
    const p = node.strategy[i]?.[pat] ?? 0;
    if (r.kind === 'made') brk += w[i] * (1 - p);
    else if (r.kind === 'draw' || r.kind === 'trash') snow += w[i] * p;
  });
  return { snow: snow / W, brk: brk / W };
}

// ───────────────────────── action grouping (§2.3.6) ─────────────────────────

export interface ActionGroup { key: string; label: string; short: string; members: number[]; rep: ActionView }

function betBucket(a: ActionView): 'small' | 'medium' | 'large' | null {
  if (a.potPct == null) return null;
  if (a.potPct <= 50) return 'small';
  if (a.potPct < 150) return 'medium';
  return 'large';
}

/**
 * All (every size) · Grouped (bets small ≤ 50% / medium 75–100% / large ≥ 150% / all-in; preflop raises by level;
 * draws unchanged) · Simple (aggressive / passive / fold; draws Pat / Draw). Graph lists the All rows.
 */
export function groupActions(actions: readonly ActionView[], grouping: Grouping): ActionGroup[] {
  const single = (a: ActionView, i: number): ActionGroup => ({ key: a.key, label: a.label, short: a.short, members: [i], rep: a });
  if (grouping === 'all' || grouping === 'graph') return actions.map(single);
  const groups: ActionGroup[] = [];
  const add = (key: string, label: string, short: string, i: number) => {
    const g = groups.find((x) => x.key === key);
    if (g) g.members.push(i);
    else groups.push({ key, label, short, members: [i], rep: actions[i] });
  };
  actions.forEach((a, i) => {
    if (grouping === 'simple') {
      if (a.family === 'draw') return a.key === 'pat' ? add('pat', 'Pat', 'Pat', i) : add('draw', 'Draw', 'Draw', i);
      if (a.family === 'aggressive' || a.family === 'allin') return add('agg', 'Aggressive', 'Agg', i);
      if (a.family === 'passive') return add('passive', 'Passive', 'Pass', i);
      return add('fold', 'Fold', 'F', i);
    }
    // grouped
    if (a.family === 'aggressive') {
      const b = betBucket(a);
      if (b) return add(`bet:${b}`, b === 'small' ? 'Bet small (≤ 50%)' : b === 'medium' ? 'Bet medium (75–100%)' : 'Bet large (≥ 150%)', b === 'small' ? 'BS' : b === 'medium' ? 'BM' : 'BL', i);
      return add(`lvl:${a.level}`, levelLabel(a), a.short, i);
    }
    if (a.family === 'allin') return add('allin', 'All-in', 'AI', i);
    return groups.push(single(a, i));
  });
  return groups;
}

function levelLabel(a: ActionView): string {
  const k = a.key.split(':')[0];
  if (k === '3bet') return '3-bet';
  if (k === '3bet_small') return 'Small 3-bet';
  if (k === '4bet' || k === '4bet_small') return '4-bet';
  if (k === 'open') return 'Open';
  if (k === 'iso' || k === 'iso_big') return 'Iso raise';
  return `Raise (level ${a.level})`;
}

export const GROUPING_ORDER: Grouping[] = ['all', 'grouped', 'simple', 'graph'];
export const GROUPING_LABEL: Record<Grouping, string> = { all: 'All', grouped: 'Grouped', simple: 'Simple', graph: 'Graph' };
export function nextGrouping(g: Grouping, dir: 1 | -1 = 1): Grouping {
  const i = GROUPING_ORDER.indexOf(g);
  return GROUPING_ORDER[(i + dir + GROUPING_ORDER.length) % GROUPING_ORDER.length];
}

// ───────────────────────── labels and units ─────────────────────────

/**
 * Size label in the chosen unit (§2.3.6): bb strips the "(x% pot)" suffix; % pot shows "Bet 75%" where a pot % exists
 * (otherwise the bb label); FL small bets append "SB" to the street-relative amount (1 SB = 1 bb, §0.4).
 */
export function actionText(a: ActionView, unit: 'bb' | 'pot' | 'sb'): string {
  const base = a.label.replace(/\s*\(\d+(?:\.\d+)?% pot\)/g, '').trim();
  if (unit === 'pot' && a.potPct != null && a.family !== 'draw') {
    const verb = base.split(' ')[0] || 'Bet';
    return `${verb} ${Math.round(a.potPct)}%`;
  }
  if (unit === 'sb' && /\d$/.test(base)) return `${base} SB`;
  return base;
}

/** Percent with one decimal; tiny non-zero values keep two significant decimals so mixes are never rounded away. */
export function fmtPct(x: number | null | undefined, dp = 1): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(dp)}%`;
}
/** 0.251 → "25.1%", 1 → "100%", 0 → "0%". */
export function fmtPctSmart(x: number): string {
  if (!Number.isFinite(x)) return '—';
  if (x >= 0.9995) return '100%';
  if (x <= 0) return '0%';
  if (x < 0.001) return '<0.1%';
  return `${(x * 100).toFixed(1)}%`;
}
/** Signed EV in bb or % pot: "+3.25", "−0.25", "+12.4% pot". U+2212 for minus. */
export function fmtEv(x: number | null | undefined, unit: 'bb' | 'pot' = 'bb', potBb: number | null = null, dp = 2): string {
  if (x == null || !Number.isFinite(x)) return '—';
  if (unit === 'pot') {
    if (!potBb || potBb <= 0) return '—';
    const v = (100 * x) / potBb;
    return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`;
  }
  const r = Number(x.toFixed(dp));
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(dp)}`;
}
/** Unsigned loss: "1.86" or "33.8%". */
export function fmtLoss(x: number | null | undefined, unit: 'bb' | 'pot' = 'bb', potBb: number | null = null): string {
  if (x == null || !Number.isFinite(x)) return '—';
  if (unit === 'pot') return potBb && potBb > 0 ? `${((100 * x) / potBb).toFixed(1)}%` : '—';
  return x.toFixed(2);
}
/** ≈ combos: share × 2,598,960 (no card removal). "72.8k", "1.2M", "940". */
export const DEALT_HANDS = 2598960;
export function fmtCombos(share: number | null | undefined): string {
  if (share == null || !Number.isFinite(share)) return '—';
  const c = share * DEALT_HANDS;
  if (c >= 1e6) return `${(c / 1e6).toFixed(2)}M`;
  if (c >= 1e4) return `${(c / 1e3).toFixed(1)}k`;
  if (c >= 1e3) return `${(c / 1e3).toFixed(2)}k`;
  return c.toFixed(0);
}

// ───────────────────────── view modes (§2.3.4) ─────────────────────────

export const VIEW_ORDER: readonly ViewMode[] = ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'all', 'eq', 'eqr', 'imp', 'rng', 'diff'];
export const VIEW_LABEL: Record<ViewMode, string> = {
  s: 'Strategy', sev: 'Strategy + EV', seq: 'Strategy + EQ', ev: 'EV', loss: 'EV loss', cmp: 'Compare EV', all: 'All',
  eq: 'Equity', eqr: 'EQR', imp: 'Improve %', rng: 'Range', diff: 'Diff vs pinned node',
};
export const VIEW_HINT: Record<ViewMode, string> = {
  s: 'Action split per class', sev: 'Split + best-action EV', seq: 'Split + equity', ev: 'Class EV heat (Σ σ·EV)',
  loss: 'EV given up vs the best action', cmp: 'EV(A) − EV(B) per class', all: 'Every action’s EV inside each tile',
  eq: 'Equity per class', eqr: '(EV + committed) / (equity · pot)', imp: 'P(final tier at or better than the target)',
  rng: 'Reach heat + ≈ combos', diff: 'Δ frequency vs the baseline node',
};

export const REASON_EV = 'No per-class EV in this solution: EV exists in Full-hand trees (Cash 50–200, MTT 50–100) and Triple Draw';
export const REASON_EQ = 'No equity source here: equity exists for heads-up and real-card pre-draw classes (research table) and, with a card model, at draw and post-draw nodes';
export const REASON_EQR = 'EQR needs per-class EV and a card-model equity at the same node; elsewhere EV is net from hand start and equity is a class-average research table, so their ratio means nothing';
export const REASON_IMP = 'Improve % needs a draw node and a card model (none ships for Badugi / multiway)';
export const REASON_PREVIEW = 'EV views are disabled during the preflop preview (the full tree is still loading)';

export interface ViewSupportInput {
  caps: Pick<Capabilities, 'ev' | 'equity' | 'postModel' | 'views'>;
  node: Pick<NodeView, 'kind' | 'street' | 'ev' | 'actions' | 'notes' | 'rows'>;
  /** A card model is loaded or loadable for this game (deuce, a5, high, archie, badeucy, badacey; TD deuce/a5 borrowed). */
  cardModel: boolean;
  /**
   * A card model file exists for Improve % at this node (transitions only; no post-space reach needed). Defaults to
   * `cardModel`. See impModelAvailable.
   */
  impModel?: boolean;
  /** Baseline node rows for `diff` (null = no baseline set). */
  diffBaseRows?: readonly RowInfo[] | null;
}

/** true = enabled; string = the disabled reason. Order = VIEW_ORDER. */
/** Games that ship a card model (`card_model.json` transitions): Improve % works at their draw nodes. */
export const CARD_MODEL_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'high', 'archie', 'badeucy', 'badacey'];

/**
 * Improve % needs only the class transitions of a card model, not post-space reach (§2.3.4: hu/full, hu/pre and rc at
 * draw nodes; TD deuce / a5 at the first draw with the borrowed model; never mw or Badugi).
 */
export function impModelAvailable(sol: { family: string; game: GameSlug }, node: Pick<NodeView, 'kind' | 'street'>): boolean {
  if (sol.family === 'mw' || !CARD_MODEL_GAMES.includes(sol.game) || node.kind !== 'draw') return false;
  if (sol.family === 'td') return (sol.game === 'deuce' || sol.game === 'a5') && node.street === 'draw1';
  return true;
}

export function viewSupport(inp: ViewSupportInput): Record<ViewMode, true | string> {
  const { caps, node } = inp;
  const preview = node.notes.includes('preview');
  const decision = node.kind !== 'terminal' && node.actions.length > 0;
  const hasEv = caps.ev && node.ev != null;
  const evReason = !caps.ev || !node.ev ? REASON_EV : preview ? REASON_PREVIEW : null;
  const space = node.rows[0]?.space ?? 'pre';
  const preDraw = node.street === 'pre' && space === 'pre';
  const drawOrPost = !preDraw;
  // Pre-class rows without a post model (hu/pre, rc draw nodes) read the research table like pre-draw nodes.
  const researchRows = preDraw || (space === 'pre' && !caps.postModel);
  const eqOk = caps.equity !== 'none' && (researchRows ? caps.equity !== 'model' : inp.cardModel && caps.postModel);
  const out = {} as Record<ViewMode, true | string>;
  for (const v of VIEW_ORDER) {
    let r: true | string = true;
    switch (v) {
      case 's': r = decision ? true : 'No decision at this node'; break;
      case 'sev': case 'ev': case 'loss': case 'all':
        r = evReason ?? (decision ? true : 'No decision at this node'); break;
      case 'cmp':
        r = evReason ?? (node.actions.length >= 2 ? true : 'Compare needs at least two actions'); break;
      case 'seq': case 'eq':
        r = eqOk ? true : REASON_EQ; break;
      case 'eqr':
        r = hasEv && !preview && drawOrPost && inp.cardModel && caps.postModel ? true : REASON_EQR; break;
      case 'imp':
        r = node.kind === 'draw' && (inp.impModel ?? inp.cardModel) ? true : REASON_IMP; break;
      case 'rng': r = true; break;
      case 'diff':
        if (!inp.diffBaseRows) r = 'Set a baseline first: Shift+C pins the current node as the diff baseline';
        else if (inp.diffBaseRows.length !== node.rows.length || inp.diffBaseRows.some((x, i) => x.key !== node.rows[i]?.key)) r = 'Diff needs the same row space at both nodes';
        break;
    }
    // The solution's capability list is authoritative where it says no (e.g. mw has no seq).
    if (r === true && caps.views.length && !caps.views.includes(v) && v !== 'diff') {
      r = v === 'imp' ? REASON_IMP : v === 'eqr' ? REASON_EQR : v === 'eq' || v === 'seq' ? REASON_EQ : ['sev', 'ev', 'loss', 'cmp', 'all'].includes(v) ? REASON_EV : 'Not available for this solution';
    }
    out[v] = r;
  }
  return out;
}

/** Next enabled view in table order (`1` → +1, `Shift+1` → −1). Returns `current` when nothing else is enabled. */
export function cycleView(support: Record<ViewMode, true | string>, current: ViewMode, dir: 1 | -1 = 1): ViewMode {
  const n = VIEW_ORDER.length;
  let i = VIEW_ORDER.indexOf(current);
  if (i < 0) i = 0;
  for (let k = 1; k <= n; k++) {
    const v = VIEW_ORDER[(i + dir * k + n * 2) % n];
    if (support[v] === true) return v;
  }
  return current;
}

/**
 * Default compare pair (§2.3.4): draw node → Pat vs D1; first to act post-draw → most frequent bet vs Check;
 * facing a bet → Call vs Fold; preflop → most frequent aggressive vs passive.
 */
export function defaultCmpPair(node: Pick<NodeView, 'actions' | 'street' | 'kind'>, mix: readonly number[]): [string, string] | null {
  const A = node.actions;
  if (A.length < 2) return null;
  const by = (k: string) => A.find((a) => a.key === k);
  const mostFrequent = (pred: (a: ActionView) => boolean): ActionView | undefined => {
    let best: ActionView | undefined, p = -1;
    A.forEach((a, i) => { if (pred(a) && (mix[i] ?? 0) > p) { p = mix[i] ?? 0; best = a; } });
    return best;
  };
  if (node.kind === 'draw') {
    const pat = by('pat'), d1 = by('d1');
    if (pat && d1) return [pat.key, d1.key];
    return [A[0].key, A[1].key];
  }
  const agg = mostFrequent((a) => a.family === 'aggressive' || a.family === 'allin');
  const check = by('check');
  const call = A.find((a) => a.family === 'passive' && a.key !== 'check');
  const fold = by('fold');
  if (node.street !== 'pre') {
    if (check && agg) return [agg.key, check.key];
    if (call && fold) return [call.key, fold.key];
  } else {
    const passive = mostFrequent((a) => a.family === 'passive');
    if (agg && passive) return [agg.key, passive.key];
    if (agg && fold) return [agg.key, fold.key];
    if (call && fold) return [call.key, fold.key];
  }
  return [A[0].key, A[1].key];
}

// ───────────────────────── Copy as Lab range (§2.3.8) ─────────────────────────

/**
 * `#pat8@0.42,#pat9@0.88,…`: weights normalized so the largest is 1 (written without `@`), two decimals, zero rows
 * dropped. Only class slugs (pre space) have a Lab syntax.
 */
export function labRangeString(rows: readonly RowInfo[], weights: ArrayLike<number>): string {
  let max = 0;
  for (let i = 0; i < rows.length; i++) max = Math.max(max, Number(weights[i]) || 0);
  if (max <= 0) return '';
  const parts: string[] = [];
  rows.forEach((r, i) => {
    const w = (Number(weights[i]) || 0) / max;
    const q = Math.round(w * 100) / 100;
    if (q <= 0) return;
    parts.push(q >= 1 ? `#${r.key}` : `#${r.key}@${q.toFixed(2).replace(/0$/, '')}`);
  });
  return parts.join(',');
}

// ───────────────────────── misc ─────────────────────────

/** Rows of a 0..1 metric, bucketed (equity buckets 0–25 / 25–50 / 50–75 / 75–100%). */
export function equityBucket(eq: number): 0 | 1 | 2 | 3 {
  if (eq < 0.25) return 0;
  if (eq < 0.5) return 1;
  if (eq < 0.75) return 2;
  return 3;
}
export const EQ_BUCKET_LABEL = ['Equity 0–25%', 'Equity 25–50%', 'Equity 50–75%', 'Equity 75–100%'] as const;

/** Index of an action key in the node (−1 when missing). */
export function actionIndex(node: Pick<NodeView, 'actions'>, key: string): number { return node.actions.findIndex((a) => a.key === key); }

/**
 * The Diff view's Δ action: `chosen` when the node has it, else the action whose frequency changes most between the
 * baseline and this node (Σ |Δ| over rows on at both; ties → the first such action), else the first action. Without a
 * baseline it is `chosen` or the first action.
 */
export function diffActionKey(node: NodeView, base: NodeView | null | undefined, chosen?: string | null): string | null {
  if (chosen && actionIndex(node, chosen) >= 0) return chosen;
  let best: string | null = null;
  let bestSum = 0;
  if (base) {
    for (const a of node.actions) {
      const sum = diffVsBase(node, base, a.key).reduce<number>((s, v) => s + (v == null ? 0 : Math.abs(v)), 0);
      if (sum > bestSum + 1e-12) { best = a.key; bestSum = sum; }
    }
  }
  return best ?? chosen ?? node.actions[0]?.key ?? null;
}

/** Δ frequency of action `key` per row vs a baseline node with the same row keys (null where either side is not on). */
export function diffVsBase(node: NodeView, base: NodeView, key: string): (number | null)[] {
  const a = actionIndex(node, key);
  const b = actionIndex(base, key);
  return node.rows.map((r, i) => {
    const j = base.rows.findIndex((x) => x.key === r.key);
    if (a < 0 || b < 0 || j < 0 || node.rowStatus[i] !== 'on' || base.rowStatus[j] !== 'on') return null;
    return (node.strategy[i]?.[a] ?? 0) - (base.strategy[j]?.[b] ?? 0);
  });
}
