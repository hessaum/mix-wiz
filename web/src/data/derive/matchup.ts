// Draw matchup grid (SPEC §4.5.7): BB draw k × LP draw m, the first post-draw node, its off-path class, BB node EV (model
// reach) and BB bet %. Pure module (relative `.ts` imports). Owner: WP0b.
import type { CardModel, DeriveApi } from '../../contracts/data.ts';
import type { PathStep, TreeAdapter } from '../../contracts/node.ts';
import { pathTo } from '../adapters/common.ts';
import { mixAt, nodeEvAt } from './aggregate.ts';
import { offPathOf } from './offpath.ts';
import { drawCountOf, reachAlongPath } from './reach.ts';

/** Draw matchup grid (§4.5.7). */
export function matchupGrid(adapter: TreeAdapter, oopDrawNodeId: string, cardModel: CardModel | null): ReturnType<DeriveApi['matchup']> {
  const d = adapter.node(oopDrawNodeId);
  const base = pathTo(adapter, oopDrawNodeId);
  if (!d || d.kind !== 'draw' || !d.actor || !base) return [];
  const oop = d.actor.seat;
  const out: ReturnType<DeriveApi['matchup']> = [];
  const mixOop = mixAt(d, reachAlongPath(adapter, base, oop, cardModel).pre);
  d.actions.forEach((ka, ki) => {
    const k = drawCountOf(ka.key);
    if (k == null) return;
    const ipId = ka.child.id;
    const ipNode = ipId != null ? adapter.node(ipId) : null;
    const p1: PathStep[] = [...base, { nodeId: oopDrawNodeId, actionIdx: ki, token: ka.token }];
    if (!ipNode || ipNode.kind !== 'draw' || !ipNode.actor) {
      for (let m = 0; m < 4; m++) out.push({ k, m, p: 0, nodeId: null, offPath: 'B', oopEv: null, oopBet: null });
      return;
    }
    const mixIp = mixAt(ipNode, reachAlongPath(adapter, p1, ipNode.actor.seat, cardModel).pre);
    ipNode.actions.forEach((ma, mi) => {
      const m = drawCountOf(ma.key);
      if (m == null) return;
      const p = (mixOop[ki] ?? 0) * (mixIp[mi] ?? 0);
      const postId = ma.child.id;
      const p2: PathStep[] = [...p1, { nodeId: ipNode.id, actionIdx: mi, token: ma.token }];
      const post = postId != null ? adapter.node(postId) : null;
      if (!post || post.kind === 'terminal') { out.push({ k, m, p, nodeId: postId, offPath: 'on', oopEv: null, oopBet: null }); return; }
      const off = offPathOf(adapter, p2, cardModel);
      const r = reachAlongPath(adapter, p2, oop, cardModel);
      const reach = post.rows[0]?.space === 'post' ? r.post : r.pre;
      const oopEv = post.actor?.seat === oop ? nodeEvAt(post, reach) : null;
      const mix = post.actor?.seat === oop ? mixAt(post, reach) : null;
      const oopBet = mix ? post.actions.reduce((s, a, i) => s + (a.family === 'aggressive' || a.family === 'allin' ? mix[i] : 0), 0) : null;
      out.push({ k, m, p, nodeId: post.id, offPath: off, oopEv, oopBet });
    });
  });
  return out;
}
