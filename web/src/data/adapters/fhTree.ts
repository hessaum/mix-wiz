// Full-hand tree adapter shared by `huFull` and `tdWalk` (SPEC §4.4.2; gotchas 43, 44, 50, 51, 52, 76, 81, 98, 101).
// Pure module (relative `.ts` imports). Owner: WP0b.
// - One BFS from the root derives the street of every node by counting completed draw rounds (the data `phase` is ignored
//   except `terminal`), the parent links (no node has two parents), and the betting context (NL hand totals for to-call;
//   FL street bets for the synthesized labels of D27).
// - Child states: to = −1 → pruned; to ≥ 0 without a node → closed; terminal node → terminal; decision node whose rows
//   are all ≤ 0.005 → empty; else node. `to = 0` is a valid id.
import type { SolutionId, GameSlug } from '../../contracts/ids.ts';
import type { ActionView, ChildState, NodeNote, NodeView, RowInfo, Street, TreeAdapter } from '../../contracts/node.ts';
import { familyOfKind, fmtBb, levelOf, orderActions, potPctFromLabel } from '../../domain/units.ts';
import { solutionKey } from '../../domain/games.ts';
import { certificatesFor } from '../certificates.ts';
import { isLegacy } from '../purify.ts';
import { ROW_ON } from '../derive/rowStatus.ts';
import type { FhAction, FhNode, FullHandFile } from '../loaders.ts';
import { capabilitiesFor, nodeMemo, permuteCols, plainTokens, postRowOrder, postRows, preRows, resolveTokens, rowStatusOf } from './common.ts';
import { flActionLabel, flUnitOf } from './flLabels.ts';

export interface FhAdapterOpts {
  sol: SolutionId; priors: number[] | null; priorsSource: 'file' | 'borrowed' | 'none'; seatLabels: [string, string]; postLabels: string[];
  /** TD: aggressive actions allowed per street (the summary file's `cap`; pre-draw the blind is not counted). Default 3. */
  cap?: number;
  /** Certificate input when it differs from the tree file (TD: the walk file merged with the summary's `cap` / `late_draws`). */
  certFile?: unknown;
}

/** Fixed-limit cap of the TD solves: 3 aggressive actions per street (pre-draw: raise, 3-bet, cap over the blind; post-draw: bet, raise, re-raise). */
export const TD_CAP = 3;

/** Extra fields of fh adapters (beyond TreeAdapter) used by derive and tests. */
export interface FhTreeAdapter extends TreeAdapter {
  /** The raw file (read-only). */
  readonly fileData: FullHandFile;
  /** Street of a node id (BFS rule). */
  streetOf(id: string): Street | null;
  /** Every node id reached by the BFS (decision and terminal), in BFS order. */
  allIds(): string[];
  /** Chips each seat has put in so far (hand totals, live money only), or null for an unknown id. */
  committedOf(id: string): number[] | null;
}

/** Raise kinds of the NL full-hand trees (`3bet_small` / `4bet_small`: the engine's second 3-bet size and the 4-bet facing it). */
const RAISE_LIKE = new Set(['open', '3bet', '3bet_small', '4bet', '4bet_small', '5bet', 'raise', 'iso']);

const isDrawNode = (n: FhNode | undefined) => !!n && n.actions.length > 0 && n.actions.every((a) => a.kind === 'draw');
const isTerminalNode = (n: FhNode | undefined) => !n || n.phase === 'terminal' || n.actions.length === 0;

interface Ctx {
  street: Street;
  /** NL: cumulative hand totals per seat before this node's action (LP 0 / BB 1 at the root; the LP's 0.5 is dead). */
  totals: [number, number];
  /** Aggressive actions so far on this street (NL post-draw levels: facing a bet / raises). */
  aggOnStreet: number;
  /** FL: bets on the street (pre-draw: the blind is the first), street to-amount and street commits per seat. */
  bets: number; betTo: number; inv: [number, number];
  /** FL: live money per seat over the whole hand (blinds included). */
  hand: [number, number];
  /** Kind of the action that led here (terminal reasons). */
  via: string | null;
}

