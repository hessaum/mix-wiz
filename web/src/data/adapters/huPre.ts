// Heads-up preflop + draw synthetic tree over a RangeFile (SPEC §4.4.1) — also the base of the real-card `rc` adapter
// (§4.4.4). Pure module (relative `.ts` imports). Owner: WP0b.
// Node ids are the token path from the root ('root', 'r', 'r-c', 'r-c-d2', 'l-r', 'a' = BB vs open-jam, 'l-rb' = limper vs
// the big iso, 'r-rs' = opener vs the BB's small 3-bet, 'r-a' = opener vs the BB's jam); fold children are terminal nodes.
// Line tokens are not ids: two raise sizes at a node (two iso sizes; the 3-bet and the small 3-bet) carry sized tokens
// (`r9.3` / `r6.9`, like the full-hand tree), and an all-in action is `a`.
// Pots follow the full tree: pot = 0.5 + Σ hand totals (LP 0 / BB 1 at the root) (+ 1.5 dead ante in MTT).
// Sizes come from the file's `sizes` (data contract A) and fall back to the legacy `HU_PRE_SIZES`; the limp, open-jam and
// second iso branches exist only when the file has their tables (no depth rule).
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { ActionView, NodeNote, NodeView, RowInfo, Street, TreeAdapter } from '../../contracts/node.ts';
import type { Certificate } from '../../contracts/cert.ts';
import { HU_FOUR_BET_MULT, LEVEL_ALLIN, MTT_ANTE_BB, fmtBb, huLimpReraiseTo, huSizesOf, levelOf, orderActions, type HuSizes } from '../../domain/units.ts';
import { solutionKey } from '../../domain/games.ts';
import { certificatesFor } from '../certificates.ts';
import type { ClassInfo, ClassTable, HuRanges, RangeFile } from '../loaders.ts';
import type { PreflopSpot } from '../derive/previewSpots.ts';
import { capabilitiesFor, nodeMemo, pathTo, plainTokens, preRows, priorsFrom, resolveTokens, rowStatusOf, type CommittedSource } from './common.ts';

type Kind = 'open' | 'limp' | 'jam' | 'fold' | '3bet' | '4bet' | 'call' | 'check' | 'iso' | 'draw';
interface SynAction {
  kind: Kind; size: number | null; draw?: number; child: string | null /* null = closed */;
  /** RangeFile columns read for this action, first present wins (e.g. iso: `iso`, legacy `raise`). */
  cols?: string[];
  /** Read the SUM of the present `cols` (two BB options over the open that collapse into one all-in action). */
  sumCols?: boolean;
  /** Sized line token (two raise sizes at one node). */
  sizedToken?: boolean;
  /** Action key override (`iso_big`, `3bet_small`). */
  key?: string;
}
interface SynNode {
  id: string; street: Street; actor: 0 | 1; table: ClassTable | undefined; actions: SynAction[]; notes: NodeNote[];
  totals: [number, number];
}

export interface SyntheticHuSource {
  game: GameSlug; depthBb: number; fmt: 'cash' | 'mtt'; classes: ClassInfo[]; classWeights: Record<string, number> | null;
  ranges: HuRanges;
  draws: { oop: ClassTable; ip: ClassTable };
  /** Pre-draw sizes (the file's `sizes`, else the legacy `HU_PRE_SIZES`). */
  sizes: HuSizes;
  /** rc: rfi actions come from the keys that exist. */
  realCard: boolean;
}

const DRAW_KEYS = ['pat', 'draw1', 'draw2', 'draw3'] as const;
const nonEmpty = (t: ClassTable | undefined): t is ClassTable => !!t && Object.keys(t).length > 0;
const tableHas = (t: ClassTable | undefined, key: string) => !!t && Object.values(t).some((row) => key in row);
const tableMass = (t: ClassTable | undefined, key: string) => !!t && Object.values(t).some((row) => (row[key] ?? 0) > 0);

