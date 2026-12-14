// Multiway preflop adapter over the sixmax tree (SPEC §4.4.3, D26) and the flat tables (`mwFlat`). Pure module (relative
// `.ts` imports). Owner: WP0b.
// - One BFS from `tree_root` simulates the deuce-sixmax betting state along the (unique) path to every node, records
//   parents, and the acting seat's own path reach (rows whose reach is 0 are `off`).
// - Missing children are classified with `mwMissingChildState`: terminal (hand over) / closed (all-in draw-equity leaf) /
//   pruned (line continues in the solver, not exported). An action flagged `pruned: true` by the exporter is pruned whatever
//   the inference says (authoritative: e.g. a blind-vs-blind closing call that goes on to the draw is never a pot-ending
//   leaf); in a file that carries flags an unflagged missing child is a hand end (terminal / closed), whatever the
//   inference says; files from before the flag rely on the inference alone.
// - Limps: kind `limp` (SB complete, contract C) and, in older files, an unraised `call` by a seat other than the BB render
//   as "Limp" (key `limp`, token `l`).
// - Blind-vs-blind post-draw (contract C, `limp.post_draw_bvb`): a closed BvB pot continues into draw-decision nodes
//   (pat / draw1..3, pre rows, street `draw1`) and post-draw betting nodes (`post: true`, rows = `post_classes`, street
//   `bet1`). Their missing children are `terminal` (fold / showdown) or `pruned`.
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { ActionView, NodeNote, NodeView, RowInfo, RowStatus, TreeAdapter } from '../../contracts/node.ts';
import { LEVEL_ALLIN, MTT_ANTE_BB, bbLabel, compressFoldRuns, fmtBb, levelOf, orderActions } from '../../domain/units.ts';
import { solutionKey } from '../../domain/games.ts';
import { certificatesFor } from '../certificates.ts';
import type { ClassTable, MwTreeAction, MwTreeNode, SixMaxFile } from '../loaders.ts';
import { capabilitiesFor, nodeMemo, permuteCols, postRowOrder, postRows, preRows, priorsFrom, resolveTokens } from './common.ts';
import { mwApply, mwInitialState, mwMissingChildState, mwPot, mwToCall, type MwBettingState } from './mwBetting.ts';

export interface MwFlatTable { key: string; opener: string | null; hero: string; actions: ActionView[]; rows: RowInfo[]; strategy: number[][] }
export interface MwFlatView { rfi: MwFlatTable[]; vsOpen: MwFlatTable[]; vs3bet: MwFlatTable[] }

/** Extra fields of the multiway adapter used by derive / tests. */
export interface MwTreeAdapter extends TreeAdapter {
  /** Betting state before the node's action. */
  stateOf(id: string): MwBettingState | null;
  /** Per-seat pre-space reach (priors × own strategy along the path) at a node, before its action. */
  reachOf(id: string): number[][] | null;
  /** Counts of missing-child states over the whole tree (78 / 134 / 319 for deuce 6-max cash 100). */
  missingCounts(): { terminal: number; closed: number; pruned: number };
  /**
   * The exporter's `pruned: true` flags: `flagged` actions (missing child), of which `overridden` the inference alone would
   * have called terminal / closed; `inferred`: pruned by inference without a flag; `flaggedPresent`: flagged actions whose
   * child is exported anyway (inconsistent file; the child is shown as a node); `unflaggedEnds`: in a flagged file, unflagged
   * missing children the inference alone would call pruned (made hand ends).
   */
  prunedFlags(): { flagged: number; overridden: number; inferred: number; flaggedPresent: number; unflaggedEnds: number };
  /** Nodes where the exported `bet_to` disagrees with the simulated state (should be empty). */
  betToMismatches(): string[];
  allIds(): string[];
}

const isCheck = (a: MwTreeAction, st: MwBettingState) => a.kind === 'call' && Math.min(st.betTo, st.eff) - st.invested[st.toAct] <= 1e-9;

