// Class across spots (§2.7 `classx`): one class (pre space) or tier (post space) through every decision spot of a
// solution, with verdict, mix, EV and reach. Per-family row generators:
//   hu/full  preflop spots, draw spots by pot type and opponent draw, first post-draw decision per matchup
//   hu/pre   rfi, bb_3bet, opener_vs_3bet, bb_vs_limp, opener_vs_iso, BB draw, LP draw (averaged) — the synthetic tree
//   rc       rfi, bb_3bet, opener_vs_3bet, draws oop / ip (the LP pat share per BB draw from the snow table), plus the
//            IP and BB pat rates by blocker tier for exact hands
//   td       preflop SB / BB, draw 1 BB / SB, first bet per pot type
//   mw       RFI per position, vs open per opener × hero (reach-weighted over open sizes, defend verdict), vs 3-bet per opener
// Class A / B nodes and pruned lines are omitted. Pure module (the DeriveApi is passed in). Owner: WP7.
import type { SolutionId } from '../../../contracts/ids.ts';
import type { DeriveApi } from '../../../contracts/data.ts';
import type { NodeView, OffPathClass, PathStep, RowInfo, Street, TreeAdapter } from '../../../contracts/node.ts';
import { verdictOf } from './actions.ts';
import { defendOf, defendVerdict, positionsFromTree } from './positions.ts';
import { drawHistory, drawName, potTypeOf, STREET_ORDER, tokensOfPath, walkTree, type WalkItem } from './walk.ts';

/** One decision spot of the solution for one class (or blocker tier), as listed by the `classx` report. */
export interface ClassAcrossRow {
  /** Stable row id. */
  key: string;
  /** Spot order (BFS order of the walk); the default sort. */
  order: number;
  /** Human spot label, e.g. "Single-raised · BB draw". */
  spot: string;
  /** `by=` grouping dimensions of the classx report. */
  spotType: string;
  street: Street;
  /** Path to the spot; `adapter.tokensOf(path)` is the Study `n=` line. */
  path: PathStep[];
  tokens: string[];
  nodeId: string;
  /** Acting seat label (LP / BB / SB / UTG2 …). */
  actor: string;
  /** The class / tier row key the spot was evaluated for. */
  rowKey: string;
  /** Action mix of the row at this spot, in display order. */
  mix: { key: string; label: string; freq: number }[];
  /** Row EV in bb where the solution has per-class EV, else null. */
  ev: number | null;
  /** Short verdict text (§2.3.7). */
  verdict: string;
  /**
   * Reach at this spot, when known. Pre-space classes: the share of the dealt hands OF THIS CLASS that arrive here
   * (own-path probability; the class prior divided out). Post-space tiers: the joint share of all dealt hands that
   * arrive here holding the tier (card-model estimate, `reachModel`).
   */
  reach: number | null;
  /** True when the reach is a card-model estimate (post space). */
  reachModel?: boolean;
  /** Extra caption (e.g. "averaged over BB's draw", "real cards · blocker tier 4"). */
  note?: string;
}

export interface ClassAcrossOptions {
  sol: SolutionId;
  /** Restrict to one street; all streets when omitted. */
  street?: Street;
  /**
   * rc only (the snow report view): `byVsDraw` (LP pat rate per BB draw, columns Pat / D1 / D2 / D3) sets the Pat share of
   * the LP draw rows; with the exact hand's blocker tier, `ipByBlocker` / `oopByBlocker` add the "pat rate by blocker
   * tier" rows of LP and BB.
   */
  snow?: { rows: RowInfo[]; ipByBlocker: number[][]; oopByBlocker?: number[][]; byVsDraw?: number[][] } | null;
  blockerTier?: number | null;
}

/** Row space of a key: 'pre' when it is a class of `rowsFor('pre')`, 'post' for a tier, null when unknown. */
export function rowSpaceOf(adapter: TreeAdapter, rowKey: string): 'pre' | 'post' | null {
  if (adapter.rowsFor('pre').some((r) => r.key === rowKey)) return 'pre';
  if (adapter.rowsFor('post').some((r) => r.key === rowKey)) return 'post';
  return null;
}

function rowEv(node: NodeView, r: number): number | null {
  if (!node.ev) return null;
  const ev = node.ev[r];
  const s = node.strategy[r];
  if (!ev || !s) return null;
  let acc = 0;
  for (let a = 0; a < s.length; a++) {
    const v = ev[a];
    if ((s[a] ?? 0) > 0 && !Number.isFinite(v)) return null;
    if ((s[a] ?? 0) > 0) acc += s[a] * v;
  }
  return Number.isFinite(acc) ? acc : null;
}