/** BFS street derivation (§4.4.2): node id → street. */
/**
 * NL post-draw bet labels carry the cumulative to-amount ("Bet 10.8 (150% pot)" = 2.5 invested + 8.25 bet), like
 * "Raise to 33.0" and "Open to 2.5" but without the "to"; spell it out so the number never reads as the bet itself.
 */
export function betToLabel(label: string): string {
  return label.replace(/^Bet\s+(?=\d)/, 'Bet to ');
}

/**
 * The exporter prints every NL amount with one decimal ("Open to 3.0", "Raise to 6.0", "Jam 100.0"); the synthetic
 * RangeFile / humc trees print the shortest form ("Open to 3"). Drop a trailing ".0" so the preview and the full tree
 * label the same action the same way.
 */
export function tidyAmounts(label: string): string {
  return label.replace(/(\d)\.0(?!\d)/g, '$1');
}

/** Post-draw NL calls: "Call 12.9" is the hand total after calling, so it reads "Call to 12.9" next to "Bet to 12.9". */
export function callToLabel(label: string): string {
  return label.replace(/^Call\s+(?=\d)/, 'Call to ');
}

export function deriveStreets(file: FullHandFile): Map<string, Street> {
  const out = new Map<string, Street>();
  const drawsDone = new Map<string, number>();
  const root = String(file.root);
  drawsDone.set(root, 0);
  const queue = [root];
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi];
    const n = file.nodes[id];
    const dd = drawsDone.get(id) ?? 0;
    const draw = isDrawNode(n);
    out.set(id, draw ? (`draw${dd + 1}` as Street) : dd === 0 ? 'pre' : (`bet${dd}` as Street));
    if (!n) continue;
    for (const a of n.actions) {
      if (a.to < 0) continue;
      const cid = String(a.to);
      const c = file.nodes[cid];
      if (!c || drawsDone.has(cid)) continue;
      drawsDone.set(cid, dd + (draw && !isDrawNode(c) ? 1 : 0));
      queue.push(cid);
    }
  }
  return out;
}

