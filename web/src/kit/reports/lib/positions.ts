// Positions report (§2.7 `positions`): open / fold / size mix per position from the SHIPPED TREE (never from
// open_sizing.json), the opener × responder matrix from the flat `vs_open` tables and the vs-3-bet table (BB as
// 3-bettor only: the flat tables hold `*_v_BB` keys only). Pure module. Owner: WP7.
import type { ActionView, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { weightedMix } from './actions.ts';

export interface PositionSize { key: string; label: string; sizeBb: number | null; allin: boolean; freq: number }
export interface PositionRow {
  key: string;
  seat: number;
  pos: string;
  /** First-in decision node of the position on the all-fold line; null when the line never reaches it. */
  nodeId: string | null;
  path: PathStep[];
  open: number | null;
  /** Limp (SB complete) share at the first-in node; 0 when the node offers no limp, null when unreached. */
  limp: number | null;
  fold: number | null;
  /** Aggressive actions (raise sizes and all-in), largest first. */
  sizes: PositionSize[];
  dominant: string | null;
  potBb: number | null;
  /** The node's actions (display order) and the prior-weighted mix over them. */
  actions: ActionView[];
  mix: number[];
  /** Why there is no first-in decision (BB: folds to the big blind end the hand). */
  status: 'node' | 'walk' | 'pruned' | 'closed' | 'unreached';
  reason?: string;
}

/**
 * Walks the all-fold line from the root and, at each position's first node, takes the prior-weighted mix over its
 * fold / raise / all-in children (reach of an unopened seat = its prior; fallback and impossible rows are excluded).
 * deuce 6-max cash 100 CO: raise 2 7.1%, raise 3 14.1%, fold 78.7% (§0.3).
 */
export function positionsFromTree(adapter: TreeAdapter): PositionRow[] {
  const priors = adapter.priors();
  const bySeat = new Map<number, PositionRow>();
  const path: PathStep[] = [];
  let cur: string | null = adapter.rootId;
  let stop: { status: PositionRow['status']; reason: string } | null = null;
  const guard = new Set<string>();
  while (cur != null && !guard.has(cur)) {
    guard.add(cur);
    const node = adapter.node(cur);
    if (!node || !node.actor) break;
    const seat = node.actor.seat;
    if (bySeat.has(seat)) break;
    const mix = weightedMix(node, priors);
    const foldIdx = node.actions.findIndex((a) => a.family === 'fold');
    const aggr = node.actions
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.family === 'aggressive' || a.family === 'allin');
    const sizes: PositionSize[] = aggr.map(({ a, i }) => ({ key: a.key, label: sizeLabel(a), sizeBb: a.sizeBb, allin: a.family === 'allin', freq: mix[i] ?? 0 }));
    const open = sizes.reduce((s, x) => s + x.freq, 0);
    const limp = node.actions.reduce((s, a, i) => s + (a.key === 'limp' ? mix[i] ?? 0 : 0), 0);
    const dom = sizes.length ? sizes.reduce((b, x) => (x.freq > b.freq + 1e-12 ? x : b), sizes[0]) : null;
    bySeat.set(seat, {
      key: `seat${seat}`, seat, pos: node.actor.label || adapter.seats[seat]?.label || `Seat ${seat + 1}`, nodeId: cur, path: path.slice(),
      open, limp, fold: foldIdx >= 0 ? mix[foldIdx] ?? 0 : 0, sizes, dominant: dom && dom.freq > 0 ? dom.label : null, potBb: node.potBb, actions: node.actions, mix, status: 'node',
    });
    if (foldIdx < 0) { stop = { status: 'unreached', reason: 'No fold available on the all-fold line' }; break; }
    const fold = node.actions[foldIdx];
    const st = fold.child.state;
    if (st === 'node' && fold.child.id != null) {
      path.push({ nodeId: cur, actionIdx: foldIdx, token: fold.token });
      cur = fold.child.id;
      continue;
    }
    stop = st === 'terminal'
      ? { status: 'walk', reason: 'Everyone folds: the big blind wins the blinds (no first-in decision)' }
      : st === 'pruned'
        ? { status: 'pruned', reason: 'Line continues — not exported: public reach below 0.03% (exporter THR_PRE)' }
        : st === 'closed'
          ? { status: 'closed', reason: 'Preflop closes here' }
          : { status: 'unreached', reason: 'The all-fold line ends here' };
    break;
  }
  const rows: PositionRow[] = [];
  adapter.seats.forEach((s) => {
    const r = bySeat.get(s.idx);
    rows.push(r ?? {
      key: `seat${s.idx}`, seat: s.idx, pos: s.label, nodeId: null, path: [], open: null, limp: null, fold: null, sizes: [], dominant: null, potBb: null, actions: [], mix: [],
      status: stop?.status ?? 'unreached', reason: stop?.reason ?? 'Not reached on the all-fold line',
    });
  });
  return rows;
}

/** "Raise 2bb" / "Raise 3bb" / "All-in". */
export function sizeLabel(a: ActionView): string {
  if (a.family === 'allin') return 'All-in';
  if (a.sizeBb != null && Number.isFinite(a.sizeBb)) return `Raise ${String(Number(a.sizeBb.toFixed(2)))}bb`;
  return a.label;
}

/** Union of raise-size columns over the position rows, largest first, all-in first. */
export function sizeColumns(rows: readonly PositionRow[]): { key: string; label: string }[] {
  const m = new Map<string, { key: string; label: string; ord: number }>();
  for (const r of rows) for (const s of r.sizes) {
    const ord = s.allin ? -1 : -(s.sizeBb ?? 0);
    const cur = m.get(s.key);
    if (!cur) m.set(s.key, { key: s.key, label: s.label, ord });
  }
  return [...m.values()].sort((a, b) => a.ord - b.ord).map(({ key, label }) => ({ key, label }));
}

