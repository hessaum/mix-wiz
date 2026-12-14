// Derive barrel (re-exported by `@data`) and `createDerive` (SPEC §4.5). Owner: WP0b.
import type { CardModel, DeriveApi } from '../../contracts/data.ts';
import type { NodeInfo, NodeView, OffPathClass, PathStep, Street, TreeAdapter } from '../../contracts/node.ts';
import { reachAlongPath, nodeIdAfter, drawCountOf } from './reach.ts';
import { offPathOf } from './offpath.ts';
import { mixAt, actionEvAt, nodeEvAt } from './aggregate.ts';
import { matchupGrid } from './matchup.ts';
import { oppDrawProbsAt } from './oppDraw.ts';
import { committedAt } from '../adapters/common.ts';

export * from './reach.ts';
export * from './offpath.ts';
export * from './aggregate.ts';
export * from './evloss.ts';
export * from './rowStatus.ts';
export * from './breakdown.ts';
export * from './snowBreak.ts';
export * from './equityAtNode.ts';
export * from './matchup.ts';
export * from './oppDraw.ts';
export * from './previewLazy.ts';

const pathKey = (path: readonly PathStep[]) => path.map((s) => `${s.nodeId}.${s.actionIdx}`).join('/');

function drawsTotal(sol: TreeAdapter['sol']): number | undefined {
  if (sol.family === 'td') return 3;
  if (sol.family === 'mw') return undefined;
  return 1;
}

function drawsDoneAt(street: Street): number {
  switch (street) {
    case 'pre': case 'draw1': return 0;
    case 'bet1': case 'draw2': return 1;
    case 'bet2': case 'draw3': return 2;
    case 'bet3': return 3;
  }
}

/** Memoized DeriveApi bound to one adapter (and its card model when loaded). */
export function createDerive(adapter: TreeAdapter, cardModel: CardModel | null): DeriveApi {
  const reachMemo = new Map<string, ReturnType<DeriveApi['reachAlong']>>();
  const offMemo = new Map<string, OffPathClass>();
  const reachAlong: DeriveApi['reachAlong'] = (path, seat) => {
    const k = `${seat}|${pathKey(path)}`;
    let r = reachMemo.get(k);
    if (!r) {
      r = reachAlongPath(adapter, path, seat, cardModel);
      if (reachMemo.size > 512) reachMemo.clear();
      reachMemo.set(k, r);
    }
    return r;
  };
  const offPath: DeriveApi['offPath'] = (path) => {
    const k = pathKey(path);
    let o = offMemo.get(k);
    if (!o) {
      o = offPathOf(adapter, path, cardModel);
      if (offMemo.size > 2048) offMemo.clear();
      offMemo.set(k, o);
    }
    return o;
  };
  const nodeOr = (id: string): NodeView => {
    const n = adapter.node(id);
    if (!n) throw new Error(`Unknown node ${id}`);
    return n;
  };
  const api: DeriveApi = {
    reachAlong,
    offPath,
    mix: (id, reach) => mixAt(nodeOr(id), reach),
    actionEv: (id, reach) => actionEvAt(nodeOr(id), reach),
    nodeEv: (id, reach) => nodeEvAt(nodeOr(id), reach),
    oppDrawProbs: (path) => oppDrawProbsAt(adapter, path),
    matchup: (id) => matchupGrid(adapter, id, cardModel),
    info: (path): NodeInfo => {
      const id = nodeIdAfter(adapter, path) ?? adapter.rootId;
      const node = nodeOr(id);
      const sol = adapter.sol;
      const actorSeat = node.actor?.seat ?? null;
      const actorLabel = node.actor?.label ?? (node.kind === 'terminal' ? 'Hand over' : '');
      const position: NodeInfo['position'] = sol.family === 'mw' || actorSeat == null ? null : actorSeat === 0 ? 'IP' : 'OOP';
      const toCall = node.toCallBb;
      const potOdds = toCall != null && toCall > 0 && node.potBb != null ? toCall / (node.potBb + toCall) : null;
      const depth = adapter.seats[0]?.stackBb ?? sol.depth;
      // effective stack behind: min over the seats still in the hand of (depth − committed); the start depth when unknown
      const committed = committedAt(adapter, node);
      const active = node.betting?.active;
      const effStackBb = committed && committed.length
        ? Math.max(0, Math.min(...committed.map((c, s) => (active && !active[s] ? Infinity : depth - c))))
        : depth;
      const drawHistory = adapter.seats.map((s) => ({ seat: s.idx, label: s.label, draws: [] as number[] }));
      for (const st of path) {
        const n = adapter.node(st.nodeId);
        const k = drawCountOf(n?.actions[st.actionIdx]?.key ?? '');
        if (n?.actor && k != null) drawHistory[n.actor.seat]?.draws.push(k);
      }
      const priors = adapter.priors();
      const priorTot = priors ? priors.reduce((s, v) => s + v, 0) : 0;
      // the post-space vector (card-model estimate) is shown only at post-space nodes; at pre-space nodes (draw nodes,
      // pre-draw betting) the reach is the exact product of the strategies and carries no model tag
      const postNode = node.rows[0]?.space === 'post';
      const reachBySeat = adapter.seats.map((s) => {
        const r = reachAlong(path, s.idx);
        const usePost = postNode && r.post != null && drawHistory[s.idx]?.draws.length > 0;
        const arr = usePost ? r.post : r.pre;
        const tot = arr ? arr.reduce((x, v) => x + v, 0) : 0;
        return { seat: s.idx, label: s.label, reach: priorTot > 0 && arr ? tot / priorTot : NaN, model: usePost && r.model };
      });
      const total = drawsTotal(sol);
      const info: NodeInfo = {
        node, offPath: offPath(path), actorLabel, position, potBb: node.potBb, toCallBb: toCall, potOdds,
        effStackBb: Number.isFinite(effStackBb) ? effStackBb : null,
        drawHistory: drawHistory.filter((d) => d.draws.length > 0), reachBySeat, anteNote: sol.fmt === 'mtt',
      };
      if (total != null) info.drawsRemaining = Math.max(0, total - drawsDoneAt(node.street));
      return info;
    },
  };
  return api;
}