/**
 * Data-driven HU limp / jam options of a RangeFile or humc file: the limp is offered when the file has a BB-vs-limp table
 * or any limp mass at the root (legacy files below 50bb carry a zero `limp` column and no limp tables: no limp); the
 * open-jam when the rfi has a `jam` column or `sizes.open_jam`.
 */
export function huTreeOptions(ranges: HuRanges, sizes: HuSizes): { limp: boolean; limpTree: boolean; openJam: boolean } {
  const limpTree = nonEmpty(ranges.bb_vs_limp);
  return { limp: limpTree || tableMass(ranges.rfi, 'limp'), limpTree, openJam: tableHas(ranges.rfi, 'jam') || tableHas(ranges.rfi, 'allin') || sizes.openJam };
}

/** Builds the synthetic node graph (pure data; views are derived lazily). */
function buildGraph(src: SyntheticHuSource): Map<string, SynNode> {
  const g = new Map<string, SynNode>();
  const S = src.sizes;
  const r = src.ranges;
  const D = src.depthBb;
  const add = (n: SynNode) => { g.set(n.id, n); return n; };
  const id = (path: string[]) => (path.length ? path.join('-') : 'root');
  const opt = huTreeOptions(r, S);
  const cap = (x: number) => Math.min(x, D);

  // root: LP open / open-jam / limp / fold
  const openTo = cap(S.open);
  const jam = opt.openJam && openTo < D - 1e-9;
  const rootActs: SynAction[] = [{ kind: 'open', size: openTo, child: 'r' }];
  if (jam) rootActs.push({ kind: 'jam', size: D, child: nonEmpty(r.bb_vs_openjam) ? 'a' : null, cols: ['jam', 'allin'] });
  if (opt.limp) rootActs.push({ kind: 'limp', size: 1, child: opt.limpTree ? 'l' : null });
  rootActs.push({ kind: 'fold', size: null, child: 'f' });
  const rootKeep = (a: SynAction) => {
    if (!src.realCard) return true;
    if (a.kind === 'open') return tableHas(r.rfi, 'open');
    if (a.kind === 'fold') return tableHas(r.rfi, 'fold');
    return true;
  };
  add({ id: 'root', street: 'pre', actor: 0, table: r.rfi, actions: rootActs.filter(rootKeep), notes: [], totals: [0, 1] });

  // a: BB vs open-jam (call closes the betting: all-in, no further decision)
  if (jam && nonEmpty(r.bb_vs_openjam)) {
    add({ id: 'a', street: 'pre', actor: 1, table: r.bb_vs_openjam, notes: [], totals: [D, 1], actions: [
      { kind: 'call', size: D, child: null }, { kind: 'fold', size: null, child: 'a-f' },
    ] });
  }

  // r: BB vs open — the 3-bet (three_bet_to; child r-r), the small 3-bet (three_bet_small_to; child r-rs) and the jam
  // (child r-a) when the file has their bb_3bet columns, call, fold. Options that land on the same "to" (e.g. a 3-bet at
  // or above the stack beside the jam) collapse into one action that reads the sum of their columns.
  const bbOpts = huBbVsOpenOptions(r, S, D);
  for (const o of bbOpts) {
    if (o.child && o.table && nonEmpty(o.table)) {
      // opener vs this 3-bet (children closed): 4-bet (four_bet_to / four_bet_small_to; none facing an all-in), call, fold
      const fb = o.allin || o.fourBet == null ? null : cap(Math.max(o.fourBet, o.size));
      add({ id: o.child, street: 'pre', actor: 0, table: o.table, notes: [], totals: [openTo, o.size], actions: [
        ...(fb != null && o.size < D ? [{ kind: '4bet' as Kind, size: fb, child: null }] : []),
        { kind: 'call', size: o.size, child: null }, { kind: 'fold', size: null, child: `${o.child}-f` },
      ] });
    }
  }
  // two 3-bet sizes below the stack → sized tokens (an all-in option is `a`)
  const sized3 = bbOpts.filter((o) => !o.allin).length > 1;
  add({ id: 'r', street: 'pre', actor: 1, table: r.bb_3bet, notes: [], totals: [openTo, 1], actions: [
    ...bbOpts.map((o): SynAction => ({
      kind: o.jamOnly ? 'jam' : '3bet', size: o.size, cols: o.cols, sumCols: o.cols.length > 1, key: o.key,
      child: o.child && o.table && nonEmpty(o.table) ? o.child : null, sizedToken: sized3,
    })),
    { kind: 'call', size: openTo, child: 'r-c' }, { kind: 'fold', size: null, child: 'r-f' },
  ] });
  // r-c: BB draw (SRP only); any → LP draw (averaged over BB draws); any → closed
  const drawActs = (prefix: string[], closed: boolean): SynAction[] => DRAW_KEYS.map((_, k) => ({ kind: 'draw', size: k, draw: k, child: closed ? null : id([...prefix, k === 0 ? 'p' : `d${k}`]) }));
  add({ id: 'r-c', street: 'draw1', actor: 1, table: src.draws.oop, notes: ['srp-only'], totals: [openTo, openTo], actions: drawActs(['r', 'c'], false) });
  for (let k = 0; k < 4; k++) {
    const t = k === 0 ? 'p' : `d${k}`;
    add({ id: `r-c-${t}`, street: 'draw1', actor: 0, table: src.draws.ip, notes: ['srp-only', 'ip-averaged-over-oop-draw'], totals: [openTo, openTo], actions: drawActs(['r', 'c', t], true) });
  }
  if (opt.limpTree) {
    // l: BB vs limp — iso (iso_to[0]; child l-r), optional big iso (iso_to[1]; child l-rb), check (closed)
    const isoSizes = S.iso.map(cap).filter((x, i, a) => x > 1 + 1e-9 && a.indexOf(x) === i);
    const two = isoSizes.length > 1 && tableHas(r.bb_vs_limp, 'iso_big');
    const isos = two ? isoSizes.slice(0, 2) : isoSizes.slice(0, 1);
    const isoTables = [r.opener_vs_iso, r.opener_vs_iso_big];
    const isoIds = ['l-r', 'l-rb'];
    add({ id: 'l', street: 'pre', actor: 1, table: r.bb_vs_limp, notes: [], totals: [1, 1], actions: [
      ...isos.map((size, i): SynAction => ({ kind: 'iso', size, child: nonEmpty(isoTables[i]) ? isoIds[i] : null, cols: i === 0 ? ['iso', 'raise'] : ['iso_big'], sizedToken: two, ...(two && i === 1 ? { key: 'iso_big' } : {}) })),
      ...(tableHas(r.bb_vs_limp, 'check') ? [{ kind: 'check' as Kind, size: null, child: null }] : []),
    ] });
    isos.forEach((isoTo, i) => {
      const t = isoTables[i];
      if (!nonEmpty(t)) return;
      // the limper's re-raise: iso_3bet_to (small iso) / iso_big_3bet_to (big iso) when it is above this iso, else all-in
      const reTo = huLimpReraiseTo(S, i);
      const re = reTo > isoTo + 1e-9 ? cap(reTo) : D;
      add({ id: isoIds[i], street: 'pre', actor: 0, table: t, notes: [], totals: [1, isoTo], actions: [
        ...(isoTo < D ? [{ kind: '3bet' as Kind, size: re, child: null }] : []),
        { kind: 'call', size: isoTo, child: null }, { kind: 'fold', size: null, child: `${isoIds[i]}-f` },
      ] });
    });
  }
  return g;
}

