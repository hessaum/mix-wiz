// Test kit for the WP7 report libraries: minimal TreeAdapter / DeriveApi implementations over the real files in
// public/ranges (read with fs), so the pure report modules are checked against shipped numbers without depending on
// the data layer's build state. Only the members the report modules use are implemented. Owner: WP7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ActionFamily, ActionView, NodeView, PathStep, RowInfo, RowStatus, Street, TreeAdapter } from '../../../contracts/node.ts';
import type { DeriveApi } from '../../../contracts/data.ts';
import type { SolutionId } from '../../../contracts/ids.ts';

const RANGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../public/ranges');
export function readRanges<T = unknown>(file: string): T { return JSON.parse(readFileSync(path.join(RANGES, file), 'utf8')) as T; }

const familyOf = (kind: string): ActionFamily => {
  if (kind === 'fold') return 'fold';
  if (kind === 'call' || kind === 'check' || kind === 'limp') return 'passive';
  if (kind === 'jam' || kind === 'allin') return 'allin';
  if (kind === 'draw') return 'draw';
  return 'aggressive';
};

function rankOrder(a: ActionView): number {
  switch (a.family) {
    case 'allin': return 0;
    case 'aggressive': return 1 + 1 / (1 + (a.sizeBb ?? 0));
    case 'passive': return 3 + (a.key === 'check' ? 0.1 : a.key === 'limp' ? 0.2 : 0);
    case 'fold': return 4;
    case 'draw': return 5 + a.level / 10;
  }
}

interface FhNode { phase: string; player: number; space: 'pre' | 'post'; pot_bb: number; actions: { kind: string; label: string; size_bb: number; to: number }[]; strategy: number[][]; ev?: number[][] }
interface FhFile { root: number; pre_classes: { slug: string; label: string }[]; post_classes: { slug: string; label: string }[]; nodes: Record<string, FhNode> }

