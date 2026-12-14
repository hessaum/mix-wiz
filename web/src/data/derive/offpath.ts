// Off-path classification (SPEC §4.5.2, D10). Pure module (relative `.ts` imports). Owner: WP0b.
// A: every row of the actor is ≤ 0.005. B: some opponent's alive set along the path is empty. C: B and every EV cell of the
// actor's on rows is 0 (the adapter shows those as NaN). Else on.
import type { CardModel } from '../../contracts/data.ts';
import type { NodeView, OffPathClass, PathStep, TreeAdapter } from '../../contracts/node.ts';
import { ROW_ON } from './rowStatus.ts';
import { classTransition, drawCountOf, nodeIdAfter } from './reach.ts';

const spaceOf = (n: NodeView): 'pre' | 'post' => (n.rows[0]?.space === 'post' ? 'post' : 'pre');

/** Class A test: a decision node whose actor has no row above ROW_ON. */
export function isOwnOff(n: NodeView): boolean {
  if (n.kind === 'terminal' || !n.actor || !n.strategy.length) return false;
  return n.strategy.every((row) => row.every((v) => v <= ROW_ON));
}

/** True when some opponent of the node's actor has an empty alive set along `path` (§4.5.2). */
export function opponentOff(adapter: TreeAdapter, path: readonly PathStep[], node: NodeView, cardModel: CardModel | null): boolean {
  const actor = node.actor?.seat ?? -1;
  const seats = adapter.seats.map((s) => s.idx);
  const opps = seats.filter((s) => s !== actor && (node.betting ? node.betting.active[s] !== false : true));
  const priors = adapter.priors();
  for (const o of opps) {
    let alivePre: boolean[] | null = null;
    let alivePost: boolean[] | null = null;
    let pendingPost: { k: number; pre: boolean[] } | null = null; // o drew with no card model: decided at o's next own node
    let touched = false;
    for (let i = 0; i < path.length; i++) {
      const step = path[i];
      const n = adapter.node(step.nodeId);
      if (!n || n.actor?.seat !== o) continue;
      touched = true;
      const a = step.actionIdx;
      if (spaceOf(n) === 'pre') {
        if (!alivePre) alivePre = n.strategy.map((_, c) => (priors ? (priors[c] ?? 0) > 0 : true));
        alivePre = alivePre.map((al, c) => al && (n.strategy[c]?.[a] ?? 0) > ROW_ON);
        const k = drawCountOf(n.actions[a]?.key ?? '');
        if (k != null) {
          if (cardModel) {
            const T = classTransition(cardModel, alivePre.length);
            const nT = T[0]?.[k]?.length ?? 0;
            alivePost = Array.from({ length: nT }, (_, t) => alivePre!.some((al, c) => al && (T[c]?.[k]?.[t] ?? 0) > 0));
          } else {
            pendingPost = { k, pre: alivePre };
            alivePost = null;
          }
        }
      } else {
        if (!alivePost) {
          // no card model (TD): every post row on at this (o's next own) node stays alive, if o had any live pre row
          const anyPre = pendingPost ? pendingPost.pre.some(Boolean) : true;
          alivePost = n.strategy.map((row, t) => anyPre && n.rowStatus[t] !== 'impossible' && row.some((v) => v > ROW_ON));
          pendingPost = null;
        }
        alivePost = alivePost.map((al, t) => al && (n.strategy[t]?.[a] ?? 0) > ROW_ON);
      }
    }
    if (!touched) continue;
    const post = alivePost as boolean[] | null;
    if (post) { if (!post.some(Boolean)) return true; }
    else if (pendingPost) { if (!pendingPost.pre.some(Boolean)) return true; }
    else if (alivePre && !alivePre.some(Boolean)) return true;
  }
  return false;
}

/** §4.5.2 (D10) off-path class A / B / C. */
export function offPathOf(adapter: TreeAdapter, path: PathStep[], cardModel: CardModel | null): OffPathClass {
  const id = nodeIdAfter(adapter, path);
  const n = id != null ? adapter.node(id) : null;
  if (!n || n.kind === 'terminal' || !n.actor) return 'on';
  if (isOwnOff(n)) return 'A';
  if (!opponentOff(adapter, path, n, cardModel)) return 'on';
  if (n.ev) {
    const on = n.rowStatus.map((s, c) => (s === 'on' ? c : -1)).filter((c) => c >= 0);
    if (on.length && on.every((c) => (n.ev as number[][])[c].every((v) => v === 0 || Number.isNaN(v)))) return 'C';
  }
  return 'B';
}