const MW_DRAW_KINDS: Record<string, number> = { pat: 0, draw1: 1, draw2: 2, draw3: 3 };
/** A draw-decision node of a BvB post-draw subtree (every action is pat / draw1..3). */
export const isMwDrawNode = (n: MwTreeNode) => n.actions.length > 0 && n.actions.every((a) => a.kind in MW_DRAW_KINDS);
/** A post-draw betting node (rows = `post_classes`). */
export const isMwPostNode = (n: MwTreeNode) => n.post === true;
/**
 * A limp: kind `limp` (contract C), or (older files) a `call` at an unraised pot (bet still 1bb) by a seat that is not the
 * BB (the BB's 0-to-call action is a check).
 */
export function isMwLimp(a: MwTreeAction, st: MwBettingState, seats: number): boolean {
  if (a.kind === 'limp') return true;
  return a.kind === 'call' && st.betTo <= 1 + 1e-9 && st.toAct !== seats - 1 && Math.min(st.betTo, st.eff) - st.invested[st.toAct] > 1e-9;
}

export function makeMwAdapter(file: SixMaxFile, opts: { sol: SolutionId }): MwTreeAdapter {
  const game = file.game as GameSlug;
  const sol: SolutionId = { family: 'mw', game, fmt: opts.sol.fmt, depth: opts.sol.depth, seats: file.seats ?? opts.sol.seats ?? 6 };
  const seats = file.positions.length;
  const ante = sol.fmt === 'mtt' ? MTT_ANTE_BB : 0;
  const depth = file.depth_bb;
  const rows = preRows(game, file.classes);
  const priors = priorsFrom(file.classes, file.class_weights);
  const rootId = String(file.tree_root);
  const tree = file.tree;
  const firstSeat = tree[rootId]?.seat ?? 0;
  const postRowsList = postRows(game, file.post_classes ?? []);
  const postOrder = postRowOrder(file.post_classes ?? []);
  /** Pre-draw betting closed: the next node (if any) belongs to the post-draw subtree. */
  const bvbPost = !!(file.limp?.post_draw_bvb || file.post_draw);
  /** The file carries the exporter's `pruned: true` flags: every continuation is marked, so an unflagged missing child ends the hand. */
  const flagFile = Object.values(tree).some((nd) => nd.actions.some((a) => a.pruned === true));

  // ── BFS ──
  const states = new Map<string, MwBettingState>();
  const reach = new Map<string, number[][]>();
  const parent = new Map<string, { parentId: string; srcIdx: number }>();
  const order: string[] = [];
  const mismatches: string[] = [];
  const missing = { terminal: 0, closed: 0, pruned: 0 };
  const flags = { flagged: 0, overridden: 0, inferred: 0, flaggedPresent: 0, unflaggedEnds: 0 };
  const missingState = new Map<string, ActionView['child']>(); // `${id}:${srcIdx}` (id null)
  const init = mwInitialState(seats, depth, ante, firstSeat);
  states.set(rootId, init);
  const base = rows.map((_, c) => (priors ? priors[c] : 1));
  reach.set(rootId, Array.from({ length: seats }, () => base.slice()));
  const queue = [rootId];
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi];
    order.push(id);
    const n = tree[id];
    const st = states.get(id) as MwBettingState;
    if (!n) continue;
    if (st.toAct !== n.seat) st.toAct = n.seat; // the exported seat is authoritative
    const drawNode = isMwDrawNode(n);
    const postNode = isMwPostNode(n);
    // draw nodes export bet_to 0 (no bet on a draw); post-draw nodes carry the hand-total bet level
    if (!drawNode && Math.abs(n.bet_to - st.betTo) > 1e-6) mismatches.push(id);
    const r = reach.get(id) as number[][];
    n.actions.forEach((a, srcIdx) => {
      const cid = a.to != null ? String(a.to) : null;
      if (a.pruned === true && cid != null && tree[cid]) flags.flaggedPresent++;
      if (cid == null || !tree[cid]) {
        let ms: 'terminal' | 'closed' | 'pruned';
        /** The action closes the pre-draw betting with two or more seats in: the line goes on to the draw. */
        let toDraw = false;
        if (drawNode) ms = 'pruned';
        else if (postNode) {
          const after = mwApply(st, a.kind, a.size_bb);
          ms = after.numActive <= 1 || after.numToAct <= 0 ? 'terminal' : 'pruned';
        } else {
          ms = mwMissingChildState(st, a.kind, a.size_bb);
          const after = mwApply(st, a.kind, a.size_bb);
          toDraw = after.numActive > 1 && after.numToAct <= 0;
          // a closed blind-vs-blind pot continues into a post-draw subtree when the file models one: a missing child there
          // is a pruned line, not the all-in equity leaf (unless somebody is all-in)
          if (ms === 'closed' && bvbPost) {
            const inHand = after.folded.map((f, i) => (f ? -1 : i)).filter((i) => i >= 0);
            if (inHand.length === 2 && inHand.every((i) => i >= seats - 2) && !after.allin.some(Boolean)) ms = 'pruned';
          }
        }
        // the exporter's flag is authoritative: the line continues in the engine (never a hand end / equity leaf)
        if (a.pruned === true) {
          flags.flagged++;
          if (ms !== 'pruned') flags.overridden++;
          ms = 'pruned';
        } else if (ms === 'pruned' && flagFile) {
          // contract: in a flagged file an unflagged missing child is a hand end (fold / showdown, or the draw-equity leaf)
          flags.unflaggedEnds++;
          const after = drawNode ? null : mwApply(st, a.kind, a.size_bb);
          ms = !after || postNode || after.numActive <= 1 ? 'terminal' : 'closed';
        } else if (ms === 'pruned') flags.inferred++;
        missing[ms]++;
        missingState.set(`${id}:${srcIdx}`, {
          state: ms, id: null,
          ...(ms === 'pruned' && toDraw ? { continues: 'draw' as const } : {}),
          ...(ms === 'pruned' && a.pruned === true ? { flagged: true as const } : {}),
        });
        return;
      }
      if (parent.has(cid) || cid === rootId) return;
      parent.set(cid, { parentId: id, srcIdx });
      let next: MwBettingState;
      if (drawNode) {
        next = { ...st, invested: [...st.invested], folded: [...st.folded], allin: [...st.allin] };
        // the last draw opens the post-draw betting round: everybody still in is to act again
        if (isMwPostNode(tree[cid])) next.numToAct = next.numActive;
      } else {
        next = mwApply(st, a.kind, a.size_bb);
      }
      states.set(cid, next);
      const nr = r.map((row) => row.slice());
      // reach is tracked in the pre (class) space only: post-draw betting rows are made-hand tiers
      if (!postNode) nr[n.seat] = nr[n.seat].map((v, c) => v * (n.strategy[c]?.[srcIdx] ?? 0));
      reach.set(cid, nr);
      queue.push(cid);
    });
  }
  if (mismatches.length && typeof console !== 'undefined') console.warn(`[mw] bet_to mismatch at ${mismatches.length} node(s) of ${solutionKey(sol)}`);

  function actionViews(id: string, n: MwTreeNode, st: MwBettingState): ActionView[] {
    const drawNode = isMwDrawNode(n);
    const postNode = isMwPostNode(n);
    const aggSizes = n.actions.filter((a) => (a.kind === 'raise' || a.kind === 'bet') && a.size_bb < depth - 1e-9).map((a) => a.size_bb);
    const pot = mwPot(st);
    return n.actions.map((a, srcIdx): ActionView => {
      const allin = a.kind === 'allin' || a.kind === 'jam' || ((a.kind === 'raise' || a.kind === 'bet') && a.size_bb >= depth - 1e-9);
      let key: string; let token: string; let label: string; let short: string; let family: ActionView['family'];
      let potPct: number | null = null;
      if (drawNode) {
        const k = MW_DRAW_KINDS[a.kind] ?? 0;
        key = k === 0 ? 'pat' : `d${k}`; token = k === 0 ? 'p' : `d${k}`; label = k === 0 ? 'Pat' : `Draw ${k}`; short = k === 0 ? 'Pat' : `D${k}`; family = 'draw';
      }
      else if (a.kind === 'fold') { key = 'fold'; token = 'f'; label = 'Fold'; short = 'F'; family = 'fold'; }
      else if (isCheck(a, st) || a.kind === 'check') { key = 'check'; token = 'x'; label = 'Check'; short = 'X'; family = 'passive'; }
      else if (!postNode && isMwLimp(a, st, seats)) { key = 'limp'; token = 'l'; label = 'Limp'; short = 'L'; family = 'passive'; }
      // post-draw labels are hand totals like the full-hand trees ("Bet to 2.5", "Call to 2.5", "Raise to 5.5bb")
      else if (a.kind === 'call') { key = 'call'; token = 'c'; label = `Call ${postNode ? 'to ' : ''}${fmtBb(Math.min(a.size_bb || st.betTo, depth))}`; short = 'C'; family = 'passive'; }
      else if (allin) { key = 'allin'; token = 'a'; label = `All-in ${fmtBb(depth)}`; short = 'AI'; family = 'allin'; }
      else if (postNode && a.kind === 'bet') {
        const wager = a.size_bb - st.invested[st.toAct];
        potPct = pot > 0 ? Math.round((wager / pot) * 100) : null;
        key = `bet:${fmtBb(a.size_bb, 3)}`; token = `b${potPct ?? ''}`; label = `Bet to ${fmtBb(a.size_bb)}${potPct != null ? ` (${potPct}% pot)` : ''}`; short = `B${potPct ?? ''}`.slice(0, 6); family = 'aggressive';
      }
      else { key = `raise:${fmtBb(a.size_bb, 3)}`; token = `r${fmtBb(a.size_bb, 3)}`; label = `Raise to ${bbLabel(a.size_bb, depth)}`; short = `R${fmtBb(a.size_bb, 1)}`.slice(0, 6); family = 'aggressive'; }
      const level = family === 'draw' ? MW_DRAW_KINDS[a.kind] ?? 0
        : family === 'allin' ? LEVEL_ALLIN
        : postNode ? (family === 'aggressive' ? (a.kind === 'raise' ? 6 : 4) : 0)
        : levelOf({ kind: a.kind, sizeBb: a.size_bb, potPct: null }, { street: 'pre', aggSizes }, 'mw');
      const cid = a.to != null ? String(a.to) : null;
      const child: ActionView['child'] = cid != null && tree[cid] ? { state: 'node', id: cid } : { ...(missingState.get(`${id}:${srcIdx}`) ?? { state: 'pruned', id: null }) };
      return { key, token, label, short, family, level, sizeBb: a.kind === 'fold' || family === 'draw' ? null : a.size_bb, potPct, srcIdx, child };
    });
  }

  const normalizeRow = (row: number[]): number[] => {
    let t = 0;
    for (const v of row) t += v > 0 ? v : 0;
    return t > 0 && Math.abs(t - 1) > 1e-12 ? row.map((v) => (v > 0 ? v / t : 0)) : row;
  };

  function build(id: string): NodeView | null {
    const n = tree[id];
    const st = states.get(id);
    if (!n || !st) return null;
    const display = orderActions(actionViews(id, n, st));
    const drawNode = isMwDrawNode(n);
    const postNode = isMwPostNode(n);
    // display copy normalized per row (Σ_a σ = 1; the exported rows are rounded and sum to 1 ± 0.001). Normalization
    // only: nothing is thresholded, so the tree stays unpurified (D9). Post-draw rows are made-hand tiers in m order.
    const srcRows = postNode ? postOrder.map((i) => n.strategy[i] ?? []) : n.strategy;
    const strategy = permuteCols(srcRows, display.map((a) => a.srcIdx)).map(normalizeRow);
    const own = postNode ? null : reach.get(id)?.[n.seat] ?? null;
    const unvisited = new Set((n.unvisited ?? []).map((i) => (postNode ? postOrder.indexOf(i) : i)));
    const rowStatus: RowStatus[] = strategy.map((_, c) => {
      if (!postNode && priors && priors[c] === 0) return 'impossible';
      if (unvisited.has(c)) return 'fallback';
      if (own && own[c] === 0) return 'off';
      return 'on';
    });
    const notes: NodeNote[] = ['raw-tree-not-purified'];
    if (display.some((a) => a.child.state === 'pruned')) notes.push('mw-pruned-children');
    if (display.some((a) => a.child.state === 'closed')) notes.push('mw-equity-leaf');
    if (postNode) notes.push('post-tier-model');
    const view: NodeView = {
      id, street: drawNode ? 'draw1' : postNode ? 'bet1' : 'pre', kind: drawNode ? 'draw' : 'bet', actor: { seat: n.seat, label: file.positions[n.seat] ?? `S${n.seat + 1}` },
      ...(postNode ? { rows: postRowsList } : { rows }),
      potBb: Number(mwPot(st).toFixed(4)), toCallBb: drawNode ? 0 : Number(mwToCall(st).toFixed(4)), actions: display, strategy, ev: null, rowStatus, notes,
      betting: { invested: st.invested.slice(), betTo: st.betTo, active: st.folded.map((f) => !f), toAct: st.toAct, anteBb: ante },
    };
    if (display.length === 1) view.forced = true;
    return view;
  }

  const node = nodeMemo(build);
  const adapter: MwTreeAdapter = {
    sol, key: solutionKey(sol), file: '', rootId,
    seats: file.positions.map((label, idx) => ({ idx, label, stackBb: depth })),
    rowsFor: (space) => (space === 'post' && postRowsList.length ? postRowsList : rows),
    priors: () => priors,
    node,
    children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.id })),
    parentOf: (id) => {
      const p = parent.get(String(id));
      if (!p) return null;
      const pn = node(p.parentId);
      const actionIdx = pn ? pn.actions.findIndex((a) => a.srcIdx === p.srcIdx) : -1;
      return actionIdx < 0 ? null : { parentId: p.parentId, actionIdx };
    },
    resolve: (tokens) => resolveTokens(adapter, tokens),
    tokensOf: (path) => {
      const plain = path.map((s) => node(s.nodeId)?.actions[s.actionIdx]?.token ?? s.token);
      const ids = path.map((s) => s.nodeId);
      const last = path.length ? node(path[path.length - 1].nodeId)?.actions[path[path.length - 1].actionIdx]?.child.id ?? null : rootId;
      if (last != null) ids.push(last);
      return compressFoldRuns(plain, (prefix) => node(ids[prefix.length] ?? '')?.actor?.label ?? null);
    },
    certificates: certificatesFor(sol, file),
    capabilities: capabilitiesFor(sol, { priors: priors ? 'file' : 'none', postModel: false }),
    stateOf: (id) => states.get(String(id)) ?? null,
    reachOf: (id) => reach.get(String(id)) ?? null,
    missingCounts: () => ({ ...missing }),
    prunedFlags: () => ({ ...flags }),
    betToMismatches: () => mismatches.slice(),
    allIds: () => order.slice(),
  };
  return adapter;
}

