// Reach along a path (SPEC §4.5.1). Pure module (relative `.ts` imports). Owner: WP0b.
import type { CardModel } from '../../contracts/data.ts';
import type { NodeView, PathStep, TreeAdapter } from '../../contracts/node.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from '../../domain/lookup.ts';

/** Draw count of a draw action (Pat 0, D1..D3), or null for a betting action. */
export function drawCountOf(key: string): number | null {
  if (key === 'pat') return 0;
  const m = /^d([123])$/.exec(key);
  return m ? Number(m[1]) : null;
}

const spaceOf = (n: NodeView): 'pre' | 'post' => (n.rows[0]?.space === 'post' ? 'post' : 'pre');

const transCache = new WeakMap<CardModel, Map<number, number[][][]>>();
/**
 * Per display class transition `T[c][k][t]` (§4.5.1). Deuce: 13 refined buckets → 11 classes, each class mixing its
 * buckets in proportion to `pre_prior`; other games: identity.
 */
export function classTransition(cm: CardModel, nClasses: number): number[][][] {
  let m = transCache.get(cm);
  if (!m) { m = new Map(); transCache.set(cm, m); }
  const hit = m.get(nClasses);
  if (hit) return hit;
  const t = cm.transition.t;
  let out: number[][][];
  if (t.length === nClasses) out = t;
  else if (t.length === DEUCE_PRE_BUCKET_TO_CLASS.length && nClasses === 11) {
    out = Array.from({ length: nClasses }, () => t[0].map((row) => row.map(() => 0)));
    const wsum = new Array<number>(nClasses).fill(0);
    t.forEach((tb, b) => {
      const c = DEUCE_PRE_BUCKET_TO_CLASS[b];
      const w = cm.pre_prior[b] ?? 0;
      wsum[c] += w;
      tb.forEach((row, k) => row.forEach((v, u) => { out[c][k][u] += w * v; }));
    });
    out.forEach((tc, c) => { const w = wsum[c] || 1; tc.forEach((row) => row.forEach((_, u) => { row[u] /= w; })); });
  } else {
    out = t.slice(0, nClasses);
  }
  m.set(nClasses, out);
  return out;
}

/** Node id reached by a path (the child of the last step), or the root for an empty path; null when the step has no node. */
export function nodeIdAfter(adapter: Pick<TreeAdapter, 'node' | 'rootId'>, path: readonly PathStep[]): string | null {
  if (!path.length) return adapter.rootId;
  const last = path[path.length - 1];
  return adapter.node(last.nodeId)?.actions[last.actionIdx]?.child.id ?? null;
}

/** §4.5.1 reach along a path for one seat. */
export function reachAlongPath(adapter: TreeAdapter, path: PathStep[], seat: number, cardModel: CardModel | null): { pre: Float64Array | null; post: Float64Array | null; model: boolean } {
  const priors = adapter.priors();
  if (!priors) return { pre: null, post: null, model: false };
  const pre = Float64Array.from(priors);
  let post: Float64Array | null = null;
  let model = false;
  for (const step of path) {
    const n = adapter.node(step.nodeId);
    if (!n || n.actor?.seat !== seat) continue;
    const a = n.actions[step.actionIdx];
    if (!a) continue;
    if (spaceOf(n) === 'pre') {
      for (let c = 0; c < pre.length; c++) pre[c] *= n.strategy[c]?.[step.actionIdx] ?? 0;
      const k = drawCountOf(a.key);
      if (k != null && cardModel) {
        const T = classTransition(cardModel, pre.length);
        const nT = T[0]?.[k]?.length ?? 0;
        post = new Float64Array(nT);
        for (let c = 0; c < pre.length; c++) {
          const w = pre[c];
          if (!w) continue;
          const row = T[c]?.[k];
          if (row) for (let t = 0; t < nT; t++) post[t] += w * row[t];
        }
        model = true;
      }
    } else if (post) {
      for (let t = 0; t < post.length; t++) post[t] *= n.strategy[t]?.[step.actionIdx] ?? 0;
    }
  }
  return { pre, post, model };
}