function safeOff(derive: DeriveApi, path: PathStep[]): OffPathClass {
  try { return derive.offPath(path); } catch { return 'on'; }
}

/** Reach of `rowKey` at the end of `path` for `seat` (see ClassAcrossRow.reach). */
export function rowReach(adapter: TreeAdapter, derive: DeriveApi, path: PathStep[], seat: number, space: 'pre' | 'post', rowKey: string): { v: number | null; model: boolean } {
  try {
    const rr = derive.reachAlong(path, seat);
    const idx = adapter.rowsFor(space).findIndex((x) => x.key === rowKey);
    if (idx < 0) return { v: null, model: false };
    if (space === 'post') {
      const v = rr.post ? rr.post[idx] : undefined;
      return { v: v != null && Number.isFinite(v) ? v : null, model: rr.model };
    }
    const prior = adapter.priors()?.[idx];
    const joint = rr.pre ? rr.pre[idx] : undefined;
    if (joint == null || !Number.isFinite(joint) || prior == null || !(prior > 0)) return { v: null, model: false };
    return { v: Math.max(0, Math.min(1, joint / prior)), model: false };
  } catch { return { v: null, model: false }; }
}

function prevActionLabel(adapter: TreeAdapter, path: readonly PathStep[]): string | null {
  const last = path[path.length - 1];
  if (!last) return null;
  const n = adapter.node(last.nodeId);
  return n?.actions[last.actionIdx]?.label ?? null;
}

function spotLabel(adapter: TreeAdapter, it: WalkItem, tokens: string[]): { spot: string; spotType: string; note?: string } {
  const fam = adapter.sol.family;
  const node = it.node;
  const actor = node.actor?.label ?? '?';
  // preflop part of the line (tokens up to the first draw token)
  const firstDraw = tokens.findIndex((t) => t === 'p' || /^d[123]$/.test(t));
  const pre = firstDraw >= 0 ? tokens.slice(0, firstDraw) : tokens;
  if (node.street === 'pre') {
    if (!it.path.length) return { spot: `${actor} first in`, spotType: 'Preflop' };
    const prev = prevActionLabel(adapter, it.path);
    return { spot: `${actor} facing ${prev ?? tokens[tokens.length - 1]}`, spotType: 'Preflop' };
  }
  const pot = potTypeOf(pre, fam);
  const hist = drawHistory(adapter, it.path);
  if (node.kind === 'draw') {
    const before = hist.filter((h) => h.seat !== node.actor?.seat);
    const vs = before.length ? ` · vs ${before.map((h) => `${h.label} ${drawName(h.k)}`).join(', ')}` : '';
    const note = node.notes.includes('ip-averaged-over-oop-draw') ? 'averaged over the opponent’s draw' : undefined;
    return { spot: `${pot.label} · ${actor} draw${vs}`, spotType: pot.label, note };
  }
  const m = hist.map((h) => `${h.label} ${drawName(h.k)}`).join(' × ');
  return { spot: `${pot.label} · ${actor} first post-draw${m ? ` · ${m}` : ''}`, spotType: pot.label };
}

/**
 * The `classx` rows of one class or tier through every decision spot of the solution (§2.7). Class A / B nodes
 * (derive.offPath ≠ on), rows that are not `on` at the node and pruned lines are omitted.
 */
export function classAcrossRows(adapter: TreeAdapter, derive: DeriveApi, rowKey: string, opts: ClassAcrossOptions): ClassAcrossRow[] {
  const space = rowSpaceOf(adapter, rowKey);
  if (!space) return [];
  const rows = adapter.sol.family === 'mw' ? mwRows(adapter, derive, rowKey) : treeRows(adapter, derive, rowKey, space, opts);
  const filtered = opts.street ? rows.filter((r) => r.street === opts.street) : rows;
  return filtered.sort((a, b) => a.order - b.order);
}