// ───────────── flat tables ─────────────

const FLAT_KEY: Record<string, { key: string; label: string; short: string; family: ActionView['family']; level: number; token: string }> = {
  open: { key: 'open', label: 'Open', short: 'O', family: 'aggressive', level: 3, token: 'r' },
  '3bet': { key: '3bet', label: '3-bet', short: '3B', family: 'aggressive', level: 4, token: 'r' },
  '4bet': { key: '4bet', label: '4-bet', short: '4B', family: 'aggressive', level: 5, token: 'r' },
  call: { key: 'call', label: 'Call', short: 'C', family: 'passive', level: 0, token: 'c' },
  limp: { key: 'limp', label: 'Limp', short: 'L', family: 'passive', level: 0, token: 'l' },
  jam: { key: 'allin', label: 'All-in', short: 'AI', family: 'allin', level: 7, token: 'a' },
  allin: { key: 'allin', label: 'All-in', short: 'AI', family: 'allin', level: 7, token: 'a' },
  fold: { key: 'fold', label: 'Fold', short: 'F', family: 'fold', level: 0, token: 'f' },
};

function flatTable(game: GameSlug, file: SixMaxFile, key: string, opener: string | null, hero: string, t: ClassTable, rfi: boolean): MwFlatTable {
  const rows = preRows(game, file.classes);
  const keys = new Set<string>();
  for (const r of Object.values(t)) for (const k of Object.keys(r)) keys.add(k);
  // rfi tables: every engine file carries a `call` column, all zero (the exporter's legacy limp slot); the SB complete of
  // contract C is the separate `limp` column. Drop an all-zero rfi `call`; a non-zero one is a limp only in files without
  // a `limp` column (older exports), so the table never shows two Limp columns.
  const hasLimpCol = keys.has('limp');
  if (rfi && keys.has('call') && Object.values(t).every((r) => !((r?.call ?? 0) > 0))) keys.delete('call');
  const acts = [...keys].map((k, srcIdx): ActionView => {
    const d = FLAT_KEY[k] ?? { key: k, label: k, short: k.slice(0, 3).toUpperCase(), family: 'aggressive' as const, level: 3, token: 'r' };
    const limp = rfi && k === 'call' && !hasLimpCol;
    return { key: limp ? 'limp' : d.key, token: limp ? 'l' : d.token, label: limp ? 'Limp' : d.label, short: limp ? 'L' : d.short, family: d.family, level: d.level, sizeBb: null, potPct: null, srcIdx, child: { state: 'closed', id: null } };
  });
  const display = orderActions(acts);
  const srcKeys = [...keys];
  const strategy = file.classes.map((c) => display.map((a) => t[c.slug]?.[srcKeys[a.srcIdx]] ?? 0));
  return { key, opener, hero, actions: display, rows, strategy };
}