// ───────────── flat tables (vs_open, vs_3bet) ─────────────

export interface FlatTableLike { key: string; opener: string | null; hero: string; actions: ActionView[]; rows: { key: string }[]; strategy: number[][] }

/** Prior-weighted mix of a flat table (`weights` aligned with the table rows; all rows count). */
export function flatMix(t: FlatTableLike, weights: (rowKey: string) => number): number[] {
  const n = t.actions.length;
  const acc = new Array<number>(n).fill(0);
  let tot = 0;
  t.rows.forEach((row, r) => {
    const w = weights(row.key);
    if (!(w > 0)) return;
    tot += w;
    for (let a = 0; a < n; a++) acc[a] += w * (t.strategy[r]?.[a] ?? 0);
  });
  return tot > 0 ? acc.map((v) => v / tot) : acc;
}

export interface DefendCell { threeBet: number; call: number; fold: number; verdict: 'call' | '3-bet' | 'fold' }

/** Collapses a vs-open / vs-3-bet mix into 3-bet (any raise) / call / fold. */
export function defendOf(actions: readonly ActionView[], mix: readonly number[]): DefendCell {
  let threeBet = 0;
  let call = 0;
  let fold = 0;
  actions.forEach((a, i) => {
    const v = mix[i] ?? 0;
    if (a.family === 'fold') fold += v;
    else if (a.family === 'passive') call += v;
    else if (a.family === 'aggressive' || a.family === 'allin') threeBet += v;
  });
  return { threeBet, call, fold, verdict: defendVerdict(threeBet, call, fold) };
}

/** Defend verdict: the largest of 3-bet / call / fold (ties: fold, then call). */
export function defendVerdict(threeBet: number, call: number, fold: number): DefendCell['verdict'] {
  return fold >= call && fold >= threeBet ? 'fold' : call >= threeBet ? 'call' : '3-bet';
}

/** `CO_v_BTN` → ['CO', 'BTN'] (also when the key carries a prefix such as `vs_open:`). */
export function vsKey(key: string): [string, string] | null {
  const m = /([A-Z][A-Z0-9]*)_v_([A-Z][A-Z0-9]*)$/.exec(key);
  return m ? [m[1], m[2]] : null;
}

export interface DefendMatrix { openers: string[]; heroes: string[]; cells: Record<string, DefendCell | undefined> }

/** Opener × responder matrix (rows and columns in `positions` order). Cell key `${opener}_v_${hero}`. */
export function vsOpenMatrix(tables: readonly FlatTableLike[], positions: readonly string[], prior: (rowKey: string) => number): DefendMatrix {
  const cells: Record<string, DefendCell | undefined> = {};
  const openers = new Set<string>();
  const heroes = new Set<string>();
  for (const t of tables) {
    const kp = vsKey(t.key);
    const opener = kp?.[0] ?? t.opener;
    const hero = kp?.[1] ?? t.hero;
    if (!opener) continue;
    openers.add(opener);
    heroes.add(hero);
    cells[`${opener}_v_${hero}`] = defendOf(t.actions, flatMix(t, prior));
  }
  const ord = (xs: Set<string>) => positions.filter((p) => xs.has(p));
  return { openers: ord(openers), heroes: ord(heroes), cells };
}

/**
 * vs-3-bet rows (opener facing the BB's 3-bet): the opener's range is its prior times its RFI open rate (the raise and
 * all-in columns; a limp / complete is not an open), so the mix is reach-weighted, not prior-weighted.
 */
export function vs3betRows(tables: readonly FlatTableLike[], rfi: readonly FlatTableLike[], positions: readonly string[], prior: (rowKey: string) => number): { opener: string; threeBettor: string; cell: DefendCell; reach: number }[] {
  const out: { opener: string; threeBettor: string; cell: DefendCell; reach: number }[] = [];
  for (const t of tables) {
    // `vs_3bet` keys are `<opener>_v_<3-bettor>` (always `*_v_BB` today); the key is authoritative.
    const kp = vsKey(t.key);
    const opener = kp?.[0] ?? t.opener ?? t.hero;
    const threeBettor = kp?.[1] ?? 'BB';
    const rfiT = rfi.find((r) => r.hero === opener);
    const openRate = (rowKey: string): number => {
      if (!rfiT) return 1;
      const r = rfiT.rows.findIndex((x) => x.key === rowKey);
      if (r < 0) return 0;
      return rfiT.actions.reduce((s, a, i) => s + (a.family === 'aggressive' || a.family === 'allin' ? rfiT.strategy[r]?.[i] ?? 0 : 0), 0);
    };
    let reach = 0;
    let pri = 0;
    t.rows.forEach((row) => { const p = prior(row.key); pri += p; reach += p * openRate(row.key); });
    const mix = flatMix(t, (k) => prior(k) * openRate(k));
    out.push({ opener, threeBettor, cell: defendOf(t.actions, mix), reach: pri > 0 ? reach / pri : 0 });
  }
  return out.sort((a, b) => positions.indexOf(a.opener) - positions.indexOf(b.opener));
}

/** `open_sizing.json` key for a multiway solution: "<fmt>_<N>max_<D>bb" (deuce research sweep only). */
export function openSizingKey(fmt: string, seats: number, depth: number): string { return `${fmt}_${seats}max_${depth}bb`; }
