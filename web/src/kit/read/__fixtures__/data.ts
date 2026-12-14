// Fixture data layer for `#/?gallery=1&kit=read` (WP3). Uses the real `@data` adapters when WP0b has landed and
// otherwise a small fixture adapter built here from the shipped solution files (fullhand_* and sixmax_*), so the
// reading kit can be checked against real numbers (S2: node 1854, Pat 9 EV +3.25) before integration.
// Fixture-only code: the app never imports this module.
import type {
  ActionView, CardModel, ClassLayout, DeriveApi, GameSlug, NodeInfo, NodeView, OffPathClass, PathStep, RowInfo, SolutionId,
  Street, TreeAdapter,
} from '@contracts';
import { classLayoutFor, familyOfKind, levelOf, orderActions } from '@domain';
import { createDerive, loadAdapter, rangesUrl, type FullHandFile, type SixMaxFile } from '@data';
import { mixOf, nodeEvOf, actionEvOf, isOn } from '../lib/model.ts';
import { classBuckets, drawCount } from '../lib/equity.ts';

const cache = new Map<string, Promise<unknown>>();
export function fetchJson<T>(file: string): Promise<T> {
  let p = cache.get(file) as Promise<T> | undefined;
  if (!p) {
    p = fetch(rangesUrl(file)).then((r) => { if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`); return r.json() as Promise<T>; });
    cache.set(file, p);
  }
  return p;
}

// ───────────── class metadata (SPEC §2.3.2 / §2.3.3; fixture copies) ─────────────
const SHORT: Record<string, string[]> = {
  deuce: ['P7', 'P8', 'P9', 'PT', '1→7', '1→8', '1→9', '1→T', '2s', '2w', '3+'],
  a5: ['P6', 'P7', 'P8', 'P9', 'PT', '1→6', '1→7', '1→8', '1→9T', '2≤7', '2·8T', '3+'],
  high: ['QFH', 'FL/ST', 'TRP', '2PR', 'JJ+', 'PR', 'FD', 'OE', 'GUT', 'BW', 'TR'],
  badeucy: ['SL·B', 'SL·3', 'SL·w', 'ML·B', 'ML·3', 'ML·w', 'LD·B', 'LD·3', 'LD·w', 'T·B', 'T·3', 'TR'],
  badacey: ['SL·B', 'SL·3', 'SL·w', 'ML·B', 'ML·3', 'ML·w', 'LD·B', 'LD·3', 'LD·w', 'T·B', 'T·3', 'TR'],
  archie: ['6L·H', '6L·P', '6L·–', '1→6·H', '1→6·P', '1→6·–', '2→6·H', '2→6·P', '2→6·–', 'WL·H', 'WL·P', 'WL·–'],
};
const ARCHIE_POST = ['wheel', '6-low', 'no low'].flatMap((l) => ['straight+', 'trips', 'two pair', 'pair 66+', 'no high'].map((h) => `${l} / ${h}`));
const splitPost = (low: string[]) => low.flatMap((l) => ['badugi (≤7)', 'badugi (8+)', '3-card', 'no badugi'].map((b) => `${l} / ${b}`));
export const POST: Record<string, string[]> = {
  deuce: ['wheel (7-5-4-3-2)', '7-low', 'smooth 8', 'rough 8 (8-7)', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair or worse'],
  a5: ['wheel (5-low)', '6-low', '7-low', '8-low', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair+'],
  high: ['straight flush / royal', 'quads', 'full house', 'flush', 'straight', 'trips', 'two pair', 'high pair (JJ+)', 'low pair', 'high card'],
  archie: ARCHIE_POST,
  badeucy: splitPost(['7-low', '8-low', '9-low', '10-low', 'J+ / pair']),
  badacey: splitPost(['6-low', '7-low', '8-low', '9-low', '10+ / pair']),
};
function kindOf(game: string, slug: string): RowInfo['kind'] {
  if (game !== 'deuce' && game !== 'a5') return undefined;
  if (slug.startsWith('pat')) return 'made';
  if (slug === 'draw3_plus') return 'trash';
  if (slug.startsWith('draw')) return 'draw';
  return undefined;
}
function postShort(label: string): string {
  if (label.includes(' / ')) {
    const [a, b] = label.split(' / ');
    return `${a.split(' ')[0].replace('-low', 'L')}/${b.replace('badugi ', 'B').replace(/[()]/g, '').split(' ')[0]}`;
  }
  return label.split(' ')[0];
}

const L = (rows: number, cols: number, cells: (string | null)[], rowLabels?: string[], colLabels?: string[]): ClassLayout => ({ rows, cols, cells, rowLabels, colLabels, kind: 'grid' });
const m = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);
export function fixtureLayout(game: GameSlug, space: 'pre' | 'post', keys: readonly string[]): ClassLayout {
  try {
    const real = classLayoutFor(game, space, keys);
    if (real) return real;
  } catch { /* WP0b not landed yet */ }
  if (space === 'pre') {
    if (game === 'deuce') return L(3, 4, ['pat7', 'pat8', 'pat9', 'pat10', 'draw1_7', 'draw1_8', 'draw1_9', 'draw1_10', 'draw2_strong', 'draw2_weak', 'draw3_plus', null], ['Pat', '1-card', '2-card / 3+'], ['7', '8', '9', '10']);
    if (game === 'a5') return L(3, 5, ['pat6', 'pat7', 'pat8', 'pat9', 'pat10', 'draw1_6', 'draw1_7', 'draw1_8', 'draw1_rough', null, 'draw2_strong', 'draw2_weak', 'draw3_plus', null, null], ['Pat', '1-card', '2-card / 3+']);
    if (game === 'high') return L(2, 6, ['quads_fh', 'pat_flush_straight', 'trips', 'two_pair', 'high_pair', 'low_pair', 'flush_draw', 'oesd', 'gutshot', 'two_broadway', 'trash', null], ['Made', 'Draws']);
    if (game === 'badeucy' || game === 'badacey') return L(4, 3, Array.from({ length: 12 }, (_, i) => `pre${i}`), ['Strong low', 'Medium low', 'Low draw', 'Trash low'], ['Badugi', '3-badugi', 'Weak']);
    if (game === 'archie') return L(4, 3, Array.from({ length: 12 }, (_, i) => `pre${i}`), ['Made 6', '1-card to 6', '2-card to 6', 'Weak low'], ['Made high', 'Pair', 'No pair']);
  } else {
    if (game === 'archie') return L(3, 5, m(15), ['Wheel', '6-low', 'No low'], ['Straight+', 'Trips', 'Two pair', 'Pair 66+', 'No high']);
    if (game === 'badeucy' || game === 'badacey') return L(5, 4, m(20), POST[game].filter((_, i) => i % 4 === 0).map((x) => x.split(' / ')[0]), ['Badugi ≤7', 'Badugi 8+', '3-card', 'No badugi']);
    if (keys.length === 10) return L(2, 5, m(10), ['Best', 'Weaker']);
  }
  return { rows: keys.length, cols: 1, cells: [...keys], kind: 'ladder' };
}

// ───────────── fixture full-hand adapter (subset of §4.4.2) ─────────────
interface Built { adapter: TreeAdapter; derive: DeriveApi; cardModel: CardModel | null }

function actionViews(raw: FullHandFile['nodes'][string], file: FullHandFile, street: Street): ActionView[] {
  const raises = raw.actions.filter((a) => ['open', 'raise', '3bet', '4bet', 'iso'].includes(a.kind)).length;
  const views = raw.actions.map((a, srcIdx): ActionView => {
    const fam = familyOfKind(a.kind);
    const potPct = (() => { const mm = /\((\d+(?:\.\d+)?)% pot\)/.exec(a.label); return mm ? Number(mm[1]) : null; })();
    let key = a.kind, token: string, short: string;
    switch (a.kind) {
      case 'fold': token = 'f'; short = 'F'; break;
      case 'check': token = 'x'; short = 'X'; break;
      case 'call': token = 'c'; short = 'C'; break;
      case 'limp': token = 'l'; short = 'L'; break;
      case 'allin': token = 'a'; short = 'AI'; break;
      case 'bet': key = `bet:${potPct}`; token = `b${potPct}`; short = `B${potPct}`; break;
      case 'draw': {
        const k = Math.round(a.size_bb);
        key = k === 0 ? 'pat' : `d${k}`; token = k === 0 ? 'p' : `d${k}`; short = k === 0 ? 'Pat' : `D${k}`; break;
      }
      default: token = raises > 1 ? `r${a.size_bb}` : 'r'; short = a.kind === '3bet' ? '3B' : a.kind === '4bet' ? '4B' : `R${a.size_bb}`;
    }
    const level = levelOf({ kind: a.kind, sizeBb: a.size_bb, potPct }, { street, facingBet: raw.actions.some((x) => x.kind === 'call') && street !== 'pre' }, 'hu');
    const to = a.to;
    const child = to === -1 ? { state: 'pruned' as const, id: null } : !file.nodes[String(to)] ? { state: 'closed' as const, id: null }
      : file.nodes[String(to)].phase === 'terminal' ? { state: 'terminal' as const, id: String(to) } : { state: 'node' as const, id: String(to) };
    return { key, token, label: a.kind === 'draw' ? (a.size_bb === 0 ? 'Pat' : `Draw ${Math.round(a.size_bb)}`) : a.label, short, family: fam, level, sizeBb: a.size_bb, potPct, srcIdx, child };
  });
  return orderActions(views);
}

export function buildFhFixture(file: FullHandFile, sol: SolutionId, priors: number[] | null, cardModel: CardModel | null): Built {
  const game = sol.game;
  const preRows: RowInfo[] = file.pre_classes.map((c, i) => ({ key: c.slug, label: c.label, short: SHORT[game]?.[i] ?? c.slug, space: 'pre', kind: kindOf(game, c.slug) }));
  const postLabels = POST[game] ?? file.post_classes.map((c) => c.label);
  const postRows: RowInfo[] = file.post_classes.map((_, i) => ({ key: `m${i}`, label: postLabels[i] ?? `tier ${i}`, short: postShort(postLabels[i] ?? `t${i}`), space: 'post' }));
  // streets + parents by BFS
  const isDraw = (id: string) => { const n = file.nodes[id]; return !!n && n.actions.length > 0 && n.actions.every((a) => a.kind === 'draw'); };
  const drawsDone = new Map<string, number>(), parent = new Map<string, { parentId: string; actionIdx: number }>();
  const root = String(file.root);
  drawsDone.set(root, 0);
  const queue = [root];
  while (queue.length) {
    const id = queue.shift() as string;
    const n = file.nodes[id];
    if (!n) continue;
    n.actions.forEach((a, ai) => {
      const c = String(a.to);
      if (a.to < 0 || !file.nodes[c] || drawsDone.has(c)) return;
      drawsDone.set(c, (drawsDone.get(id) ?? 0) + (isDraw(id) && !isDraw(c) ? 1 : 0));
      parent.set(c, { parentId: id, actionIdx: ai });
      queue.push(c);
    });
  }
  const streetOf = (id: string): Street => {
    const d = drawsDone.get(id) ?? 0;
    return (isDraw(id) ? `draw${d + 1}` : d === 0 ? 'pre' : `bet${d}`) as Street;
  };
  const memo = new Map<string, NodeView>();
  const node = (id: string): NodeView | null => {
    const hit = memo.get(id);
    if (hit) return hit;
    const raw = file.nodes[id];
    if (!raw) return null;
    const street = streetOf(id);
    const actions = actionViews(raw, file, street);
    const rows = raw.space === 'post' ? postRows : preRows;
    const strategy = raw.strategy.map((row) => actions.map((a) => row[a.srcIdx] ?? 0));
    const rowStatus = rows.map((_, i) => (raw.space === 'pre' && priors?.[i] === 0 ? 'impossible' : Math.max(...(raw.strategy[i] ?? [0])) <= 0.005 ? 'off' : 'on') as NodeView['rowStatus'][number]);
    const ev = raw.ev ? raw.ev.map((row, i) => actions.map((a) => (rowStatus[i] === 'off' ? NaN : row[a.srcIdx] ?? NaN))) : null;
    const kind: NodeView['kind'] = raw.phase === 'terminal' || actions.length === 0 ? 'terminal' : isDraw(id) ? 'draw' : 'bet';
    const call = raw.actions.find((a) => a.kind === 'call');
    const v: NodeView = {
      id, street, kind, actor: { seat: raw.player, label: raw.player === 0 ? 'LP' : 'BB' }, potBb: raw.pot_bb,
      toCallBb: call ? null : 0, rows, actions, strategy, ev, rowStatus, notes: [], forced: actions.length === 1,
    };
    memo.set(id, v);
    return v;
  };
  const children = (id: string) => (node(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.state === 'node' ? a.child.id : null }));
  const resolve = (tokens: string[]) => {
    const path: PathStep[] = [];
    let cur = root, consumed = 0;
    for (const t of tokens) {
      const n = node(cur);
      if (!n) break;
      let ai = n.actions.findIndex((a) => a.token === t);
      if (ai < 0 && /^r/.test(t)) ai = n.actions.findIndex((a) => a.token.startsWith('r'));
      if (ai < 0) break;
      const a = n.actions[ai];
      path.push({ nodeId: cur, actionIdx: ai, token: a.token });
      consumed++;
      if (a.child.state !== 'node' || !a.child.id) break;
      cur = a.child.id;
    }
    return { path, nodeId: cur, consumed, status: consumed === tokens.length ? 'ok' as const : 'partial' as const };
  };
  const adapter: TreeAdapter = {
    sol, key: `${sol.family}:${game}:${sol.fmt}:${sol.depth}:${sol.src ?? 'full'}`, file: `fullhand_${game}_${sol.fmt}_${sol.depth}bb.json`, rootId: root,
    seats: [{ idx: 0, label: 'LP', stackBb: sol.depth }, { idx: 1, label: 'BB', stackBb: sol.depth }],
    rowsFor: (sp) => (sp === 'pre' ? preRows : postRows),
    priors: () => priors,
    node, children, parentOf: (id) => parent.get(id) ?? null, resolve, tokensOf: (p) => p.map((x) => x.token),
    certificates: [],
    capabilities: {
      ev: true, priors: priors ? 'file' : 'none', postModel: !!cardModel, equity: cardModel ? 'both' : 'research',
      views: ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'all', 'eq', 'eqr', 'imp', 'rng', 'diff'], tabs: ['strategy', 'ranges', 'breakdown', 'reports'],
      reports: ['pots'], grading: 'ev', oppDrawSelector: 'full',
    },
    cardModel,
  };
  return { adapter, derive: fixtureDerive(adapter, cardModel), cardModel };
}

function fixtureDerive(adapter: TreeAdapter, cm: CardModel | null): DeriveApi {
  const game = adapter.sol.game;
  const reachAlong = (path: PathStep[], seat: number) => {
    const pri = adapter.priors();
    const pre = new Float64Array(adapter.rowsFor('pre').length).map((_, i) => pri?.[i] ?? 1);
    let post: Float64Array | null = null;
    let model = false;
    for (const st of path) {
      const n = adapter.node(st.nodeId);
      if (!n || n.actor?.seat !== seat) continue;
      if (n.rows[0]?.space === 'post') {
        if (post) for (let t = 0; t < post.length; t++) post[t] *= n.strategy[t]?.[st.actionIdx] ?? 0;
        continue;
      }
      for (let c = 0; c < pre.length; c++) pre[c] *= n.strategy[c]?.[st.actionIdx] ?? 0;
      const k = drawCount(n.actions[st.actionIdx]?.key ?? '');
      if (n.kind === 'draw' && k != null && cm) {
        post = new Float64Array(adapter.rowsFor('post').length);
        for (let c = 0; c < pre.length; c++) {
          for (const { b, w } of classBuckets(game, c, cm)) {
            const T = cm.transition.t[b]?.[k] ?? [];
            for (let t = 0; t < post.length; t++) post[t] += pre[c] * w * (T[t] ?? 0);
          }
        }
        model = true;
      }
    }
    return { pre, post, model };
  };
  const nodeAt = (path: PathStep[]) => {
    if (!path.length) return adapter.node(adapter.rootId);
    const last = path[path.length - 1];
    const a = adapter.node(last.nodeId)?.actions[last.actionIdx];
    return a?.child.id ? adapter.node(a.child.id) : null;
  };
  const offPath = (path: PathStep[]): OffPathClass => {
    const n = nodeAt(path);
    if (!n || n.kind === 'terminal') return 'on';
    if (!n.rowStatus.some((s) => s === 'on')) return 'A';
    const opp = n.actor?.seat === 0 ? 1 : 0;
    const r = reachAlong(path, opp);
    const arr = r.post ?? r.pre;
    const tot = arr ? arr.reduce((a, b) => a + b, 0) : 1;
    if (tot > 1e-9) return 'on';
    const allZero = n.rows.every((_, i) => !isOn(n, i) || n.ev?.[i]?.every((x) => !Number.isFinite(x) || x === 0));
    return allZero ? 'C' : 'B';
  };
  const oppDrawProbs = (path: PathStep[]) => {
    const n = nodeAt(path);
    const out: ReturnType<DeriveApi['oppDrawProbs']> = [];
    if (!n) return out;
    for (const seat of [0, 1]) {
      if (seat === n.actor?.seat && n.kind === 'draw') continue;
      for (let i = path.length - 1; i >= 0; i--) {
        const dn = adapter.node(path[i].nodeId);
        if (!dn || dn.kind !== 'draw' || dn.actor?.seat !== seat) continue;
        const r = reachAlong(path.slice(0, i), seat).pre;
        const mix = mixOf(dn, r);
        out.push({ seat, probs: [0, 1, 2, 3].map((k) => { const ai = dn.actions.findIndex((a) => drawCount(a.key) === k); return ai < 0 ? null : mix[ai]; }), current: (drawCount(dn.actions[path[i].actionIdx].key) ?? null) as 0 | 1 | 2 | 3 | null, partial: false });
        break;
      }
    }
    return out;
  };
  const info = (path: PathStep[]): NodeInfo => {
    const n = nodeAt(path) as NodeView;
    const drawHistory = [0, 1].map((seat) => ({
      seat, label: seat === 0 ? 'LP' : 'BB',
      draws: path.filter((st) => adapter.node(st.nodeId)?.actor?.seat === seat && adapter.node(st.nodeId)?.kind === 'draw').map((st) => drawCount(adapter.node(st.nodeId)!.actions[st.actionIdx].key) ?? 0),
    }));
    return {
      node: n, offPath: offPath(path), actorLabel: n?.actor?.label ?? '', position: n?.actor?.seat === 0 ? 'IP' : 'OOP', potBb: n?.potBb ?? null,
      toCallBb: n?.toCallBb ?? null, potOdds: null, effStackBb: adapter.sol.depth, drawHistory,
      reachBySeat: [0, 1].map((seat) => {
        const r = reachAlong(path, seat);
        const arr = r.post ?? r.pre;
        return { seat, label: seat === 0 ? 'LP' : 'BB', reach: arr ? arr.reduce((a, b) => a + b, 0) : 1, model: r.model };
      }),
      anteNote: adapter.sol.fmt === 'mtt',
    };
  };
  return {
    reachAlong, offPath,
    mix: (id, r) => mixOf(adapter.node(id) as NodeView, r),
    actionEv: (id, r) => actionEvOf(adapter.node(id) as NodeView, r),
    nodeEv: (id, r) => nodeEvOf(adapter.node(id) as NodeView, r),
    oppDrawProbs, matchup: () => [], info,
  };
}

// ───────────── fixture multiway node (archie 6-max: impossible pre1 vs fallback rows, S9) ─────────────
export function buildMwFixture(file: SixMaxFile, sol: SolutionId, nodeId: string): Built {
  const game = sol.game;
  const pri = file.classes.map((c) => file.class_weights[c.slug] ?? 0);
  const rows: RowInfo[] = file.classes.map((c, i) => ({ key: c.slug, label: c.label, short: SHORT[game]?.[i] ?? c.slug, space: 'pre' }));
  const raw = file.tree[nodeId];
  const aggSizes = raw.actions.filter((a) => a.kind === 'raise').map((a) => a.size_bb);
  const actions = orderActions(raw.actions.map((a, srcIdx): ActionView => {
    const fam = familyOfKind(a.kind);
    const key = a.kind === 'raise' ? `raise:${a.size_bb}` : a.kind;
    return {
      key, token: a.kind === 'fold' ? 'f' : a.kind === 'call' ? 'c' : a.kind === 'check' ? 'x' : a.kind === 'allin' ? 'a' : `r${a.size_bb}`,
      label: a.kind === 'fold' ? 'Fold' : a.kind === 'call' ? `Call ${a.size_bb}` : a.kind === 'allin' ? `All-in ${a.size_bb}` : `Raise to ${a.size_bb}bb`,
      short: a.kind === 'fold' ? 'F' : a.kind === 'call' ? 'C' : a.kind === 'allin' ? 'AI' : `R${a.size_bb}`,
      family: fam, level: levelOf({ kind: a.kind, sizeBb: a.size_bb, potPct: null }, { street: 'pre', aggSizes }, 'mw'),
      sizeBb: a.size_bb, potPct: null, srcIdx, child: { state: a.to && file.tree[a.to] ? 'node' : 'pruned', id: a.to && file.tree[a.to] ? a.to : null },
    };
  }));
  const unv = new Set(raw.unvisited ?? []);
  const rowStatus = rows.map((_, i) => (pri[i] === 0 ? 'impossible' : unv.has(i) ? 'fallback' : Math.max(...raw.strategy[i]) <= 0.005 ? 'off' : 'on') as NodeView['rowStatus'][number]);
  const n: NodeView = {
    id: nodeId, street: 'pre', kind: 'bet', actor: { seat: raw.seat, label: file.positions[raw.seat] }, potBb: null, toCallBb: null, rows, actions,
    strategy: raw.strategy.map((r) => actions.map((a) => r[a.srcIdx] ?? 0)), ev: null, rowStatus, notes: ['raw-tree-not-purified'],
  };
  const adapter: TreeAdapter = {
    sol, key: `mw:${game}:${sol.fmt}:${sol.depth}:${sol.seats}`, file: `sixmax_${game}_${sol.seats}max_${sol.fmt}_${sol.depth}bb.json`, rootId: nodeId,
    seats: file.positions.map((p, idx) => ({ idx, label: p, stackBb: file.depth_bb })),
    rowsFor: () => rows, priors: () => pri, node: (id) => (id === nodeId ? n : null), children: () => n.actions.map((a) => ({ action: a, childId: a.child.id })),
    parentOf: () => null, resolve: () => ({ path: [], nodeId, consumed: 0, status: 'ok' }), tokensOf: () => [], certificates: [],
    capabilities: { ev: false, priors: 'file', postModel: false, equity: 'none', views: ['s', 'rng', 'diff'], tabs: ['strategy', 'ranges', 'breakdown', 'reports'], reports: ['positions'], grading: 'freq', oppDrawSelector: 'none' },
  };
  const reach = new Float64Array(pri);
  const derive: DeriveApi = {
    reachAlong: () => ({ pre: reach, post: null, model: false }), offPath: () => 'on', mix: () => mixOf(n, reach), actionEv: () => n.actions.map(() => null),
    nodeEv: () => null, oppDrawProbs: () => [], matchup: () => [],
    info: () => ({ node: n, offPath: 'on', actorLabel: n.actor?.label ?? '', position: null, potBb: n.potBb, toCallBb: null, potOdds: null, effStackBb: file.depth_bb, drawHistory: [], reachBySeat: [], anteNote: false }),
  };
  return { adapter, derive, cardModel: null };
}

// ───────────── loader: real adapters first, fixture fallback ─────────────
const CARD_MODEL_FILE: Partial<Record<GameSlug, string>> = { deuce: 'card_model.json', a5: 'a5_card_model.json', high: 'high_card_model.json', archie: 'archie_card_model.json', badeucy: 'badeucy_card_model.json', badacey: 'badacey_card_model.json' };
const PREFIX: Partial<Record<GameSlug, string>> = { deuce: '', a5: 'a5_', high: 'high_', archie: 'archie_', badeucy: 'badeucy_', badacey: 'badacey_' };

export async function loadFixture(sol: SolutionId, mwNode?: string): Promise<Built & { real: boolean }> {
  try {
    const adapter = await loadAdapter(sol);
    const cm = sol.family === 'mw' ? null : await fetchJson<CardModel>(CARD_MODEL_FILE[sol.game] ?? 'card_model.json').catch(() => null);
    return { adapter, derive: createDerive(adapter, cm), cardModel: cm, real: true };
  } catch (e) {
    if (!(e instanceof Error) || !/NotImplemented/.test(e.message)) console.warn('[read fixtures] real adapter failed, using the fixture adapter', e);
  }
  if (sol.family === 'mw') {
    const file = await fetchJson<SixMaxFile>(`sixmax_${sol.game}_${sol.seats}max_${sol.fmt}_${sol.depth}bb.json`);
    return { ...buildMwFixture(file, sol, mwNode ?? file.tree_root), real: false };
  }
  const [file, pre, cm] = await Promise.all([
    fetchJson<FullHandFile>(`fullhand_${sol.game}_${sol.fmt}_${sol.depth}bb.json`),
    fetchJson<{ classes: { slug: string }[]; class_weights: Record<string, number> }>(`${PREFIX[sol.game] ?? ''}${sol.fmt}_${sol.depth}bb.json`).catch(() => null),
    fetchJson<CardModel>(CARD_MODEL_FILE[sol.game] ?? 'card_model.json').catch(() => null),
  ]);
  const priors = pre ? file.pre_classes.map((c) => pre.class_weights[c.slug] ?? 0) : null;
  return { ...buildFhFixture(file, sol, priors, cm), real: false };
}