/** Flat tables (rfi / vs_open / vs_3bet), `vs_open` sorted by positions order; legacy-purified (by the loader). */
export function mwFlat(file: SixMaxFile): MwFlatView {
  const game = file.game as GameSlug;
  const pos = file.positions;
  const pi = (p: string) => { const i = pos.indexOf(p); return i < 0 ? 99 : i; };
  const split = (k: string) => { const m = /^(.+)_v_(.+)$/.exec(k); return m ? [m[1], m[2]] as const : [k, ''] as const; };
  const rfi = Object.keys(file.rfi ?? {}).sort((a, b) => pi(a) - pi(b)).map((p) => flatTable(game, file, p, null, p, file.rfi[p], true));
  const vsKeys = (o: Record<string, ClassTable> | undefined) => Object.keys(o ?? {}).sort((a, b) => {
    const [oa, ha] = split(a); const [ob, hb] = split(b);
    return pi(oa) - pi(ob) || pi(ha) - pi(hb);
  });
  const vsOpen = vsKeys(file.vs_open).map((k) => { const [o, h] = split(k); return flatTable(game, file, k, o, h, file.vs_open[k], false); });
  const vs3bet = vsKeys(file.vs_3bet).map((k) => { const [o] = split(k); return flatTable(game, file, k, o, o, file.vs_3bet[k], false); });
  return { rfi, vsOpen, vs3bet };
}
