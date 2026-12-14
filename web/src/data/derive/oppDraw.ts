// Opponent draw probabilities (SPEC §4.5.7). Pure module (relative `.ts` imports). Owner: WP0b.
import type { DeriveApi } from '../../contracts/data.ts';
import type { PathStep, TreeAdapter } from '../../contracts/node.ts';
import { mixAt } from './aggregate.ts';
import { drawCountOf, nodeIdAfter, reachAlongPath } from './reach.ts';

/** Opponent draw probabilities (§4.5.7). */
export function oppDrawProbsAt(adapter: TreeAdapter, path: PathStep[]): ReturnType<DeriveApi['oppDrawProbs']> {
  const sol = adapter.sol;
  if (sol.family === 'mw' || (sol.family === 'hu' && sol.src !== 'full')) return [];
  const id = nodeIdAfter(adapter, path);
  const here = id != null ? adapter.node(id) : null;
  const actor = here?.actor?.seat ?? null;
  const out: ReturnType<DeriveApi['oppDrawProbs']> = [];
  for (const s of adapter.seats) {
    if (s.idx === actor) continue;
    let last = -1;
    path.forEach((st, i) => {
      const n = adapter.node(st.nodeId);
      if (n?.actor?.seat === s.idx && n.kind === 'draw') last = i;
    });
    if (last < 0) continue;
    const st = path[last];
    const n = adapter.node(st.nodeId);
    if (!n) continue;
    const r = reachAlongPath(adapter, path.slice(0, last), s.idx, null);
    const reach = n.rows[0]?.space === 'post' ? null : r.pre;
    const mix = mixAt(n, reach);
    const probs: (number | null)[] = [null, null, null, null];
    n.actions.forEach((a, i) => { const k = drawCountOf(a.key); if (k != null) probs[k] = mix[i]; });
    const k = drawCountOf(n.actions[st.actionIdx]?.key ?? '');
    out.push({ seat: s.idx, probs, current: k as 0 | 1 | 2 | 3 | null, partial: sol.family === 'rc' });
  }
  return out;
}