/** One BB option over the open (§ engine contract: 3-bet / small 3-bet / jam). */
export interface HuBbOpenOption {
  /** Action key: `3bet`, `3bet_small`, or `allin` (the jam, or a 3-bet at or above the stack). */
  key: string;
  /** Hand total after the raise (capped at the stack). */
  size: number;
  allin: boolean;
  /** Only the jam column (no 3-bet of this size): kind `jam`. */
  jamOnly: boolean;
  /** bb_3bet columns read (summed when several options collapse into one). */
  cols: string[];
  /** Synthetic node id of the opener's reply, its table, and the opener's 4-bet "to" there (uncapped; null: none). */
  child: string | null; table: ClassTable | undefined; fourBet: number | null;
}

/**
 * The BB's raising options over the open of a HU RangeFile / humc file, largest first: the 3-bet (`three_bet_to`), the
 * small 3-bet (`three_bet_small_to`, when bb_3bet has a `3bet_small` column) and the jam (a `3bet_jam` column with
 * `sizes.three_bet_jam` or jam mass). Sizes are capped at the stack; options on the same "to" collapse into one (the jam keeps its reply table).
 * Legacy files: the 3-bet alone. Empty when the open is all-in.
 */
export function huBbVsOpenOptions(r: HuRanges, S: HuSizes, D: number): HuBbOpenOption[] {
  const openTo = Math.min(S.open, D);
  if (openTo >= D - 1e-9) return [];
  const cap = (x: number) => Math.min(x, D);
  const raw: HuBbOpenOption[] = [];
  const tb = cap(Math.max(S.threeBet, openTo));
  raw.push({ key: '3bet', size: tb, allin: tb >= D - 1e-9, jamOnly: false, cols: ['3bet'], child: 'r-r', table: r.opener_vs_3bet, fourBet: S.fourBet });
  if (tableHas(r.bb_3bet, '3bet_small')) {
    const small = S.threeBetSmall ?? Number((S.open * 2.5).toFixed(1));
    const ts = cap(Math.max(small, openTo));
    raw.push({ key: '3bet_small', size: ts, allin: ts >= D - 1e-9, jamOnly: false, cols: ['3bet_small'], child: 'r-rs', table: r.opener_vs_3bet_small, fourBet: S.fourBetSmall ?? Number((small * HU_FOUR_BET_MULT).toFixed(1)) });
  }
  // the jam: `sizes.three_bet_jam` (the engine sets it wherever the 3-bet is below the stack), or jam mass in the table
  if (tableHas(r.bb_3bet, '3bet_jam') && (S.threeBetJam || tableMass(r.bb_3bet, '3bet_jam'))) raw.push({ key: 'allin', size: D, allin: true, jamOnly: true, cols: ['3bet_jam'], child: 'r-a', table: r.opener_vs_3bet_jam, fourBet: null });
  const out: HuBbOpenOption[] = [];
  for (const o of raw) {
    const same = out.find((x) => Math.abs(x.size - o.size) < 1e-9);
    if (!same) { out.push({ ...o, key: o.allin ? 'allin' : o.key }); continue; }
    same.cols = [...same.cols, ...o.cols];
    same.jamOnly = false;
    // the reply node: the jam's table when the file has one, else the first non-empty
    if (o.jamOnly ? nonEmpty(o.table) : !nonEmpty(same.table) && nonEmpty(o.table)) { same.child = o.child; same.table = o.table; same.fourBet = o.fourBet; }
  }
  return out.sort((a, b) => b.size - a.size);
}