function treeRows(adapter: TreeAdapter, derive: DeriveApi, rowKey: string, space: 'pre' | 'post', opts: ClassAcrossOptions): ClassAcrossRow[] {
  const out: ClassAcrossRow[] = [];
  let order = 0;
  const firstDraw: Partial<Record<number, { it: WalkItem; tokens: string[] }>> = {};
  const rc = adapter.sol.family === 'rc' && space === 'pre' && opts.snow ? opts.snow : null;
  const snowIdx = rc ? rc.rows.findIndex((x) => x.key === rowKey) : -1;
  walkTree(adapter, (it) => {
    const node = it.node;
    if (node.kind === 'terminal' || !node.actor || node.actions.length === 0) return;
    if (node.kind === 'draw' && !firstDraw[node.actor.seat]) firstDraw[node.actor.seat] = { it, tokens: tokensOfPath(adapter, it.path) };
    const r = node.rows.findIndex((x) => x.key === rowKey);
    if (r < 0 || node.rows[r].space !== space) return;
    if (node.rowStatus[r] !== 'on') return;
    if (node.forced) return;
    if (safeOff(derive, it.path) !== 'on') return;
    const tokens = tokensOfPath(adapter, it.path);
    const label = spotLabel(adapter, it, tokens);
    const strat = node.strategy[r] ?? [];
    let mix = node.actions.map((a, i) => ({ key: a.key, label: a.label, freq: strat[i] ?? 0 }));
    let note = label.note;
    // rc: the tree's LP draw rows carry `draws.ip` averaged over BB's draw; the solver's per-matchup pat rate is the snow
    // table `ip_pat_by_vs_draw[class][k]` (k = BB's draw). Pat takes that rate; the draw split keeps its proportions.
    if (rc?.byVsDraw && snowIdx >= 0 && node.kind === 'draw' && node.notes.includes('ip-averaged-over-oop-draw')) {
      const opp = drawHistory(adapter, it.path).filter((h) => h.seat !== node.actor?.seat).pop();
      const fixed = opp ? withPatShare(mix, rc.byVsDraw[snowIdx]?.[opp.k]) : null;
      if (opp && fixed) { mix = fixed.mix; note = `pat rate vs ${opp.label} ${drawName(opp.k)} from the real-card snow table${fixed.even ? ' (draw split not in the table: shown even)' : ' (draw split rescaled)'}`; }
    }
    const reach = rowReach(adapter, derive, it.path, node.actor.seat, space, rowKey);
    out.push({
      key: `${tokens.join('-') || 'root'}#${it.nodeId}`, order: order++, spot: label.spot, spotType: label.spotType, street: node.street, path: it.path, tokens, nodeId: it.nodeId,
      actor: node.actor.label, rowKey, mix, ev: rowEv(node, r), verdict: verdictOf(mix.map((m) => m.label), mix.map((m) => m.freq)),
      reach: reach.v, reachModel: reach.model, note,
    });
  }, (it) => it.node.street === 'pre' || it.node.street === 'draw1');
  // rc: exact-hand pat rate by blocker tier (solver-native snow table), LP (in position) then BB
  if (rc && opts.blockerTier != null && snowIdx >= 0) {
    const tier = Math.max(0, Math.min(4, opts.blockerTier));
    const sides: { seat: number; table: number[][] | undefined; key: string; fallback: string }[] = [
      { seat: 0, table: rc.ipByBlocker, key: `snow-blk-${tier}`, fallback: 'IP' },
      { seat: 1, table: rc.oopByBlocker, key: `snow-oop-blk-${tier}`, fallback: 'BB' },
    ];
    for (const side of sides) {
      const at = firstDraw[side.seat];
      const v = side.table?.[snowIdx]?.[tier];
      if (!at || v == null || !Number.isFinite(v)) continue;
      const actor = at.it.node.actor?.label ?? side.fallback;
      const mix = [{ key: 'pat', label: 'Pat', freq: v }, { key: 'draw', label: 'Draw', freq: Math.max(0, 1 - v) }];
      out.push({
        key: side.key, order: order++, spot: `${actor} draw · pat rate with blocker tier ${tier === 4 ? '4+' : tier}`,
        spotType: 'Real cards', street: 'draw1', path: at.it.path, tokens: at.tokens, nodeId: at.it.nodeId, actor, rowKey,
        mix, ev: null, verdict: verdictOf(mix.map((m) => m.label), mix.map((m) => m.freq)), reach: null, note: 'real cards (snow solve) · blocker tier',
      });
    }
  }
  return out;
}

/**
 * Sets the Pat share of a draw mix to `pat` and rescales the draw actions to `1 − pat`, keeping their proportions (split
 * evenly when the mix had no draw weight). Null when `pat` is not a probability or the mix has no Pat action.
 */
export function withPatShare<M extends { key: string; freq: number }>(mix: readonly M[], pat: number | undefined): { mix: M[]; even: boolean } | null {
  if (pat == null || !Number.isFinite(pat) || pat < 0 || pat > 1) return null;
  const pi = mix.findIndex((m) => m.key === 'pat');
  if (pi < 0) return null;
  const rest = mix.reduce((a, m, i) => (i === pi ? a : a + m.freq), 0);
  const n = mix.length - 1;
  const even = !(rest > 1e-12);
  return {
    even: even && n > 0 && pat < 1,
    mix: mix.map((m, i) => (i === pi ? { ...m, freq: pat } : { ...m, freq: even ? (n > 0 ? (1 - pat) / n : 0) : (m.freq * (1 - pat)) / rest })),
  };
}

