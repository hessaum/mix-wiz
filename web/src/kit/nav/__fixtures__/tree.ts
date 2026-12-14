// Hand-built fixture trees for the nav gallery and WP2 unit tests (not solver output): a deuce HU full-hand slice
// (pre-draw → BB draw → LP draw → post-draw), a multiway 6-max slice with pruned / closed / terminal children, and a
// tiny DeriveApi over them (reach = product of the actor's strategy along the path; mix = reach-weighted strategy).
// Pure: relative imports only. Owner: WP2.
import type { DeriveApi } from '../../../contracts/data.ts';
import type { SolutionId } from '../../../contracts/ids.ts';
import type { Certificate } from '../../../contracts/cert.ts';
import type {
  ActionFamily, ActionView, ChildState, NodeInfo, NodeView, PathStep, ResolveResult, RowInfo, SeatInfo, Street, TreeAdapter,
} from '../../../contracts/node.ts';

export interface ASpec { key: string; token: string; label: string; short: string; family: ActionFamily; level?: number; sizeBb?: number | null; to: string | null; state?: ChildState }
export interface NSpec {
  id: string; street: Street; kind: 'bet' | 'draw' | 'terminal'; seat: number | null; pot: number; toCall?: number;
  actions: ASpec[]; strat?: number[][]; notes?: NodeView['notes']; terminal?: NodeView['terminal']; betting?: NodeView['betting'];
}

export const DEUCE_PRE: RowInfo[] = ['pat7', 'pat8', 'pat9', 'pat10', 'draw1_7', 'draw1_8', 'draw1_9', 'draw1_10', 'draw2_strong', 'draw2_weak', 'draw3_plus']
  .map((k) => ({ key: k, label: k, short: k, space: 'pre' as const }));
export const DEUCE_POST: RowInfo[] = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'].map((k) => ({ key: k, label: k, short: k, space: 'post' as const }));

/** Deterministic per-row strategy that averages (uniform reach) to `target`. */
export function spread(target: number[], rows: number, seed = 1): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const w = target.map((t, a) => Math.max(0, t * (1 + 0.6 * Math.sin((r + 1) * (a + 1) * 1.7 + seed))));
    const s = w.reduce((x, y) => x + y, 0) || 1;
    out.push(w.map((x) => x / s));
  }
  // rescale columns so the uniform mean equals target exactly
  for (let a = 0; a < target.length; a++) {
    const mean = out.reduce((t, row) => t + row[a], 0) / rows;
    if (mean > 0) for (const row of out) row[a] *= target[a] / mean;
  }
  for (const row of out) { const s = row.reduce((x, y) => x + y, 0) || 1; for (let a = 0; a < row.length; a++) row[a] /= s; }
  return out;
}

