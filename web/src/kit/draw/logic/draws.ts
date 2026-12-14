// Draw-round analysis on a TreeAdapter path (WP4, SPEC §2.5, §4.4.2). Pure: works on the frozen contracts only, so it
// is unit-tested with a small fake adapter.
import type { ActionView, NodeView, PathStep, TreeAdapter } from '../../../contracts/node.ts';

export type DrawCount = 0 | 1 | 2 | 3;
export const DRAW_COUNTS: readonly DrawCount[] = [0, 1, 2, 3];

/** "Pat", "D1", "D2", "D3". */
export function drawShort(k: number): string { return k === 0 ? 'Pat' : `D${k}`; }
/** "Pat", "Draw 1", … */
export function drawLong(k: number): string { return k === 0 ? 'Pat' : `Draw ${k}`; }
/** Line token of a draw count (§1.3.2): `p`, `d1`, `d2`, `d3`. */
export function drawToken(k: number): string { return k === 0 ? 'p' : `d${k}`; }
/** Draw count of a line token, or null. */
export function countOfToken(tok: string): DrawCount | null {
  if (tok === 'p') return 0;
  const m = /^d([123])$/.exec(tok);
  return m ? (Number(m[1]) as DrawCount) : null;
}
/** Past-tense phrase: "stood pat", "drew 2". */
export function drewPhrase(k: number): string { return k === 0 ? 'stood pat' : `drew ${k}`; }
/** CSS custom property of a draw count (§3.1.4 draw family). */
export function drawVar(k: number): string { return `var(--draw-${Math.max(0, Math.min(3, k))})`; }

export function isDrawNode(n: NodeView | null | undefined): boolean {
  return !!n && n.actions.length > 0 && n.actions.every((a) => a.family === 'draw');
}
/** Draw count of a draw action (level 0..3; falls back to the token). */
export function countOfAction(a: ActionView): DrawCount | null {
  if (a.family !== 'draw') return null;
  if (a.level >= 0 && a.level <= 3) return a.level as DrawCount;
  return countOfToken(a.token);
}
/** Display index of the action for draw count k at a draw node, or -1. */
export function actionIndexOfCount(n: NodeView, k: number): number {
  return n.actions.findIndex((a) => countOfAction(a) === k);
}

/** One draw decision on the line (a path step taken at a draw node). */
export interface DrawStep { stepIdx: number; nodeId: string; seat: number; label: string; count: DrawCount | null }
/** A draw round: the first (OOP) and the second (IP) draw step. */
export interface DrawRound { oop: DrawStep; ip: DrawStep | null }

/**
 * Where the current node sits relative to draw rounds:
 * - `oop-draw`: first draw decision of a round (nobody has drawn yet this round)
 * - `ip-draw`: second draw decision of a round (the opponent drew already; `round.oop` is that step)
 * - `post`: a betting node after at least one completed round (`round` = the latest round)
 * - `none`: before any draw
 */
export interface DrawSituation {
  kind: 'oop-draw' | 'ip-draw' | 'post' | 'none';
  round: DrawRound | null;
  rounds: DrawRound[];
  oopSeat: number | null;
  ipSeat: number | null;
}

/** Groups the path's draw steps into rounds (two consecutive draw nodes form one round, §0.3). */
export function drawRounds(adapter: Pick<TreeAdapter, 'node'>, path: readonly PathStep[]): DrawRound[] {
  const rounds: DrawRound[] = [];
  let prevWasDraw = false;
  path.forEach((st, i) => {
    const n = adapter.node(st.nodeId);
    if (!isDrawNode(n) || !n) { prevWasDraw = false; return; }
    const a = n.actions[st.actionIdx];
    const step: DrawStep = { stepIdx: i, nodeId: st.nodeId, seat: n.actor?.seat ?? -1, label: n.actor?.label ?? '', count: a ? countOfAction(a) : null };
    const last = rounds[rounds.length - 1];
    if (prevWasDraw && last && last.ip == null && last.oop.seat !== step.seat) last.ip = step;
    else rounds.push({ oop: step, ip: null });
    prevWasDraw = true;
  });
  return rounds;
}