/** Full-hand (hu/full) adapter over `fullhand_<game>_<fmt>_<D>bb.json`, priors from the same-key RangeFile. */
export function fakeFullAdapter(sol: SolutionId, file: FhFile, priors: number[] | null): TreeAdapter {
  const nodes = file.nodes;
  const isDraw = (n: FhNode | undefined) => !!n && n.actions.length > 0 && n.actions.every((a) => a.kind === 'draw');
  const drawsDone = new Map<string, number>();
  const parent = new Map<string, { parentId: string; actionIdx: number }>();
  const rootId = String(file.root);
  drawsDone.set(rootId, 0);
  const q = [rootId];
  while (q.length) {
    const id = q.shift() as string;
    const n = nodes[id];
    if (!n || n.phase === 'terminal') continue;
    n.actions.forEach((a, i) => {
      const cid = String(a.to);
      const c = nodes[cid];
      if (a.to < 0 || !c || drawsDone.has(cid)) return;
      drawsDone.set(cid, (drawsDone.get(id) ?? 0) + (isDraw(n) && !isDraw(c) ? 1 : 0));
      parent.set(cid, { parentId: id, actionIdx: i });
      q.push(cid);
    });
  }
  const streetOf = (id: string): Street => {
    const n = nodes[id];
    const d = drawsDone.get(id) ?? 0;
    if (isDraw(n)) return (`draw${d + 1}`) as Street;
    return (d === 0 ? 'pre' : `bet${d}`) as Street;
  };
  const rowsPre: RowInfo[] = file.pre_classes.map((c) => ({ key: c.slug, label: c.label, short: c.slug, space: 'pre' }));
  const rowsPost: RowInfo[] = file.post_classes.map((c, i) => ({ key: `m${i}`, label: c.label, short: `m${i}`, space: 'post' }));
  const cache = new Map<string, NodeView>();
  const node = (id: string): NodeView | null => {
    const hit = cache.get(id);
    if (hit) return hit;
    const n = nodes[id];
    if (!n) return null;
    if (n.phase === 'terminal') {
      const v: NodeView = { id, street: streetOf(id), kind: 'terminal', actor: null, potBb: n.pot_bb, toCallBb: null, rows: [], actions: [], strategy: [], ev: null, rowStatus: [], notes: [] };
      cache.set(id, v);
      return v;
    }
    const tokenOf = (a: FhNode['actions'][number]) => a.kind === 'fold' ? 'f' : a.kind === 'check' ? 'x' : a.kind === 'call' ? 'c' : a.kind === 'limp' ? 'l'
      : a.kind === 'jam' ? 'a' : a.kind === 'draw' ? (a.size_bb === 0 ? 'p' : `d${a.size_bb}`) : a.kind === 'bet' ? `b${/\((\d+)% pot\)/.exec(a.label)?.[1] ?? ''}` : 'r';
    const views: ActionView[] = n.actions.map((a, i) => {
      const fam = familyOf(a.kind);
      const c = nodes[String(a.to)];
      const state = a.to < 0 ? 'pruned' : !c ? 'closed' : c.phase === 'terminal' ? 'terminal' : 'node';
      const pct = /\((\d+)% pot\)/.exec(a.label);
      return {
        key: fam === 'draw' ? (a.size_bb === 0 ? 'pat' : `d${a.size_bb}`) : a.kind === 'bet' ? `bet:${pct?.[1]}` : a.kind === 'raise' ? `raise:${a.size_bb}` : a.kind === 'jam' ? 'allin' : a.kind,
        token: tokenOf(a), label: a.label, short: a.label.slice(0, 6), family: fam, level: fam === 'draw' ? a.size_bb : fam === 'aggressive' ? 3 : 0,
        sizeBb: a.size_bb, potPct: pct ? Number(pct[1]) : null, srcIdx: i, child: { state, id: state === 'node' ? String(a.to) : null },
      };
    });
    const order = views.map((_, i) => i).sort((x, y) => rankOrder(views[x]) - rankOrder(views[y]) || x - y);
    const rows = n.space === 'pre' ? rowsPre : rowsPost;
    const strategy = n.strategy.map((row) => order.map((i) => row[i]));
    const ev = n.ev ? n.ev.map((row) => order.map((i) => row[i])) : null;
    const rowStatus: RowStatus[] = strategy.map((row, r) => (n.space === 'pre' && priors && priors[r] === 0 ? 'impossible' : Math.max(...row) <= 0.005 ? 'off' : 'on'));
    const v: NodeView = {
      id, street: streetOf(id), kind: isDraw(n) ? 'draw' : 'bet', actor: { seat: n.player, label: n.player === 0 ? 'LP' : 'BB' }, potBb: n.pot_bb, toCallBb: null,
      rows, actions: order.map((i) => views[i]), strategy, ev, rowStatus, notes: [],
    };
    cache.set(id, v);
    return v;
  };
  return {
    sol, key: 'fake', file: 'fake', rootId, seats: [{ idx: 0, label: 'LP', stackBb: sol.depth }, { idx: 1, label: 'BB', stackBb: sol.depth }],
    rowsFor: (s) => (s === 'pre' ? rowsPre : rowsPost), priors: () => priors, node,
    children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.id })),
    parentOf: (id) => parent.get(id) ?? null,
    resolve: () => { throw new Error('not in fake'); },
    tokensOf: (p: PathStep[]) => p.map((s) => s.token),
    certificates: [], capabilities: { ev: true, priors: 'file', postModel: true, equity: 'both', views: ['s'], tabs: ['strategy'], reports: ['pots'], grading: 'ev', oppDrawSelector: 'full' },
  };
}

interface MwFile { positions: string[]; classes: { slug: string; label: string }[]; class_weights: Record<string, number>; tree: Record<string, { seat: number; bet_to: number; actions: { kind: string; size_bb: number; to?: string }[]; strategy: number[][]; unvisited?: number[] }>; tree_root: string; depth_bb: number }