export function makeFhAdapter(file: FullHandFile, opts: FhAdapterOpts): FhTreeAdapter {
  const sol = opts.sol;
  const game = sol.game as GameSlug;
  const td = sol.family === 'td';
  const rootId = String(file.root);
  const preR: RowInfo[] = preRows(game, file.pre_classes);
  const postR: RowInfo[] = postRows(game, file.post_classes, opts.postLabels.length ? opts.postLabels : undefined);
  const postPerm = postRowOrder(file.post_classes);
  const postIdentity = postPerm.every((v, i) => v === i);
  const priors = opts.priors && opts.priors.length === preR.length ? opts.priors : null;
  const legacy = isLegacy(file);
  const depth = file.depth_bb;
  const cap = opts.cap ?? TD_CAP;

  // ── BFS: streets, parents, betting context ──
  const streets = deriveStreets(file);
  const parent = new Map<string, { parentId: string; srcIdx: number }>();
  const ctx = new Map<string, Ctx>();
  const order: string[] = [];
  ctx.set(rootId, { street: 'pre', totals: [0, 1], aggOnStreet: 0, bets: 1, betTo: 1, inv: [0.5, 1], hand: [0.5, 1], via: null });
  const queue = [rootId];
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi];
    order.push(id);
    const n = file.nodes[id];
    const c = ctx.get(id) as Ctx;
    if (!n || isTerminalNode(n)) continue;
    const p = n.player === 1 ? 1 : 0;
    n.actions.forEach((a, srcIdx) => {
      if (a.to < 0) return;
      const cid = String(a.to);
      const child = file.nodes[cid];
      if (!child || parent.has(cid) || cid === rootId) return;
      parent.set(cid, { parentId: id, srcIdx });
      const cs = streets.get(cid) ?? c.street;
      const next: Ctx = { street: cs, totals: [c.totals[0], c.totals[1]], aggOnStreet: c.aggOnStreet, bets: c.bets, betTo: c.betTo, inv: [c.inv[0], c.inv[1]], hand: [c.hand[0], c.hand[1]], via: a.kind };
      const k = a.kind;
      const fam = familyOfKind(k);
      if (fam === 'aggressive' || fam === 'allin') {
        next.totals[p] = a.size_bb;
        next.aggOnStreet += 1;
        next.bets += 1;
        next.betTo = next.bets * flUnitOf(c.street);
        next.hand[p] += next.betTo - c.inv[p];
        next.inv[p] = next.betTo;
      } else if (k === 'call' || k === 'limp') {
        next.totals[p] = Math.max(next.totals[p], a.size_bb);
        next.hand[p] += Math.max(0, next.betTo - c.inv[p]);
        next.inv[p] = next.betTo;
      }
      if (cs !== c.street) { // a new street resets the street-level betting
        next.aggOnStreet = 0;
        next.bets = 0;
        next.betTo = 0;
        next.inv = [0, 0];
      }
      ctx.set(cid, next);
      queue.push(cid);
    });
  }

  const childState = (a: FhAction): { state: ChildState; id: string | null } => {
    if (a.to === -1 || a.to < 0) return { state: 'pruned', id: null };
    const cid = String(a.to);
    const c = file.nodes[cid];
    if (!c) return { state: 'closed', id: null };
    if (isTerminalNode(c)) return { state: 'terminal', id: cid };
    const empty = c.strategy.every((row) => row.every((v) => v <= ROW_ON));
    return { state: empty ? 'empty' : 'node', id: cid };
  };

  function actionViews(id: string, n: FhNode, c: Ctx): ActionView[] {
    const actor = n.player === 1 ? 1 : 0;
    // two raise sizes at a node (two iso sizes; the BB's 3-bet and small 3-bet over the open) → sized tokens (`r9.3` / `r6.9`)
    const raiseLike = n.actions.filter((a) => RAISE_LIKE.has(a.kind)).length;
    const levelCtx = { street: c.street, raisesOnStreet: td ? Math.max(0, c.bets - 1) : Math.max(0, c.aggOnStreet - 1), facingBet: !td && c.street !== 'pre' && c.aggOnStreet > 0 };
    const toCall = td ? Math.max(0, c.betTo - c.inv[actor]) : null;
    const isSbRoot = td && id === rootId;
    // NL post-draw: a bet capped at the stack whose "(x% pot)" label repeats another bet's (the exporter labels the capped
    // amount, e.g. "Bet 74.6 (25% pot)" beside "Bet 75.0 (25% pot)" at 75bb) is the all-in: key / token / family `allin`,
    // so the two never share a token. Capped bets with a distinct label keep their bet token (shipped files).
    const pctOf = (a: FhAction) => (a.kind === 'bet' ? potPctFromLabel(a.label) : null);
    const cappedDup = (a: FhAction) => !td && a.kind === 'bet' && a.size_bb >= depth - 1e-9 && pctOf(a) != null
      && n.actions.some((b) => b !== a && b.kind === 'bet' && pctOf(b) === pctOf(a));

    return n.actions.map((a, srcIdx): ActionView => {
      const k = cappedDup(a) ? 'allin' : a.kind;
      const fam = familyOfKind(k);
      let key: string; let token: string; let label: string; let short: string;
      let sizeBb: number | null = null; let potPct: number | null = null;
      if (k === 'draw') {
        const d = Math.round(a.size_bb);
        key = d === 0 ? 'pat' : `d${d}`; token = d === 0 ? 'p' : `d${d}`; label = d === 0 ? 'Pat' : `Draw ${d}`; short = d === 0 ? 'Pat' : `D${d}`;
      } else if (td) {
        const fl = flActionLabel(k, { street: c.street === 'pre' ? 'pre' : (c.street as 'bet1' | 'bet2' | 'bet3'), betsOnStreet: c.bets, unitBb: flUnitOf(c.street), toCallBb: toCall, isSbRoot, unit: 'bb' });
        label = fl.label; short = fl.short;
        key = k === 'call' ? 'call' : k; token = { fold: 'f', check: 'x', call: 'c', bet: 'b', raise: 'r' }[k] ?? k[0];
        if (k === 'bet') sizeBb = flUnitOf(c.street);
        else if (k === 'raise') sizeBb = (c.bets + 1) * flUnitOf(c.street);
        else if (k === 'call') sizeBb = c.betTo;
      } else {
        switch (k) {
          case 'fold': key = 'fold'; token = 'f'; label = 'Fold'; short = 'F'; break;
          case 'check': key = 'check'; token = 'x'; label = 'Check'; short = 'X'; break;
          case 'call': {
            // post-draw calls carry the same cumulative hand total as the bet they face ("Bet to 12.9" → "Call to 12.9")
            const raw = a.label || `Call ${fmtBb(a.size_bb, 1)}`;
            key = 'call'; token = 'c'; label = tidyAmounts(c.street === 'pre' ? raw : callToLabel(raw)); short = 'C'; sizeBb = a.size_bb;
            break;
          }
          case 'limp': key = 'limp'; token = 'l'; label = a.label || 'Limp'; short = 'L'; sizeBb = a.size_bb; break;
          case 'bet': {
            potPct = potPctFromLabel(a.label);
            key = `bet:${potPct ?? fmtBb(a.size_bb, 3)}`; token = potPct != null ? `b${potPct}` : 'b'; label = tidyAmounts(betToLabel(a.label)); short = potPct != null ? `B${potPct}` : 'B'; sizeBb = a.size_bb;
            break;
          }
          case 'jam': case 'allin':
            // the exporter's "Jam 100.0" reads "All-in 100", like the synthetic trees and the capped post-draw bets
            key = 'allin'; token = 'a'; label = a.kind === 'bet' || a.kind === 'jam' || !a.label ? `All-in ${fmtBb(a.size_bb, 1)}` : tidyAmounts(a.label); short = 'AI'; sizeBb = a.size_bb; break;
          default: {
            const sz = fmtBb(a.size_bb, 3);
            key = k === 'raise' ? `raise:${sz}` : k; token = raiseLike > 1 ? `r${sz}` : 'r'; label = tidyAmounts(a.label); sizeBb = a.size_bb;
            short = k === '3bet' ? '3B' : k === '3bet_small' ? '3Bs' : k === '4bet' ? '4B' : k === '4bet_small' ? '4Bs' : `R${fmtBb(a.size_bb, 1)}`.slice(0, 6);
          }
        }
      }
      const level = levelOf({ kind: k, sizeBb: k === 'draw' ? a.size_bb : sizeBb, potPct }, levelCtx, td ? 'td' : 'hu');
      return { key, token, label, short, family: fam, level, sizeBb, potPct, srcIdx, child: childState(a) };
    });
  }

  function build(id: string): NodeView | null {
    const n = file.nodes[id];
    if (!n) return null;
    const c = ctx.get(id);
    const street = streets.get(id) ?? c?.street ?? 'pre';
    if (isTerminalNode(n)) {
      const via = c?.via ?? null;
      return {
        id, street, kind: 'terminal', actor: null, potBb: n.pot_bb, toCallBb: null, rows: [], actions: [], strategy: [], ev: null, rowStatus: [], notes: [],
        terminal: { reason: via === 'fold' ? 'fold' : via == null ? 'unknown' : 'showdown' },
      };
    }
    const cc = c ?? { street, totals: [0, 1] as [number, number], aggOnStreet: 0, bets: 0, betTo: 0, inv: [0, 0] as [number, number], hand: [0, 0] as [number, number], via: null };
    const space: 'pre' | 'post' = n.space === 'post' ? 'post' : 'pre';
    const rows = space === 'pre' ? preR : postR;
    const srcRows = (m: number[][] | undefined) => (m && space === 'post' && !postIdentity ? postPerm.map((i) => m[i] ?? []) : m ?? []);
    const views = actionViews(id, n, cc);
    const display = orderActions(views);
    const perm = display.map((a) => a.srcIdx);
    const strategy = permuteCols(srcRows(n.strategy), perm);
    const rowStatus = rowStatusOf(strategy, space === 'pre' ? priors : null, space);
    let ev: number[][] | null = n.ev && n.ev.length ? permuteCols(srcRows(n.ev), perm) : null;
    if (ev) {
      const onRows = rowStatus.map((s, i) => (s === 'on' ? i : -1)).filter((i) => i >= 0);
      // class C (§4.5.2): every EV cell of the on rows is exactly 0 → "—" everywhere
      const allZero = onRows.length > 0 && onRows.every((i) => ev![i].every((v) => v === 0));
      ev = ev.map((row, i) => (allZero || rowStatus[i] !== 'on' ? row.map(() => NaN) : row));
    }
    const actor = n.player === 1 ? 1 : 0;
    const notes: NodeNote[] = [];
    const pruned = display.filter((a) => a.child.state === 'pruned').length;
    if (pruned && pruned === display.length) notes.push('all-actions-pruned');
    else if (pruned) notes.push('pruned-actions-present');
    if (display.length === 1) notes.push('late-draw-pat-only');
    if (td && legacy) notes.push('legacy-purified');
    if (td && space === 'pre' && opts.priorsSource === 'borrowed') notes.push('borrowed-priors');
    // no priors (Badugi): every aggregate is an unweighted class average at pre AND post nodes (no post reach either)
    if (td && opts.priorsSource === 'none') notes.push('no-priors');
    if (space === 'post') notes.push(td ? 'borrowed-post-model' : 'post-tier-model');
    const toCall = td ? Math.max(0, cc.betTo - cc.inv[actor])
      : (() => { const call = n.actions.find((a) => a.kind === 'call'); return call ? Math.max(0, call.size_bb - cc.totals[actor]) : 0; })();
    const view: NodeView = {
      id, street, kind: display.every((a) => a.family === 'draw') ? 'draw' : 'bet',
      actor: { seat: actor, label: opts.seatLabels[actor] },
      potBb: n.pot_bb, toCallBb: Number(toCall.toFixed(4)),
      rows, actions: display, strategy, ev, rowStatus, notes,
    };
    if (display.length === 1) view.forced = true;
    if (td) {
      view.betUnitBb = flUnitOf(street);
      // cap counts aggressive actions on the street: pre-draw the blind is bet 1 (r, r, r), post-draw the opening bet counts (b, r, r)
      if (!street.startsWith('draw')) view.raisesLeft = Math.max(0, cap - (street === 'pre' ? Math.max(0, cc.bets - 1) : cc.bets));
    }
    return view;
  }

  /** Chips each seat has committed so far: NL hand totals (data sizes are cumulative); FL the tracked live money. */
  function committedOf(id: string): number[] | null {
    const c = ctx.get(String(id));
    if (!c) return null;
    // FL streets are not stack-aware: a seat's commits stop at the stack (pot = Σ committed + MTT ante at every TD node)
    return td ? [Math.min(depth, c.hand[0]), Math.min(depth, c.hand[1])] : [c.totals[0], c.totals[1]];
  }

  const node = nodeMemo(build);
  const adapter: FhTreeAdapter = {
    sol, key: solutionKey(sol), file: '', rootId,
    seats: [0, 1].map((i) => ({ idx: i, label: opts.seatLabels[i], stackBb: depth })),
    fileData: file,
    rowsFor: (space) => (space === 'pre' ? preR : postR),
    priors: () => priors,
    node,
    children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.state === 'pruned' || a.child.state === 'closed' ? null : a.child.id })),
    parentOf: (id) => {
      const p = parent.get(String(id));
      if (!p) return null;
      const pn = node(p.parentId);
      const actionIdx = pn ? pn.actions.findIndex((a) => a.srcIdx === p.srcIdx) : -1;
      return actionIdx < 0 ? null : { parentId: p.parentId, actionIdx };
    },
    resolve: (tokens) => resolveTokens(adapter, tokens),
    tokensOf: (path) => plainTokens(adapter, path),
    certificates: certificatesFor(sol, opts.certFile ?? file),
    capabilities: capabilitiesFor(sol, { priors: priors ? opts.priorsSource : 'none', postModel: !td || game === 'deuce' || game === 'a5' }),
    streetOf: (id) => streets.get(String(id)) ?? null,
    allIds: () => order.slice(),
    committedOf,
  };
  return adapter;
}