export function makeAdapter(sol: SolutionId, seats: SeatInfo[], specs: NSpec[], certs: Certificate[], opts?: { file?: string; rows?: (n: NSpec) => RowInfo[] }): TreeAdapter {
  const byId = new Map(specs.map((n) => [n.id, n]));
  const parent = new Map<string, { parentId: string; actionIdx: number }>();
  for (const n of specs) n.actions.forEach((a, i) => { if (a.to) parent.set(a.to, { parentId: n.id, actionIdx: i }); });
  const cache = new Map<string, NodeView>();
  const rowsOf = opts?.rows ?? ((n: NSpec) => (n.street === 'pre' || n.street === 'draw1' ? DEUCE_PRE : DEUCE_POST));
  const node = (id: string): NodeView | null => {
    const hit = cache.get(id);
    if (hit) return hit;
    const n = byId.get(id);
    if (!n) return null;
    const rows = n.kind === 'terminal' ? [] : rowsOf(n);
    const actions: ActionView[] = n.actions.map((a, i) => ({
      key: a.key, token: a.token, label: a.label, short: a.short, family: a.family, level: a.level ?? 0, sizeBb: a.sizeBb ?? null,
      potPct: null, srcIdx: i, child: { state: a.state ?? (a.to ? (byId.get(a.to)?.kind === 'terminal' ? 'terminal' : 'node') : 'pruned'), id: a.to },
    }));
    const strat = n.strat ?? rows.map(() => actions.map(() => 1 / Math.max(1, actions.length)));
    const v: NodeView = {
      id, street: n.street, kind: n.kind, actor: n.seat == null ? null : { seat: n.seat, label: seats[n.seat].label },
      potBb: n.pot, toCallBb: n.toCall ?? 0, rows, actions, strategy: strat,
      ev: n.kind === 'terminal' ? null : strat.map((row, r) => row.map((_, a) => Math.round((0.4 - r * 0.07 - a * 0.05) * 100) / 100)),
      rowStatus: rows.map(() => 'on'), notes: n.notes ?? [], terminal: n.terminal, betting: n.betting,
    };
    cache.set(id, v);
    return v;
  };
  const rootId = specs[0].id;
  const resolve = (tokens: string[]): ResolveResult => {
    const path: PathStep[] = [];
    let cur = rootId;
    let consumed = 0;
    for (const t of tokens) {
      const n = node(cur);
      const i = n ? n.actions.findIndex((a) => a.token === t) : -1;
      const a = n && i >= 0 ? n.actions[i] : null;
      if (!n || !a || !a.child.id || !node(a.child.id)) return { path, nodeId: cur, consumed, status: 'partial' };
      path.push({ nodeId: cur, actionIdx: i, token: t });
      cur = a.child.id;
      consumed++;
    }
    return { path, nodeId: cur, consumed, status: 'ok' };
  };
  return {
    sol, key: `${sol.family}:${sol.game}:${sol.fmt}:${sol.depth}${sol.src ? `:${sol.src}` : sol.seats ? `:${sol.seats}` : ''}`,
    file: opts?.file ?? 'fixture.json', rootId, seats,
    rowsFor: (space) => (space === 'pre' ? DEUCE_PRE : DEUCE_POST),
    priors: () => DEUCE_PRE.map(() => 1 / DEUCE_PRE.length),
    node,
    children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.id })),
    parentOf: (id) => parent.get(id) ?? null,
    resolve,
    tokensOf: (path) => path.map((p) => p.token),
    certificates: certs,
    capabilities: {
      ev: sol.family === 'hu' && sol.src === 'full', priors: 'file', postModel: true, equity: 'both',
      views: sol.family === 'hu' && sol.src === 'full' ? ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'all', 'eq', 'eqr', 'imp', 'rng', 'diff'] : ['s', 'rng', 'diff'],
      tabs: ['strategy', 'ranges', 'breakdown', 'reports'], reports: ['depth', 'pots'], grading: 'ev', oppDrawSelector: sol.family === 'hu' ? 'full' : 'none',
    },
  };
}