const TABLE_KEY: Record<Kind, string> = { open: 'open', limp: 'limp', jam: 'jam', fold: 'fold', '3bet': '3bet', '4bet': '4bet', call: 'call', check: 'check', iso: 'raise', draw: '' };

/** The synthetic HU adapter shared by `huPre` and `rc`. */
export function makeSyntheticHuAdapter(src: SyntheticHuSource, sol: SolutionId, certificates: Certificate[], extraNotes: NodeNote[] = []): TreeAdapter & CommittedSource {
  const graph = buildGraph(src);
  const rows: RowInfo[] = preRows(src.game, src.classes);
  const priors = priorsFrom(src.classes, src.classWeights);
  const ante = src.fmt === 'mtt' ? MTT_ANTE_BB : 0;
  const seatLabels = ['LP', 'BB'];
  const parents = new Map<string, { parentId: string; srcIdx: number }>();
  for (const n of graph.values()) n.actions.forEach((a, i) => { if (a.child) parents.set(a.child, { parentId: n.id, srcIdx: i }); });
  const potOf = (t: [number, number]) => 0.5 + t[0] + t[1] + ante;

  function actionView(n: SynNode, a: SynAction, srcIdx: number): ActionView {
    const allin = a.kind === 'jam' || (a.size != null && a.kind !== 'call' && a.kind !== 'limp' && a.size >= src.depthBb - 1e-9);
    let key: string; let token: string; let label: string; let short: string;
    switch (a.kind) {
      case 'draw': {
        const d = a.draw ?? 0;
        key = d === 0 ? 'pat' : `d${d}`; token = d === 0 ? 'p' : `d${d}`; label = d === 0 ? 'Pat' : `Draw ${d}`; short = d === 0 ? 'Pat' : `D${d}`;
        break;
      }
      case 'fold': key = 'fold'; token = 'f'; label = 'Fold'; short = 'F'; break;
      case 'check': key = 'check'; token = 'x'; label = 'Check'; short = 'X'; break;
      case 'limp': key = 'limp'; token = 'l'; label = 'Limp'; short = 'L'; break;
      case 'call': key = 'call'; token = 'c'; label = `Call ${fmtBb(a.size ?? 0)}`; short = 'C'; break;
      default: {
        // sized tokens use the full-hand tree's precision (3 dp) so both trees write the same line
        key = a.key ?? a.kind; token = a.sizedToken ? `r${fmtBb(a.size ?? 0, 3)}` : 'r';
        const word = a.kind === 'open' ? 'Open to' : a.kind === '3bet' ? '3-bet to' : a.kind === '4bet' ? '4-bet to' : 'Raise to';
        label = `${word} ${fmtBb(a.size ?? 0)}`;
        short = key === '3bet_small' ? '3Bs' : a.kind === '3bet' ? '3B' : a.kind === '4bet' ? '4B' : `R${fmtBb(a.size ?? 0, 1)}`;
      }
    }
    if (allin) { key = 'allin'; token = 'a'; label = `All-in ${fmtBb(src.depthBb)}`; short = 'AI'; }
    const kindForLevel = allin ? 'allin' : a.kind === 'draw' ? 'draw' : a.kind === 'iso' ? 'iso' : a.key === '3bet_small' ? '3bet_small' : a.kind;
    const level = allin ? LEVEL_ALLIN : levelOf({ kind: kindForLevel, sizeBb: a.kind === 'draw' ? a.draw ?? 0 : a.size, potPct: null }, { street: n.street }, 'hu');
    const family = allin ? 'allin' : a.kind === 'draw' ? 'draw' : a.kind === 'fold' ? 'fold' : a.kind === 'check' || a.kind === 'call' || a.kind === 'limp' ? 'passive' : 'aggressive';
    const child = a.child == null ? { state: 'closed' as const, id: null } : a.kind === 'fold' ? { state: 'terminal' as const, id: a.child } : { state: 'node' as const, id: a.child };
    return { key, token, label, short, family, level, sizeBb: a.kind === 'draw' ? null : a.size, potPct: null, srcIdx, child };
  }

  function build(id: string): NodeView | null {
    const n = graph.get(id);
    if (!n) {
      const p = parents.get(id);
      if (!p || !id.endsWith('f')) return null;
      const pn = graph.get(p.parentId) as SynNode;
      return { id, street: pn.street, kind: 'terminal', actor: null, potBb: potOf(pn.totals), toCallBb: null, rows: [], actions: [], strategy: [], ev: null, rowStatus: [], notes: [], terminal: { reason: 'fold' } };
    }
    const views = n.actions.map((a, i) => actionView(n, a, i));
    const display = orderActions(views);
    const colKeys = (a: SynAction) => (a.kind === 'draw' ? [DRAW_KEYS[a.draw ?? 0]] : a.cols ?? [TABLE_KEY[a.kind]]);
    const cell = (row: Record<string, number>, a: SynAction) => {
      if (a.sumCols) return colKeys(a).reduce((acc, k) => acc + (row[k] ?? 0), 0);
      for (const k of colKeys(a)) if (k in row) return row[k] ?? 0;
      return 0;
    };
    const strategy = src.classes.map((c) => {
      const row = n.table?.[c.slug];
      return display.map((v) => (row ? cell(row, n.actions[v.srcIdx]) : 0));
    });
    const call = n.actions.find((a) => a.kind === 'call');
    const toCall = n.street === 'pre' ? Math.max(0, (call?.size ?? n.totals[n.actor]) - n.totals[n.actor]) : 0;
    const notes: NodeNote[] = [...n.notes, ...extraNotes];
    const view: NodeView = {
      id, street: n.street, kind: n.street === 'pre' ? 'bet' : 'draw', actor: { seat: n.actor, label: seatLabels[n.actor] },
      potBb: Number(potOf(n.totals).toFixed(4)), toCallBb: Number(toCall.toFixed(4)), rows, actions: display, strategy, ev: null,
      rowStatus: rowStatusOf(strategy, priors, 'pre'), notes,
    };
    if (display.length === 1) view.forced = true;
    return view;
  }

  /** Hand totals per seat (fold terminals: the folding node's totals). */
  const committedOf = (id: string): number[] | null => {
    const n = graph.get(String(id)) ?? (() => { const p = parents.get(String(id)); return p ? graph.get(p.parentId) : undefined; })();
    return n ? [n.totals[0], n.totals[1]] : null;
  };

  const node = nodeMemo(build);
  const adapter: TreeAdapter & CommittedSource = {
    sol, key: solutionKey(sol), file: '', rootId: 'root', committedOf,
    seats: [0, 1].map((i) => ({ idx: i, label: seatLabels[i], stackBb: src.depthBb })),
    rowsFor: () => rows,
    priors: () => priors,
    node,
    children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.state === 'closed' || a.child.state === 'pruned' ? null : a.child.id })),
    parentOf: (id) => {
      const p = parents.get(String(id));
      if (!p) return null;
      const pn = node(p.parentId);
      const actionIdx = pn ? pn.actions.findIndex((a) => a.srcIdx === p.srcIdx) : -1;
      return actionIdx < 0 ? null : { parentId: p.parentId, actionIdx };
    },
    resolve: (tokens) => resolveTokens(adapter, tokens),
    tokensOf: (path) => plainTokens(adapter, path),
    certificates,
    capabilities: capabilitiesFor(sol, { priors: priors ? 'file' : 'none', postModel: false }),
  };
  return adapter;
}