// ───────────── multiway ─────────────

/** Follows fold actions until `seat` is to act; null when a fold is missing or the line leaves the tree. */
function foldTo(adapter: TreeAdapter, nodeId: string, path: PathStep[], seat: number): { nodeId: string; node: NodeView; path: PathStep[] } | null {
  let id = nodeId;
  let p = path;
  for (let guard = 0; guard < 12; guard++) {
    const n = adapter.node(id);
    if (!n || !n.actor) return null;
    if (n.actor.seat === seat) return { nodeId: id, node: n, path: p };
    const fi = n.actions.findIndex((a) => a.family === 'fold');
    if (fi < 0) return null;
    const f = n.actions[fi];
    if (f.child.state !== 'node' || f.child.id == null) return null;
    p = [...p, { nodeId: id, actionIdx: fi, token: f.token }];
    id = f.child.id;
  }
  return null;
}

function seatMix(adapter: TreeAdapter, derive: DeriveApi, nodeId: string, path: PathStep[], seat: number): number[] | null {
  try {
    const reach = derive.reachAlong(path, seat).pre;
    return derive.mix(nodeId, reach);
  } catch {
    const n = adapter.node(nodeId);
    if (!n) return null;
    const pri = adapter.priors();
    const acc = new Array<number>(n.actions.length).fill(0);
    let tot = 0;
    n.strategy.forEach((row, r) => { const w = pri ? pri[r] ?? 0 : 1; if (n.rowStatus[r] !== 'on' || !(w > 0)) return; tot += w; row.forEach((v, a) => { acc[a] += w * v; }); });
    return tot > 0 ? acc.map((v) => v / tot) : acc;
  }
}

const DEFEND = [{ key: '3bet', label: '3-bet' }, { key: 'call', label: 'Call' }, { key: 'fold', label: 'Fold' }];