export function makeDerive(adapter: TreeAdapter): DeriveApi {
  const reachAlong = (path: PathStep[], seat: number) => {
    let pre = new Float64Array(DEUCE_PRE.length).fill(1 / DEUCE_PRE.length);
    let post: Float64Array | null = null;
    for (const st of path) {
      const n = adapter.node(st.nodeId);
      if (!n?.actor || n.actor.seat !== seat) continue;
      const rows = n.rows.length;
      if (n.rows[0]?.space === 'post') {
        post ??= new Float64Array(rows).fill(0.1);
        for (let r = 0; r < rows; r++) post[r] *= n.strategy[r]?.[st.actionIdx] ?? 0;
      } else {
        const next = new Float64Array(pre);
        for (let r = 0; r < rows; r++) next[r] *= n.strategy[r]?.[st.actionIdx] ?? 0;
        pre = next;
      }
    }
    if (!post && path.some((st) => adapter.node(st.nodeId)?.street !== 'pre' && adapter.node(st.nodeId)?.kind !== 'draw')) post = new Float64Array(DEUCE_POST.length).fill(0.05);
    return { pre, post: post ?? new Float64Array(DEUCE_POST.length).fill(0.1), model: true };
  };
  const mix = (nodeId: string, reach: Float64Array | null) => {
    const n = adapter.node(nodeId);
    if (!n) return [];
    const out = n.actions.map(() => 0);
    let tot = 0;
    n.strategy.forEach((row, r) => { const w = reach ? (reach[r] ?? 0) : 1; tot += w; row.forEach((p, a) => { out[a] += w * p; }); });
    return tot > 0 ? out.map((x) => x / tot) : out;
  };
  const offPath = (path: PathStep[]) => {
    const last = path.length ? adapter.node(path[path.length - 1].nodeId)?.actions[path[path.length - 1].actionIdx]?.child.id : adapter.rootId;
    const n = last ? adapter.node(last) : null;
    if (!n?.actor) return 'on' as const;
    const r = reachAlong(path, n.actor.seat);
    const own = n.rows[0]?.space === 'post' ? r.post : r.pre;
    if (own && own.every((x) => x < 0.0005)) return 'A' as const;
    for (const st of path) {
      const pn = adapter.node(st.nodeId);
      if (!pn?.actor || pn.actor.seat === n.actor.seat) continue;
      const m = mix(pn.id, reachAlong(path.slice(0, path.indexOf(st)), pn.actor.seat).pre);
      if ((m[st.actionIdx] ?? 1) < 0.0005) return 'B' as const;
    }
    return 'on' as const;
  };
  const info = (path: PathStep[]): NodeInfo => {
    const last = path.length ? adapter.node(path[path.length - 1].nodeId)?.actions[path[path.length - 1].actionIdx]?.child.id ?? adapter.rootId : adapter.rootId;
    const node = adapter.node(last)!;
    const draws = adapter.seats.map((s) => ({ seat: s.idx, label: s.label, draws: [] as number[] }));
    for (const st of path) {
      const n = adapter.node(st.nodeId);
      const a = n?.actions[st.actionIdx];
      if (n?.kind === 'draw' && n.actor && a) draws[n.actor.seat].draws.push(Math.round(a.level));
    }
    const toCall = node.toCallBb ?? 0;
    return {
      node, offPath: offPath(path), actorLabel: node.actor?.label ?? '—', position: node.actor ? (node.actor.seat === 0 ? 'IP' : 'OOP') : null,
      potBb: node.potBb, toCallBb: toCall, potOdds: toCall > 0 && node.potBb ? toCall / (node.potBb + toCall) : null,
      effStackBb: adapter.sol.depth - 2.5, drawHistory: draws.filter((d) => d.draws.length),
      reachBySeat: adapter.seats.map((s) => {
        const r = reachAlong(path, s.idx).pre;
        const tot = r.reduce((x, y) => x + y, 0);
        return { seat: s.idx, label: s.label, reach: tot, model: false };
      }),
      anteNote: adapter.sol.fmt === 'mtt',
    };
  };
  return {
    reachAlong, offPath, mix,
    actionEv: (nodeId) => adapter.node(nodeId)?.actions.map((_, a) => 0.3 - a * 0.1) ?? [],
    nodeEv: () => 0.12,
    oppDrawProbs: (path) => {
      const out: ReturnType<DeriveApi['oppDrawProbs']> = [];
      const di = path.findIndex((st) => adapter.node(st.nodeId)?.kind === 'draw');
      if (di < 0) return out;
      const dn = adapter.node(path[di].nodeId)!;
      const probs = mix(dn.id, reachAlong(path.slice(0, di), dn.actor!.seat).pre);
      const k = Math.round(dn.actions[path[di].actionIdx].level) as 0 | 1 | 2 | 3;
      out.push({ seat: dn.actor!.seat, probs, current: k, partial: false });
      return out;
    },
    matchup: (oopId) => {
      const dn = adapter.node(oopId);
      if (!dn) return [];
      const cells: ReturnType<DeriveApi['matchup']> = [];
      dn.actions.forEach((a, k) => {
        const ip = a.child.id ? adapter.node(a.child.id) : null;
        ip?.actions.forEach((b, m) => cells.push({ k, m, p: 0.0625, nodeId: b.child.id, offPath: 'on', oopEv: 0.1 * (k - m), oopBet: 0.3 + 0.05 * m }));
      });
      return cells;
    },
    info,
  };
}