/** Multiway adapter over `sixmax_*.json` (missing fold children → terminal, other missing children → pruned). */
export function fakeMwAdapter(sol: SolutionId, file: MwFile): TreeAdapter {
  const priors = file.classes.map((c) => file.class_weights[c.slug] ?? 0);
  const rows: RowInfo[] = file.classes.map((c) => ({ key: c.slug, label: c.label, short: c.slug, space: 'pre' }));
  const node = (id: string): NodeView | null => {
    const n = file.tree[id];
    if (!n) return null;
    const views: ActionView[] = n.actions.map((a, i) => {
      const fam = familyOf(a.kind);
      const present = a.to != null && !!file.tree[a.to];
      const state = present ? 'node' : a.kind === 'fold' ? 'terminal' : 'pruned';
      return { key: fam === 'aggressive' ? `raise:${a.size_bb}` : a.kind, token: a.kind === 'fold' ? 'f' : a.kind === 'call' ? 'c' : a.kind === 'allin' ? 'a' : `r${a.size_bb}`,
        label: a.kind, short: a.kind, family: fam, level: fam === 'aggressive' ? 3 : 0, sizeBb: a.size_bb, potPct: null, srcIdx: i, child: { state, id: present ? (a.to as string) : null } };
    });
    const order = views.map((_, i) => i).sort((x, y) => rankOrder(views[x]) - rankOrder(views[y]) || x - y);
    const strategy = n.strategy.map((row) => order.map((i) => row[i]));
    const uv = new Set(n.unvisited ?? []);
    const rowStatus: RowStatus[] = strategy.map((_, r) => (priors[r] === 0 ? 'impossible' : uv.has(r) ? 'fallback' : 'on'));
    return { id, street: 'pre', kind: 'bet', actor: { seat: n.seat, label: file.positions[n.seat] }, potBb: null, toCallBb: null, rows, actions: order.map((i) => views[i]), strategy, ev: null, rowStatus, notes: [] };
  };
  return {
    sol, key: 'fake-mw', file: 'fake', rootId: file.tree_root, seats: file.positions.map((p, i) => ({ idx: i, label: p, stackBb: file.depth_bb })),
    rowsFor: () => rows, priors: () => priors, node, children: (id) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.id })),
    parentOf: () => null, resolve: () => { throw new Error('not in fake'); }, tokensOf: (p: PathStep[]) => p.map((s) => s.token), certificates: [],
    capabilities: { ev: false, priors: 'file', postModel: false, equity: 'none', views: ['s'], tabs: ['strategy'], reports: ['positions'], grading: 'freq', oppDrawSelector: 'none' },
  };
}

/** DeriveApi subset: pre-space reach along a path (priors × own σ), mix and off-path = on (enough for the walkers). */
export function fakeDerive(adapter: TreeAdapter): DeriveApi {
  const reachPre = (p: PathStep[], seat: number): Float64Array | null => {
    const pri = adapter.priors();
    if (!pri) return null;
    const r = Float64Array.from(pri);
    for (const s of p) {
      const n = adapter.node(s.nodeId);
      if (!n || n.actor?.seat !== seat || n.rows[0]?.space !== 'pre') continue;
      for (let c = 0; c < r.length; c++) r[c] *= n.strategy[c]?.[s.actionIdx] ?? 0;
    }
    return r;
  };
  const mix = (id: string, reach: Float64Array | null) => {
    const n = adapter.node(id);
    if (!n) return [];
    const acc = new Array<number>(n.actions.length).fill(0);
    let tot = 0;
    n.strategy.forEach((row, c) => { if (n.rowStatus[c] !== 'on') return; const w = reach ? reach[c] : 1; if (!(w > 0)) return; tot += w; row.forEach((v, a) => { acc[a] += w * v; }); });
    return tot > 0 ? acc.map((v) => v / tot) : acc;
  };
  return {
    reachAlong: (p, seat) => ({ pre: reachPre(p, seat), post: null, model: false }),
    offPath: (p) => {
      const last = p[p.length - 1];
      const id = last ? adapter.node(last.nodeId)?.actions[last.actionIdx]?.child.id ?? null : adapter.rootId;
      const n = id ? adapter.node(id) : null;
      if (!n || !n.actor) return 'on';
      if (n.rowStatus.every((s) => s !== 'on')) return 'A';
      const pri = adapter.priors();
      for (const seat of adapter.seats.map((x) => x.idx)) {
        if (seat === n.actor.seat) continue;
        let alive = (pri ?? []).map((w) => w > 0);
        for (const s of p) {
          const m = adapter.node(s.nodeId);
          if (!m || m.actor?.seat !== seat || m.rows[0]?.space !== 'pre') continue;
          alive = alive.map((a, c) => a && (m.strategy[c]?.[s.actionIdx] ?? 0) > 0.005);
        }
        if (pri && !alive.some(Boolean)) return 'B';
      }
      return 'on';
    },
    mix, actionEv: () => [], nodeEv: () => null, oppDrawProbs: () => [], matchup: () => [],
    info: () => { throw new Error('not in fake'); },
  };
}

test('fake adapters load the shipped files', () => {
  const full = readRanges<FhFile>('fullhand_deuce_cash_100bb.json');
  const pre = readRanges<{ classes: { slug: string }[]; class_weights: Record<string, number> }>('cash_100bb.json');
  const ad = fakeFullAdapter({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, full, pre.classes.map((c) => pre.class_weights[c.slug]));
  const root = ad.node(ad.rootId);
  assert.ok(root);
  assert.deepEqual(root.actions.map((a) => a.label), ['Open to 3.0', 'Limp', 'Fold'], 'the fake keeps the exporter label');
  assert.equal(ad.node('1854')?.street, 'draw1');
  assert.equal(ad.node('1390')?.street, 'bet1');
});
