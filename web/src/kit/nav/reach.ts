// Shared reach helpers of the Study shell (SPEC §2.4, §4.4): the reach of a node's actor along a path prefix and the
// reach-weighted mix at that node. Relative imports only (node --test). Owner: WP2.
import type { DeriveApi } from '../../contracts/data.ts';
import type { NodeView, PathStep } from '../../contracts/node.ts';

/** Reach vector of `node`'s actor along `path` (the path that leads TO the node), in the node's row space. */
export function actorReach(derive: DeriveApi, path: PathStep[], node: NodeView): Float64Array | null {
  if (!node.actor) return null;
  try {
    const r = derive.reachAlong(path, node.actor.seat);
    const space = node.rows[0]?.space ?? (node.street === 'pre' ? 'pre' : 'post');
    return space === 'post' ? r.post : r.pre;
  } catch {
    return null;
  }
}

/** Reach-weighted mix at `node` given the path to it ([] on failure). */
export function mixAlong(derive: DeriveApi, path: PathStep[], node: NodeView): number[] {
  if (node.kind === 'terminal') return [];
  try { return derive.mix(node.id, actorReach(derive, path, node)); } catch { return []; }
}

/** Prefix of `path` that leads to the node `nodeId` (the full path when the node is the current one). */
export function prefixTo(path: readonly PathStep[], nodeId: string): PathStep[] {
  const i = path.findIndex((st) => st.nodeId === nodeId);
  return i < 0 ? [...path] : path.slice(0, i);
}