// ───────────── deuce HU full (S2 slice) ─────────────

const OPEN: ASpec = { key: 'open', token: 'r', label: 'Open 2.5', short: 'R2.5', family: 'aggressive', level: 1, sizeBb: 2.5, to: 'n1' };
function draws(prefix: string, to: (k: number) => string | null): ASpec[] {
  return [0, 1, 2, 3].map((k) => ({ key: k ? `d${k}` : 'pat', token: k ? `d${k}` : 'p', label: k ? `Draw ${k}` : 'Pat', short: k ? `D${k}` : 'Pat', family: 'draw' as const, level: k, to: to(k) ?? `${prefix}${k}` }));
}

export const HU_SOL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };
export const HU_CERTS: Certificate[] = [
  { id: 'expl', label: 'Exploitability (displayed strategy)', value: '0.39 mbb', tone: 'good', tooltip: 'Best-response gain against the displayed strategy, in milli-big-blinds per hand, within the class abstraction.', scope: 'solution' },
  { id: 'iters', label: 'CFR+ iterations', value: '200,000', tone: 'neutral', tooltip: 'Iterations of CFR+ run for this solve.', scope: 'solution' },
  { id: 'openerEv', label: 'Opener EV', value: '+0.358 bb', tone: 'neutral', tooltip: 'Expected value of the late-position seat from hand start.', scope: 'solution' },
  { id: 'post', label: 'Post-draw', value: 'modeled', tone: 'neutral', tooltip: 'Post-draw betting is part of this tree.', scope: 'solution' },
];

export function huFixture(): TreeAdapter {
  const seats: SeatInfo[] = [{ idx: 0, label: 'LP', stackBb: 100 }, { idx: 1, label: 'BB', stackBb: 100 }];
  const P = DEUCE_PRE.length;
  const specs: NSpec[] = [
    { id: 'n0', street: 'pre', kind: 'bet', seat: 0, pot: 1.5, toCall: 0.5, actions: [
      OPEN,
      { key: 'limp', token: 'l', label: 'Limp', short: 'L', family: 'passive', to: 'n20' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'tf0' },
    ], strat: spread([0.457, 0.039, 0.503], P, 1) },
    { id: 'n1', street: 'pre', kind: 'bet', seat: 1, pot: 3.5, toCall: 1.5, actions: [
      { key: '3bet', token: 'r', label: '3-bet 8.5', short: 'R8.5', family: 'aggressive', level: 2, sizeBb: 8.5, to: 'n60' },
      { key: 'call', token: 'c', label: 'Call', short: 'C', family: 'passive', to: 'n2' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'tf1' },
    ], strat: spread([0.189, 0.811, 0.0001], P, 2) },
    { id: 'n2', street: 'draw1', kind: 'draw', seat: 1, pot: 5, actions: draws('n3', () => null), strat: spread([0.0001, 0.0001, 0.399, 0.601], P, 3) },
    ...[0, 1, 2, 3].map((k): NSpec => ({ id: `n3${k}`, street: 'draw1', kind: 'draw', seat: 0, pot: 5, actions: draws(`n4${k}`, () => `n4${k}`), strat: spread([0.251, 0.336, 0.412, 0.001], P, 4 + k) })),
    ...[0, 1, 2, 3].map((k): NSpec => ({ id: `n4${k}`, street: 'bet1', kind: 'bet', seat: 1, pot: 5, actions: [
      { key: 'bet:75', token: 'b75', label: 'Bet 3.75 (75% pot)', short: 'B75', family: 'aggressive', level: 3, sizeBb: 3.75, to: null, state: 'pruned' },
      { key: 'bet:50', token: 'b50', label: 'Bet 2.5 (50% pot)', short: 'B50', family: 'aggressive', level: 2, sizeBb: 2.5, to: `n5${k}` },
      { key: 'check', token: 'x', label: 'Check', short: 'X', family: 'passive', to: `n5${k}` },
    ], strat: spread([0.0, 0.31, 0.69], DEUCE_POST.length, 8 + k) })),
    ...[0, 1, 2, 3].map((k): NSpec => ({ id: `n5${k}`, street: 'bet1', kind: 'bet', seat: 0, pot: 5, actions: [
      { key: 'bet:100', token: 'b100', label: 'Bet 5 (100% pot)', short: 'B100', family: 'aggressive', level: 4, sizeBb: 5, to: 'ts' },
      { key: 'check', token: 'x', label: 'Check', short: 'X', family: 'passive', to: 'ts' },
    ], strat: spread([0.42, 0.58], DEUCE_POST.length, 12 + k) })),
    { id: 'n20', street: 'pre', kind: 'bet', seat: 1, pot: 2, actions: [
      { key: 'iso', token: 'r', label: 'Raise 4.5', short: 'R4.5', family: 'aggressive', level: 1, sizeBb: 4.5, to: 'n21' },
      { key: 'check', token: 'x', label: 'Check', short: 'X', family: 'passive', to: null, state: 'closed' },
    ], strat: spread([0.35, 0.65], P, 20) },
    { id: 'n21', street: 'pre', kind: 'bet', seat: 0, pot: 5.5, toCall: 3.5, actions: [
      { key: 'call', token: 'c', label: 'Call', short: 'C', family: 'passive', to: null, state: 'closed' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'tf0' },
    ], strat: spread([0.7, 0.3], P, 21) },
    { id: 'n60', street: 'pre', kind: 'bet', seat: 0, pot: 11, toCall: 6, actions: [
      { key: 'call', token: 'c', label: 'Call', short: 'C', family: 'passive', to: null, state: 'closed' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'tf0' },
    ], strat: spread([0.55, 0.45], P, 30) },
    { id: 'tf0', street: 'pre', kind: 'terminal', seat: null, pot: 1.5, actions: [], terminal: { reason: 'fold' } },
    { id: 'tf1', street: 'pre', kind: 'terminal', seat: null, pot: 3.5, actions: [], terminal: { reason: 'fold' } },
    { id: 'ts', street: 'bet1', kind: 'terminal', seat: null, pot: 10, actions: [], terminal: { reason: 'showdown' } },
  ];
  return makeAdapter(HU_SOL, seats, specs, HU_CERTS, { file: 'fullhand_deuce_cash_100bb.json' });
}