/** RangeFile → synthetic tree (§4.4.1). */
export function makeHuPreAdapter(file: RangeFile, opts: { sol: SolutionId; fullExists: boolean }): TreeAdapter {
  const sol: SolutionId = { ...opts.sol, src: 'pre' };
  return makeSyntheticHuAdapter({
    game: sol.game, depthBb: file.depth_bb, fmt: sol.fmt, classes: file.classes, classWeights: file.class_weights ?? null,
    ranges: file.ranges, draws: file.draws, sizes: huSizesOf(file.sizes, file.open_to_bb), realCard: false,
  }, sol, certificatesFor(sol, file));
}

/**
 * Synthetic node of each RangeFile preflop spot (the table the node reads). A 3-bet at or above the stack beside no jam
 * keeps `r-r` (reached with `a`).
 */
export const HU_PRE_SPOT_NODE: Record<PreflopSpot, string> = {
  rfi: 'root', bb_3bet: 'r', opener_vs_3bet: 'r-r', opener_vs_3bet_small: 'r-rs', opener_vs_3bet_jam: 'r-a', bb_vs_limp: 'l',
  opener_vs_iso: 'l-r', opener_vs_iso_big: 'l-rb', bb_vs_openjam: 'a',
};

/** Line tokens of a preflop spot in a synthetic HU tree (`huPre` / `rc`), or null when the file's tree has no such node. */
export function huPreSpotLine(adapter: Pick<TreeAdapter, 'node' | 'parentOf' | 'rootId' | 'tokensOf'>, spot: PreflopSpot): string[] | null {
  const id = HU_PRE_SPOT_NODE[spot];
  if (!adapter.node(id)) return null;
  const path = pathTo(adapter, id);
  return path ? adapter.tokensOf(path) : null;
}

