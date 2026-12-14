// Draw report rows (§2.7 `pots`): one row per pot type (OOP draw node of draw round 1), with the joint reach of the
// preflop line, the OOP (BB) draw mix, the IP (LP) draw mix averaged over the BB's draw, Snow / Break and the BB
// node EV. Pure module. Owner: WP7.
import type { DeriveApi } from '../../../contracts/data.ts';
import type { ActionView, NodeView, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { attempt } from './line.ts';
import { firstDrawNodes, type PotType } from './walk.ts';

export interface DrawMix { actions: ActionView[]; mix: number[]; ev: (number | null)[] }
export interface PotRow {
  key: string;
  pinned?: 'all' | 'filtered';
  pot: PotType;
  tokens: string[];
  nodeId: string;
  path: PathStep[];
  potBb: number | null;
  /** Joint probability that the hand reaches this pot type (product of both players' line reach; priors from the RangeFile). */
  reach: number | null;
  oop: DrawMix;
  ip: DrawMix | null;
  snow: number | null;
  brk: number | null;
  nodeEv: number | null;
  oopLabel: string;
  ipLabel: string;
}

const sum = (a: ArrayLike<number> | null) => { if (!a) return null; let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t; };

export type SnowBreakFn = (node: NodeView, reach: Float64Array | null) => { snow: number; brk: number } | null;

export function potRows(adapter: TreeAdapter, derive: DeriveApi, snowBreak?: SnowBreakFn): PotRow[] {
  const items = firstDrawNodes(adapter);
  return items.map((it) => {
    const oopSeat = it.node.actor?.seat ?? 1;
    const ipSeat = adapter.seats.find((x) => x.idx !== oopSeat)?.idx ?? 0;
    const rOop = derive.reachAlong(it.path, oopSeat).pre;
    const rIp = derive.reachAlong(it.path, ipSeat).pre;
    const so = sum(rOop);
    const si = sum(rIp);
    const reach = so != null && si != null ? so * si : null;
    const mix = derive.mix(it.nodeId, rOop);
    const ev = attempt<(number | null)[]>(() => derive.actionEv(it.nodeId, rOop), () => it.node.actions.map(() => null));
    const nodeEv = attempt<number | null>(() => derive.nodeEv(it.nodeId, rOop), () => null);
    const sb = attempt(() => (snowBreak ? snowBreak(it.node, rOop) : null), () => null);
    // IP draw averaged over the OOP draw count
    const accMix = new Map<string, number>();
    const accEv = new Map<string, number>();
    const evW = new Map<string, number>();
    let ipActions: ActionView[] | null = null;
    let wt = 0;
    it.node.actions.forEach((a, k) => {
      const w = mix[k] ?? 0;
      if (!(w > 0) || a.child.state !== 'node' || a.child.id == null) return;
      const child = adapter.node(a.child.id);
      if (!child || child.kind !== 'draw') return;
      const p2 = [...it.path, { nodeId: it.nodeId, actionIdx: k, token: a.token }];
      const r = derive.reachAlong(p2, ipSeat).pre;
      const m = derive.mix(a.child.id, r);
      const childId = a.child.id;
      const e = attempt<(number | null)[]>(() => derive.actionEv(childId, r), () => []);
      if (!ipActions) ipActions = child.actions;
      child.actions.forEach((ca, j) => {
        accMix.set(ca.key, (accMix.get(ca.key) ?? 0) + w * (m[j] ?? 0));
        const ej = e[j];
        if (ej != null && Number.isFinite(ej)) { accEv.set(ca.key, (accEv.get(ca.key) ?? 0) + w * (m[j] ?? 0) * ej); evW.set(ca.key, (evW.get(ca.key) ?? 0) + w * (m[j] ?? 0)); }
      });
      wt += w;
    });
    const ipActs = ipActions as ActionView[] | null;
    const ip: DrawMix | null = ipActs && wt > 0
      ? { actions: ipActs, mix: ipActs.map((a) => (accMix.get(a.key) ?? 0) / wt), ev: ipActs.map((a) => { const w = evW.get(a.key) ?? 0; return w > 0 ? (accEv.get(a.key) ?? 0) / w : null; }) }
      : null;
    return {
      key: it.pot.key, pot: it.pot, tokens: it.tokens, nodeId: it.nodeId, path: it.path, potBb: it.node.potBb, reach,
      oop: { actions: it.node.actions, mix, ev }, ip, snow: sb?.snow ?? null, brk: sb?.brk ?? null, nodeEv,
      oopLabel: it.node.actor?.label ?? 'BB', ipLabel: adapter.seats.find((x) => x.idx === ipSeat)?.label ?? 'LP',
    };
  });
}

/** Reach-weighted average of a per-action quantity over rows (actions matched by key). */
export function weightedByKey(rows: readonly { reach: number | null; actions: ActionView[]; values: (number | null)[] }[]): Map<string, number> {
  const acc = new Map<string, number>();
  const w = new Map<string, number>();
  const anyReach = rows.some((r) => r.reach != null && r.reach > 0);
  for (const r of rows) {
    const rw = anyReach ? r.reach ?? 0 : 1;
    if (!(rw > 0)) continue;
    r.actions.forEach((a, i) => {
      const v = r.values[i];
      if (v == null || !Number.isFinite(v)) return;
      acc.set(a.key, (acc.get(a.key) ?? 0) + rw * v);
      w.set(a.key, (w.get(a.key) ?? 0) + rw);
    });
  }
  const out = new Map<string, number>();
  for (const [k, v] of acc) out.set(k, v / (w.get(k) ?? 1));
  return out;
}
