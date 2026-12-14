// Resolving a Study line in a loaded solution and summarising the node (prior-weighted mix of the actor, per-row
// strategy, node EV). Used by the sweep reports (depth, game, avr, compare). Pure module. Owner: WP7.
import type { DeriveApi } from '../../../contracts/data.ts';
import type { ActionView, NodeView, OffPathClass, PathStep, RowInfo, TreeAdapter } from '../../../contracts/node.ts';

export interface SpotSummary {
  ok: boolean;
  /** Tokens consumed before the line left the solution (ok=false). */
  consumed: number;
  nodeId: string;
  path: PathStep[];
  node: NodeView;
  actor: string;
  actions: ActionView[];
  /** Prior/reach-weighted mix of the acting player, per display action. */
  mix: number[];
  nodeEv: number | null;
  actionEv: (number | null)[];
  rows: RowInfo[];
  /** Per row: frequency by action key (rows that are not 'on' are omitted). */
  byRow: Map<string, Map<string, number>>;
  /** Per row: reach weight of the row at the node (0..1 of the actor's range), when known. */
  rowReach: Map<string, number>;
  /** Off-path class of the node (§4.5.2 / §5.3): A = own-off (nothing reaches it), B = opponent-off, C = B with all-zero EVs. */
  offPath: OffPathClass;
}

/** §5.3 tag of EVs at a class B / C node. */
export const OFF_PATH_EV_TAG = 'off-path EV (vs raw profile, not an equilibrium value)';

/** EV to display at a node of the given off-path class: A and C → null ("—"); B and on → the value. */
export function evShown(v: number | null, off: OffPathClass): number | null {
  return off === 'A' || off === 'C' ? null : v;
}

/** `f()`, or `fallback()` when it throws. */
export function attempt<T>(f: () => T, fallback: () => T): T {
  try { return f(); } catch { return fallback(); }
}

export function summarizeSpot(adapter: TreeAdapter, derive: DeriveApi, tokens: readonly string[]): SpotSummary | null {
  const r = adapter.resolve([...tokens]);
  const node = adapter.node(r.nodeId);
  if (!node) return null;
  const seat = node.actor?.seat ?? 0;
  const reach = attempt<Float64Array | null>(() => derive.reachAlong(r.path, seat).pre, () => null);
  const mix = attempt(() => derive.mix(r.nodeId, reach), () => node.actions.map(() => NaN));
  const nodeEv = node.ev ? attempt<number | null>(() => derive.nodeEv(r.nodeId, reach), () => null) : null;
  const actionEv = node.ev ? attempt<(number | null)[]>(() => derive.actionEv(r.nodeId, reach), () => node.actions.map(() => null)) : node.actions.map(() => null);
  const byRow = new Map<string, Map<string, number>>();
  const rowReach = new Map<string, number>();
  let tot = 0;
  node.rows.forEach((row, i) => {
    if (node.rowStatus && node.rowStatus[i] !== 'on') return;
    byRow.set(row.key, new Map(node.actions.map((a, j) => [a.key, node.strategy[i]?.[j] ?? 0])));
    const w = reach && reach.length === node.rows.length ? reach[i] : NaN;
    if (Number.isFinite(w)) { rowReach.set(row.key, w); tot += w; }
  });
  if (tot > 0) for (const [k, v] of rowReach) rowReach.set(k, v / tot);
  const offPath = node.actions.length && node.kind !== 'terminal' ? attempt<OffPathClass>(() => derive.offPath(r.path), () => 'on') : 'on';
  return {
    ok: r.status === 'ok' && r.consumed === tokens.length, consumed: r.consumed, nodeId: r.nodeId, path: r.path, node,
    actor: node.actor?.label ?? '', actions: node.actions, mix, nodeEv, actionEv, rows: node.rows, byRow, rowReach, offPath,
  };
}

/** Union of row infos across summaries, in first-seen order. */
export function unionRows(list: readonly (SpotSummary | null)[]): RowInfo[] {
  const seen = new Map<string, RowInfo>();
  for (const s of list) for (const r of s?.rows ?? []) if (!seen.has(r.key)) seen.set(r.key, r);
  return [...seen.values()];
}

/** Union of actions (by key) in first-seen display order. */
export function unionActions(list: readonly (SpotSummary | null)[]): ActionView[] {
  const seen = new Map<string, ActionView>();
  for (const s of list) for (const a of s?.actions ?? []) if (!seen.has(a.key)) seen.set(a.key, a);
  return [...seen.values()];
}

/** Frequency of action `key` in a summary's aggregate mix (0 when the action does not exist there). */
export function mixOf(s: SpotSummary, key: string): number {
  const i = s.actions.findIndex((a) => a.key === key);
  return i < 0 ? 0 : s.mix[i] ?? 0;
}