// ───────────── multiway 6-max (S7 slice) ─────────────

export const MW_SOL: SolutionId = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 };
const MW_EPS = [0.89, 1.33, 1.49, 1.37, 2.01, 1.44];
const POS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
export const MW_CERTS: Certificate[] = [
  { id: 'mw.eps', label: 'Real-game exploitability (best-response)', value: '~2.01 bb', qualifier: 'max over seats', tone: 'warn', tooltip: 'Largest per-seat best-response gain against the other seats.', scope: 'solution' },
  { id: 'mw.regret', label: 'Abstraction regret bound (not real-game ε)', value: '489 mbb', tone: 'neutral', tooltip: 'Average regret bound inside the abstraction.', scope: 'solution' },
  { id: 'mw.iters', label: 'MCCFR iterations', value: '20,000,000', tone: 'neutral', tooltip: 'Monte-Carlo CFR iterations.', scope: 'solution' },
  ...MW_EPS.map((e, i): Certificate => ({ id: `mc_br_by_seat.${i}`, label: `ε ${POS[i]}`, value: e.toFixed(2), tone: e > 1.9 ? 'warn' : 'neutral', tooltip: `Best-response gain of ${POS[i]} against the other seats, bb per hand.`, scope: 'seat' })),
];

export function mwFixture(fmt: 'cash' | 'mtt' = 'cash'): TreeAdapter {
  const seats: SeatInfo[] = POS.map((label, idx) => ({ idx, label, stackBb: 100 }));
  const ante = fmt === 'mtt' ? 1.5 : 0;
  const bet = (inv: number[], betTo: number, active: boolean[], toAct: number) => ({ invested: inv, betTo, active, toAct, anteBb: ante });
  const A6 = [true, true, true, true, true, true];
  const raise = (to: string | null, size: number, state?: ChildState): ASpec => ({ key: `raise:${size}`, token: `r${size}`, label: `Raise to ${size}bb`, short: `R${size}`, family: 'aggressive', level: 1, sizeBb: size, to, state });
  const fold = (to: string | null, state?: ChildState): ASpec => ({ key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to, state });
  const call = (to: string | null, state?: ChildState): ASpec => ({ key: 'call', token: 'c', label: 'Call', short: 'C', family: 'passive', to, state });
  const P = DEUCE_PRE.length;
  const blinds = [0, 0, 0, 0, 0.5, 1];
  const specs: NSpec[] = [
    { id: 'm0', street: 'pre', kind: 'bet', seat: 0, pot: 1.5 + ante, actions: [raise('m1', 3), fold('m10')], strat: spread([0.18, 0.82], P, 40), betting: bet(blinds, 1, A6, 0) },
    { id: 'm1', street: 'pre', kind: 'bet', seat: 1, pot: 4.5 + ante, toCall: 3, actions: [raise(null, 9, 'pruned'), call('m2'), fold('m11')], strat: spread([0.0002, 0.12, 0.88], P, 41), betting: bet([3, 0, 0, 0, 0.5, 1], 3, A6, 1) },
    { id: 'm2', street: 'pre', kind: 'bet', seat: 2, pot: 7.5 + ante, toCall: 3, actions: [raise(null, 12, 'pruned'), call(null, 'closed'), fold(null, 'terminal')], strat: spread([0.001, 0.2, 0.799], P, 42), betting: bet([3, 3, 0, 0, 0.5, 1], 3, A6, 2), notes: ['mw-pruned-children'] },
    { id: 'm10', street: 'pre', kind: 'bet', seat: 1, pot: 1.5 + ante, actions: [raise('m12', 3), fold('m13')], strat: spread([0.22, 0.78], P, 43), betting: bet(blinds, 1, [false, true, true, true, true, true], 1) },
    { id: 'm11', street: 'pre', kind: 'bet', seat: 2, pot: 4.5 + ante, toCall: 3, actions: [raise(null, 9, 'pruned'), call(null, 'closed'), fold(null, 'terminal')], strat: spread([0.0003, 0.15, 0.85], P, 44), betting: bet([3, 0, 0, 0, 0.5, 1], 3, [true, false, true, true, true, true], 2) },
    { id: 'm12', street: 'pre', kind: 'bet', seat: 2, pot: 4.5 + ante, toCall: 3, actions: [raise(null, 9, 'pruned'), call(null, 'closed'), fold(null, 'terminal')], strat: spread([0.05, 0.2, 0.75], P, 45), betting: bet([0, 3, 0, 0, 0.5, 1], 3, [false, true, true, true, true, true], 2) },
    { id: 'm13', street: 'pre', kind: 'bet', seat: 2, pot: 1.5 + ante, actions: [raise('m14', 3), fold('m15')], strat: spread([0.27, 0.73], P, 46), betting: bet(blinds, 1, [false, false, true, true, true, true], 2) },
    { id: 'm14', street: 'pre', kind: 'bet', seat: 3, pot: 4.5 + ante, toCall: 3, actions: [raise(null, 9, 'pruned'), call(null, 'closed'), fold(null, 'terminal')], strat: spread([0.06, 0.18, 0.76], P, 47), betting: bet([0, 0, 3, 0, 0.5, 1], 3, [false, false, true, true, true, true], 3) },
    { id: 'm15', street: 'pre', kind: 'bet', seat: 3, pot: 1.5 + ante, actions: [raise(null, 2.5, 'pruned'), fold(null, 'pruned')], strat: spread([0.4, 0.6], P, 48), betting: bet(blinds, 1, [false, false, false, true, true, true], 3) },
  ];
  return makeAdapter({ ...MW_SOL, fmt }, seats, specs, MW_CERTS, { file: `sixmax_deuce_${fmt}_100bb_6max.json`, rows: () => DEUCE_PRE });
}