export function drawSituation(adapter: Pick<TreeAdapter, 'node'>, path: readonly PathStep[], node: NodeView): DrawSituation {
  const rounds = drawRounds(adapter, path);
  const last = rounds[rounds.length - 1] ?? null;
  const lastStepIsDraw = path.length > 0 && isDrawNode(adapter.node(path[path.length - 1].nodeId));
  const seats = (r: DrawRound | null, cur: NodeView) => {
    if (r) return { oopSeat: r.oop.seat, ipSeat: r.ip?.seat ?? (cur.actor && cur.actor.seat !== r.oop.seat ? cur.actor.seat : null) };
    return { oopSeat: cur.actor?.seat ?? null, ipSeat: null };
  };
  if (isDrawNode(node)) {
    if (lastStepIsDraw && last && last.ip == null && last.oop.seat !== (node.actor?.seat ?? -2)) {
      return { kind: 'ip-draw', round: last, rounds, ...seats(last, node) };
    }
    return { kind: 'oop-draw', round: null, rounds, oopSeat: node.actor?.seat ?? null, ipSeat: null };
  }
  if (last) return { kind: 'post', round: last, rounds, ...seats(last, node) };
  return { kind: 'none', round: null, rounds, oopSeat: null, ipSeat: null };
}

/** Replaces the draw token at path step `stepIdx` with count k; later tokens are kept (the resolver re-maps them). */
export function rewriteDrawToken(tokens: readonly string[], stepIdx: number, k: number): string[] {
  const out = [...tokens];
  if (stepIdx < 0 || stepIdx >= out.length) return out;
  out[stepIdx] = drawToken(k);
  return out;
}

/** Next draw count in a cycle (dir +1 = ↓/→, −1 = ↑/←), wrapping 3 → 0. */
export function cycleCount(current: number | null, dir: 1 | -1): DrawCount {
  const c = current ?? (dir > 0 ? -1 : 4);
  return (((c + dir) % 4) + 4) % 4 as DrawCount;
}

/** Path (steps) from the root to `nodeId` using `parentOf`; null when the chain breaks. */
export function pathTo(adapter: Pick<TreeAdapter, 'parentOf' | 'node' | 'rootId'>, nodeId: string): PathStep[] | null {
  const steps: PathStep[] = [];
  let id = nodeId;
  for (let guard = 0; guard < 256 && id !== adapter.rootId; guard++) {
    const p = adapter.parentOf(id);
    if (!p) return null;
    const pn = adapter.node(p.parentId);
    const a = pn?.actions[p.actionIdx];
    if (!a) return null;
    steps.unshift({ nodeId: p.parentId, actionIdx: p.actionIdx, token: a.token });
    id = p.parentId;
  }
  return id === adapter.rootId ? steps : null;
}

/** Appends one step (action `actionIdx` at `nodeId`) to a path. */
export function extendPath(adapter: Pick<TreeAdapter, 'node'>, path: readonly PathStep[], nodeId: string, actionIdx: number): PathStep[] {
  const a = adapter.node(nodeId)?.actions[actionIdx];
  return [...path, { nodeId, actionIdx, token: a?.token ?? '' }];
}

/** Child node id of a display action, or null when the child is not a navigable node. */
export function childNode(adapter: Pick<TreeAdapter, 'node'>, nodeId: string, actionIdx: number): string | null {
  const a = adapter.node(nodeId)?.actions[actionIdx];
  if (!a) return null;
  return a.child.state === 'node' || a.child.state === 'empty' ? a.child.id : null;
}

/** Sum of an action family's mix at a node ("bet %": every aggressive and all-in action). */
export function aggressiveShare(n: NodeView, mix: readonly number[]): number {
  let s = 0;
  n.actions.forEach((a, i) => { if (a.family === 'aggressive' || a.family === 'allin') s += mix[i] ?? 0; });
  return s;
}

/** Index of a row key in a node's rows, or -1. */
export function rowIndex(n: NodeView, rowKey: string): number { return n.rows.findIndex((r) => r.key === rowKey); }