function mwRows(adapter: TreeAdapter, derive: DeriveApi, rowKey: string): ClassAcrossRow[] {
  const out: ClassAcrossRow[] = [];
  let order = 0;
  const positions = positionsFromTree(adapter);
  const rowIdx = (n: NodeView) => n.rows.findIndex((x) => x.key === rowKey);
  const ok = (n: NodeView, path: PathStep[]) => { const r = rowIdx(n); return r >= 0 && n.rowStatus[r] === 'on' && safeOff(derive, path) === 'on' ? r : -1; };
  const push = (row: Omit<ClassAcrossRow, 'order' | 'rowKey' | 'tokens' | 'street'> & { tokens?: string[] }) => {
    const tokens = row.tokens ?? tokensOfPath(adapter, row.path);
    out.push({ ...row, tokens, order: order++, rowKey, street: 'pre' });
  };

  // RFI per position
  for (const p of positions) {
    if (!p.nodeId) continue;
    const node = adapter.node(p.nodeId);
    if (!node) continue;
    const r = ok(node, p.path);
    if (r < 0) continue;
    const strat = node.strategy[r] ?? [];
    const mix = node.actions.map((a, i) => ({ key: a.key, label: a.label, freq: strat[i] ?? 0 }));
    push({ key: `rfi-${p.pos}`, spot: `${p.pos} first in (RFI)`, spotType: 'RFI', path: p.path, nodeId: p.nodeId, actor: p.pos, mix, ev: null,
      verdict: verdictOf(mix.map((m) => m.label), mix.map((m) => m.freq)), reach: rowReach(adapter, derive, p.path, p.seat, 'pre', rowKey).v });
  }

  // vs open: opener O (any size, reach-weighted by O's size mix) → folds → hero H
  for (const o of positions) {
    if (!o.nodeId) continue;
    const oNode = adapter.node(o.nodeId);
    if (!oNode) continue;
    const oMix = seatMix(adapter, derive, o.nodeId, o.path, o.seat) ?? [];
    const opens = oNode.actions.map((a, i) => ({ a, i, w: oMix[i] ?? 0 })).filter(({ a }) => a.family === 'aggressive' || a.family === 'allin');
    const heroes = adapter.seats.filter((s) => positions.findIndex((x) => x.seat === s.idx) > positions.findIndex((x) => x.seat === o.seat));
    for (const h of heroes) {
      const acc = { threeBet: 0, call: 0, fold: 0 };
      let wt = 0;
      let best: { w: number; nodeId: string; path: PathStep[]; r: number } | null = null;
      for (const { a, i, w } of opens) {
        if (!(w > 0) || a.child.state !== 'node' || a.child.id == null) continue;
        const start = [...o.path, { nodeId: o.nodeId, actionIdx: i, token: a.token }];
        const at = foldTo(adapter, a.child.id, start, h.idx);
        if (!at) continue;
        const r = ok(at.node, at.path);
        if (r < 0) continue;
        const d = defendOf(at.node.actions, at.node.strategy[r] ?? []);
        acc.threeBet += w * d.threeBet; acc.call += w * d.call; acc.fold += w * d.fold;
        wt += w;
        if (!best || w > best.w) best = { w, nodeId: at.nodeId, path: at.path, r };
      }
      if (!best || wt <= 0) continue;
      const mix = [acc.threeBet / wt, acc.call / wt, acc.fold / wt].map((freq, j) => ({ ...DEFEND[j], freq }));
      push({ key: `vsopen-${o.pos}-${h.label}`, spot: `${h.label} vs ${o.pos} open`, spotType: 'vs open', path: best.path, nodeId: best.nodeId, actor: h.label, mix, ev: null,
        verdict: `Defend: ${defendVerdict(mix[0].freq, mix[1].freq, mix[2].freq)} · ${verdictOf(mix.map((m) => m.label), mix.map((m) => m.freq))}`, reach: rowReach(adapter, derive, best.path, h.idx, 'pre', rowKey).v,
        note: opens.length > 1 ? 'weighted over the opener’s sizes' : undefined });
    }
  }

  // vs 3-bet per opener: O opens (size s) → folds → T 3-bets (size t) → folds → O
  for (const o of positions) {
    if (!o.nodeId) continue;
    const oNode = adapter.node(o.nodeId);
    if (!oNode) continue;
    const r0 = ok(oNode, o.path);
    if (r0 < 0) continue;
    const ownOpen = oNode.strategy[r0] ?? [];
    const acc = { threeBet: 0, call: 0, fold: 0 };
    let wt = 0;
    let best: { w: number; nodeId: string; path: PathStep[]; r: number } | null = null;
    oNode.actions.forEach((a, i) => {
      if (!(a.family === 'aggressive' || a.family === 'allin') || a.child.state !== 'node' || a.child.id == null) return;
      const wOpen = ownOpen[i] ?? 0;
      if (!(wOpen > 0)) return;
      const afterOpen = [...o.path, { nodeId: o.nodeId as string, actionIdx: i, token: a.token }];
      for (const t of adapter.seats) {
        if (t.idx === o.seat) continue;
        const at = foldTo(adapter, a.child.id as string, afterOpen, t.idx);
        if (!at) continue;
        const tMix = seatMix(adapter, derive, at.nodeId, at.path, t.idx) ?? [];
        at.node.actions.forEach((b, j) => {
          if (!(b.family === 'aggressive' || b.family === 'allin') || b.child.state !== 'node' || b.child.id == null) return;
          const wT = tMix[j] ?? 0;
          if (!(wT > 0)) return;
          const back = foldTo(adapter, b.child.id, [...at.path, { nodeId: at.nodeId, actionIdx: j, token: b.token }], o.seat);
          if (!back) return;
          const r = ok(back.node, back.path);
          if (r < 0) return;
          const w = wOpen * wT;
          const d = defendOf(back.node.actions, back.node.strategy[r] ?? []);
          acc.threeBet += w * d.threeBet; acc.call += w * d.call; acc.fold += w * d.fold;
          wt += w;
          if (!best || w > best.w) best = { w, nodeId: back.nodeId, path: back.path, r };
        });
      }
    });
    const b = best as { w: number; nodeId: string; path: PathStep[]; r: number } | null;
    if (!b || wt <= 0) continue;
    const mix = [acc.threeBet / wt, acc.call / wt, acc.fold / wt].map((freq, j) => ({ key: DEFEND[j].key === '3bet' ? '4bet' : DEFEND[j].key, label: j === 0 ? '4-bet' : DEFEND[j].label, freq }));
    push({ key: `vs3bet-${o.pos}`, spot: `${o.pos} vs 3-bet`, spotType: 'vs 3-bet', path: b.path, nodeId: b.nodeId, actor: o.pos, mix, ev: null,
      verdict: verdictOf(mix.map((m) => m.label), mix.map((m) => m.freq)), reach: rowReach(adapter, derive, b.path, o.seat, 'pre', rowKey).v,
      note: 'weighted over sizes and 3-bettors' });
  }
  return out;
}

export const streetRank = (s: Street): number => STREET_ORDER[s];