/**
 * Lines of the opener's spots facing the BB's raises over the open, from the sizes alone (Omnibox phrases over the caps
 * index): the same options, merge and token rule as the synthetic tree (two raise sizes → sized tokens, all-in → `a`).
 * `has.small` / `has.jam`: the file has the small 3-bet / the BB jam.
 */
export function huThreeBetSpotLines(S: HuSizes, D: number, has: { small: boolean; jam: boolean }): { spot: 'opener_vs_3bet' | 'opener_vs_3bet_small' | 'opener_vs_3bet_jam'; line: string[] }[] {
  const row: Record<string, number> = { fold: 0, call: 0, '3bet': 0, ...(has.small ? { '3bet_small': 0 } : {}), ...(has.jam ? { '3bet_jam': 0 } : {}) };
  const reply = { x: { fold: 1 } };
  const ranges: HuRanges = { rfi: {}, bb_3bet: { x: row }, opener_vs_3bet: reply, opener_vs_3bet_small: reply, opener_vs_3bet_jam: reply };
  const opts = huBbVsOpenOptions(ranges, { ...S, threeBetJam: has.jam }, D);
  const sized = opts.filter((o) => !o.allin).length > 1;
  const spotOf: Record<string, 'opener_vs_3bet' | 'opener_vs_3bet_small' | 'opener_vs_3bet_jam'> = { 'r-r': 'opener_vs_3bet', 'r-rs': 'opener_vs_3bet_small', 'r-a': 'opener_vs_3bet_jam' };
  return opts.filter((o) => o.child).map((o) => ({ spot: spotOf[o.child as string], line: ['r', o.allin ? 'a' : sized ? `r${fmtBb(o.size, 3)}` : 'r'] }));
}

