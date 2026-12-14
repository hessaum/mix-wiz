// Study-context helpers of the draw toolkit (WP4): the hero's first post-draw decision after drawing k, the opponent's
// post-draw reach there, and model equity per post tier. Pure over the frozen TreeAdapter / DeriveApi contracts.
import type { DeriveApi } from '../../../contracts/data.ts';
import type { NodeView, OffPathClass, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { actionIndexOfCount, childNode, drawShort, drawSituation, extendPath } from './draws.ts';

type A = Pick<TreeAdapter, 'node'>;
type D = Pick<DeriveApi, 'mix' | 'reachAlong' | 'offPath'>;

function argmax(v: readonly number[], allowed: (i: number) => boolean): number {
  let b = -1;
  let bv = -Infinity;
  v.forEach((x, i) => { if (allowed(i) && x > bv) { bv = x; b = i; } });
  return b;
}

export interface HeroPost {
  /** Node where the hero first decides after the draw round. */
  nodeId: string;
  node: NodeView;
  /** Path (steps) from the root to that node. */
  path: PathStep[];
  offPath: OffPathClass;
  oppSeat: number;
  /** "LP after BB checks · BB drew 2" style caption. */
  caption: string;
}

/**
 * The hero (actor of the current draw node) draws k. At an IP draw node the round ends there; at an OOP draw node the
 * opponent's most likely response count is assumed. Then, if the opponent acts first after the draw, their most
 * frequent action is followed to the hero's decision.
 */
export function heroPostNode(adapter: A, derive: D, path: readonly PathStep[], node: NodeView, k: number): HeroPost | null {
  const hero = node.actor?.seat;
  if (hero == null) return null;
  const sit = drawSituation(adapter, path, node);
  if (sit.kind !== 'oop-draw' && sit.kind !== 'ip-draw') return null;
  const ai = actionIndexOfCount(node, k);
  if (ai < 0) return null;
  let p = extendPath(adapter, path, node.id, ai);
  let id = childNode(adapter, node.id, ai);
  let oppDrew: string;
  if (!id) return null;
  if (sit.kind === 'oop-draw') {
    const ip = adapter.node(id);
    if (!ip || !ip.actor) return null;
    let mix: number[];
    try { mix = derive.mix(ip.id, derive.reachAlong(p, ip.actor.seat).pre); } catch { mix = ip.actions.map(() => 0); }
    const mi = argmax(mix, (i) => !!childNode(adapter, ip.id, i));
    if (mi < 0) return null;
    oppDrew = `${ip.actor.label} ${ip.actions[mi].short === 'Pat' ? 'stands pat' : `draws ${ip.actions[mi].level}`} (most likely)`;
    p = extendPath(adapter, p, ip.id, mi);
    id = childNode(adapter, ip.id, mi);
    if (!id) return null;
  } else {
    const r = sit.round!;
    oppDrew = `${r.oop.label} drew ${r.oop.count == null ? '?' : drawShort(r.oop.count)}`;
  }
  let post = adapter.node(id);
  if (!post || !post.actor) return null;
  let first = '';
  if (post.actor.seat !== hero) {
    const opp = post.actor;
    let mix: number[];
    try { mix = derive.mix(post.id, derive.reachAlong(p, opp.seat).post ?? derive.reachAlong(p, opp.seat).pre); } catch { mix = post.actions.map(() => 0); }
    const bi = argmax(mix, (i) => { const c = childNode(adapter, post!.id, i); return !!c && adapter.node(c)?.actor?.seat === hero; });
    if (bi < 0) return null;
    const act = post.actions[bi];
    first = act.key === 'check' ? ` after ${opp.label} checks` : ` vs ${opp.label} ${act.label}`;
    p = extendPath(adapter, p, post.id, bi);
    post = adapter.node(childNode(adapter, post.id, bi)!)!;
    if (!post) return null;
  }
  const off: OffPathClass = (() => { try { return derive.offPath(p); } catch { return 'on' as const; } })();
  const oppSeat = (node.actor?.seat ?? 0) === 0 ? 1 : 0;
  return { nodeId: post.id, node: post, path: p, offPath: off, oppSeat, caption: `${post.actor?.label ?? 'Hero'}${first} · ${oppDrew}` };
}

/** Opponent post-draw reach once both players drew (hero draws k). Null without a post model. */
export function oppPostAfter(adapter: A, derive: D, path: readonly PathStep[], node: NodeView, k: number): Float64Array | null {
  const sit = drawSituation(adapter, path, node);
  const hero = node.actor?.seat;
  if (hero == null) return null;
  try {
    if (sit.kind === 'ip-draw' && sit.round) {
      return derive.reachAlong(path as PathStep[], sit.round.oop.seat).post;
    }
    if (sit.kind === 'oop-draw') {
      const ai = actionIndexOfCount(node, Math.min(3, k));
      const id = ai >= 0 ? childNode(adapter, node.id, ai) : null;
      const ip = id ? adapter.node(id) : null;
      if (!ip || !ip.actor) return null;
      const p = extendPath(adapter, path, node.id, ai);
      let acc: Float64Array | null = null;
      ip.actions.forEach((_, mi) => {
        const r = derive.reachAlong(extendPath(adapter, p, ip.id, mi), ip.actor!.seat).post;
        if (!r) return;
        acc ??= new Float64Array(r.length);
        for (let t = 0; t < r.length; t++) acc[t] += r[t];
      });
      return acc;
    }
  } catch { return null; }
  return null;
}

/** eq[t] = Σ_u opp[u]·share[t][u] / Σ_u opp[u] (§4.5.6). */
export function equityByTier(oppPost: ArrayLike<number> | null, share: readonly (readonly number[])[]): (number | null)[] {
  if (!oppPost) return share.map(() => null);
  let tot = 0;
  for (let u = 0; u < oppPost.length; u++) tot += oppPost[u];
  return share.map((row) => {
    if (!(tot > 0)) return null;
    let s = 0;
    for (let u = 0; u < oppPost.length; u++) s += oppPost[u] * (row[u] ?? 0);
    return s / tot;
  });
}