/**
 * Lines of the opener's spots facing the BB's iso raise(s) over a limp, as the trees write them: one iso size → the unsized
 * `l-r`; two → the sized small iso (`opener_vs_iso`) and the big iso (`opener_vs_iso_big`), `l-a` when the big iso is at
 * the stack (≤ 25bb files). `big` false (no big-iso table) keeps only the small iso.
 */
export function huIsoSpotLines(S: HuSizes, D: number, big = true): { spot: 'opener_vs_iso' | 'opener_vs_iso_big'; line: string[] }[] {
  const sizes = S.iso.map((x) => Math.min(x, D)).filter((x, i, a) => x > 1 + 1e-9 && a.indexOf(x) === i);
  if (sizes.length < 2 || !big) return [{ spot: 'opener_vs_iso', line: ['l', 'r'] }];
  const tok = (x: number) => (x >= D - 1e-9 ? 'a' : `r${fmtBb(x, 3)}`);
  return [{ spot: 'opener_vs_iso', line: ['l', tok(sizes[0])] }, { spot: 'opener_vs_iso_big', line: ['l', tok(sizes[1])] }];
}

/** Message for a closed child of the synthetic tree (UI copy helper). */
export function huPreClosedReason(fullExists: boolean): string {
  return fullExists ? 'Post-draw betting is in the Full tree' : 'Not modeled in the preflop + draw solve';
}
