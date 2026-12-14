// WP3 reading-model tests: aggregates, EV facts, verdicts, breakdown, grouping, view support, compare pair, Lab range
// string, and the S2 numbers (node 1854 of fullhand_deuce_cash_100bb.json) computed from the shipped file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ActionView, NodeView, RowInfo } from '@contracts';
import {
  actionEvOf, breakdownOf, cycleView, defaultCmpPair, fmtCombos, fmtEv, fmtPctSmart, groupActions, labRangeString, mixOf,
  impModelAvailable, nextGrouping, nodeEvOf, representedUnion, rowEvFacts, rowLoss, rowType, snowBreakOf, verdictText, viewSupport, VIEW_ORDER,
} from './model.ts';
import { parseHandDsl } from '../../../domain/handDsl.ts';

const act = (key: string, family: ActionView['family'], level = 0, extra: Partial<ActionView> = {}): ActionView => ({
  key, token: key, label: key[0].toUpperCase() + key.slice(1), short: key.slice(0, 3), family, level, sizeBb: null, potPct: null, srcIdx: 0,
  child: { state: 'node', id: null }, ...extra,
});
const row = (key: string, kind?: RowInfo['kind']): RowInfo => ({ key, label: key, short: key, space: 'pre', kind });

function node(p: Partial<NodeView> & Pick<NodeView, 'rows' | 'actions' | 'strategy'>): NodeView {
  return { id: 'n', street: 'pre', kind: 'bet', actor: { seat: 0, label: 'LP' }, potBb: 1.5, toCallBb: null, ev: null, rowStatus: p.rows.map(() => 'on'), notes: [], ...p };
}

const DRAW = node({
  kind: 'draw', street: 'draw1',
  rows: [row('pat8', 'made'), row('pat9', 'made'), row('draw1_8', 'draw'), row('draw3_plus', 'trash')],
  actions: [act('pat', 'draw'), act('d1', 'draw', 1), act('d3', 'draw', 3)],
  strategy: [[1, 0, 0], [0.6, 0.4, 0], [0.2, 0.8, 0], [0, 0, 1]],
  ev: [[3, 1, -1], [2, 1.99, -1], [0.5, 0.6, -1], [NaN, NaN, -0.5]],
});

test('mix is reach-weighted over on rows; off / impossible rows are excluded', () => {
  const reach = [0.1, 0.1, 0.2, 0.6];
  const m = mixOf(DRAW, reach);
  assert.ok(Math.abs(m[0] - (0.1 + 0.06 + 0.04) / 1) < 1e-12);
  assert.ok(Math.abs(m.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  const off = { ...DRAW, rowStatus: ['on', 'on', 'on', 'impossible'] as NodeView['rowStatus'] };
  const m2 = mixOf(off, reach);
  assert.equal(m2[2], 0);
  // uniform fallback when every on row has zero reach
  assert.deepEqual(mixOf(DRAW, [0, 0, 0, 0]).map((x) => Number(x.toFixed(4))), [0.45, 0.3, 0.25]);
});

test('action EV / node EV and EV facts (best, loss, indifference, type)', () => {
  const reach = [0.25, 0.25, 0.25, 0.25];
  const aev = actionEvOf(DRAW, reach);
  assert.ok(aev[0] != null && aev[2] != null);
  const ne = nodeEvOf(DRAW, reach) as number;
  assert.ok(Number.isFinite(ne));
  const f = rowEvFacts(DRAW, 1);
  assert.equal(f.best, 0);
  assert.ok(f.indifferent, '2.00 vs 1.99 is within 0.05 bb');
  assert.equal(rowType(DRAW, 1), 'indiff');
  assert.equal(rowType(DRAW, 0), 'pure');
  assert.equal(rowType(DRAW, 2), 'mixed');
  assert.ok(Math.abs((rowLoss(DRAW, 0, 1) as number) - 2) < 1e-12);
  assert.equal(rowEvFacts(DRAW, 3).best, 2, 'NaN cells are "—" and never best');
});

test('verdict text replaces the binary verdict', () => {
  assert.equal(verdictText(DRAW.actions, [1, 0, 0]), 'Always Pat');
  assert.equal(verdictText(DRAW.actions, [0.2, 0.8, 0]), 'Mostly D1 80.0% · Pat 20.0%');
});

test('breakdown: share of range, takes action, share of action (+ union)', () => {
  const reach = [0.1, 0.1, 0.2, 0.6];
  const b = breakdownOf(DRAW, reach);
  assert.ok(Math.abs(b.rangePct.reduce((a, x) => a + x, 0) - 1) < 1e-12);
  for (const col of b.represented) { const s = col.reduce((a, x) => a + x, 0); assert.ok(s === 0 || Math.abs(s - 1) < 1e-12); }
  const u = representedUnion(DRAW, reach, [0, 1]);
  assert.ok(Math.abs(u.reduce((a, x) => a + x, 0) - 1) < 1e-12);
  assert.equal(u[3], 0);
});

test('snow / break at draw nodes with a made/draw split', () => {
  const sb = snowBreakOf(DRAW, [0.1, 0.1, 0.2, 0.6]);
  assert.ok(sb);
  assert.ok(Math.abs(sb.snow - 0.2 * 0.2) < 1e-12);
  assert.ok(Math.abs(sb.brk - 0.1 * 0.4) < 1e-12);
  assert.equal(snowBreakOf({ ...DRAW, kind: 'bet' }, null), null);
});

test('grouping cycles All → Grouped → Simple → Graph; draws group Pat / Draw in Simple', () => {
  assert.equal(nextGrouping('all'), 'grouped');
  assert.equal(nextGrouping('graph'), 'all');
  assert.equal(nextGrouping('all', -1), 'graph');
  const simple = groupActions(DRAW.actions, 'simple');
  assert.deepEqual(simple.map((g) => g.members), [[0], [1, 2]]);
});

test('view support: reasons when EV / equity / card model are missing; cycling skips disabled views', () => {
  const caps = { ev: false, equity: 'none' as const, postModel: false, views: [] };
  const sup = viewSupport({ caps, node: { ...DRAW, ev: null }, cardModel: false });
  assert.equal(sup.s, true);
  assert.match(String(sup.sev), /No per-class EV/);
  assert.match(String(sup.imp), /Improve %/);
  assert.match(String(sup.diff), /baseline/);
  assert.equal(cycleView(sup, 's', 1), 'rng');
  assert.equal(cycleView(sup, 'rng', 1), 's');
  assert.equal(cycleView(sup, 's', -1), 'rng');
  const full = viewSupport({ caps: { ev: true, equity: 'both', postModel: true, views: [...VIEW_ORDER] }, node: DRAW, cardModel: true });
  assert.equal(full.imp, true);
  assert.equal(full.eqr, true);
  assert.equal(cycleView(full, 'sev', 1), 'seq');
  // hu/pre and rc draw nodes: no post model, but a card model file → Improve %; research equity on pre classes
  const pre = viewSupport({ caps: { ev: false, equity: 'research', postModel: false, views: ['s', 'seq', 'eq', 'imp', 'rng', 'diff'] }, node: { ...DRAW, ev: null }, cardModel: false, impModel: impModelAvailable({ family: 'hu', game: 'deuce' }, DRAW) });
  assert.equal(pre.imp, true);
  assert.equal(pre.eq, true);
  assert.equal(impModelAvailable({ family: 'rc', game: 'deuce' }, DRAW), true);
  assert.equal(impModelAvailable({ family: 'mw', game: 'deuce' }, DRAW), false);
  assert.equal(impModelAvailable({ family: 'hu', game: 'badugi' }, DRAW), false);
  assert.equal(impModelAvailable({ family: 'td', game: 'deuce' }, { kind: 'draw', street: 'draw1' }), true);
  assert.equal(impModelAvailable({ family: 'td', game: 'deuce' }, { kind: 'draw', street: 'draw2' }), false);
  assert.equal(impModelAvailable({ family: 'td', game: 'badeucy' }, { kind: 'draw', street: 'draw1' }), false);
});

test('default compare pair', () => {
  assert.deepEqual(defaultCmpPair(DRAW, [0.5, 0.3, 0.2]), ['pat', 'd1']);
  const post = { street: 'bet1' as const, kind: 'bet' as const, actions: [act('bet:150', 'aggressive', 3), act('bet:25', 'aggressive', 1), act('check', 'passive')] };
  assert.deepEqual(defaultCmpPair(post, [0.01, 0.11, 0.88]), ['bet:25', 'check']);
  const facing = { street: 'bet1' as const, kind: 'bet' as const, actions: [act('raise', 'aggressive', 2), act('call', 'passive'), act('fold', 'fold')] };
  assert.deepEqual(defaultCmpPair(facing, [0.1, 0.5, 0.4]), ['call', 'fold']);
});

test('Copy as Lab range: largest weight is 1, @ weights, zero rows dropped; handDsl parses it back', () => {
  const rows = [row('pat8'), row('pat9'), row('draw1_8'), row('draw3_plus')];
  const s = labRangeString(rows, [0.21, 0.5, 0.05, 0]);
  assert.equal(s, '#pat8@0.42,#pat9,#draw1_8@0.1');
  const parsed = parseHandDsl(s, 'deuce');
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.error);
  assert.equal(labRangeString(rows, [0, 0, 0, 0]), '');
});

test('formatters: signed EV with U+2212, pot units, smart %, combos', () => {
  assert.equal(fmtEv(3.25), '+3.25');
  assert.equal(fmtEv(-0.2522), '−0.25');
  assert.equal(fmtEv(1.375, 'pot', 5.5), '+25.0%');
  assert.equal(fmtPctSmart(0.0004), '<0.1%');
  assert.equal(fmtPctSmart(1), '100%');
  assert.equal(fmtCombos(0.028), '72.8k');
});

// ───────────── S2 on the shipped file ─────────────
const here = path.dirname(fileURLToPath(import.meta.url));
const ranges = path.resolve(here, '../../../../public/ranges');
interface Raw { phase: string; player: number; space: string; pot_bb: number; actions: { kind: string; label: string; size_bb: number; to: number }[]; strategy: number[][]; ev?: number[][] }
const file = JSON.parse(readFileSync(path.join(ranges, 'fullhand_deuce_cash_100bb.json'), 'utf8')) as { root: number; pre_classes: { slug: string }[]; nodes: Record<string, Raw> };
const pre = JSON.parse(readFileSync(path.join(ranges, 'cash_100bb.json'), 'utf8')) as { class_weights: Record<string, number> };

function viewOf(id: string): NodeView {
  const raw = file.nodes[id];
  const actions = raw.actions.map((a, srcIdx) => act(a.kind === 'draw' ? (a.size_bb === 0 ? 'pat' : `d${Math.round(a.size_bb)}`) : a.kind, a.kind === 'draw' ? 'draw' : a.kind === 'fold' ? 'fold' : a.kind === 'call' || a.kind === 'check' || a.kind === 'limp' ? 'passive' : 'aggressive', 0, { srcIdx }));
  return node({
    id, kind: raw.actions.every((a) => a.kind === 'draw') ? 'draw' : 'bet', street: 'draw1', potBb: raw.pot_bb,
    rows: file.pre_classes.map((c) => row(c.slug, c.slug.startsWith('pat') ? 'made' : c.slug === 'draw3_plus' ? 'trash' : 'draw')),
    actions, strategy: raw.strategy.map((r) => actions.map((a) => r[a.srcIdx] ?? 0)), ev: raw.ev ? raw.ev.map((r) => actions.map((a) => r[a.srcIdx] ?? NaN)) : null,
    rowStatus: raw.strategy.map((r) => (Math.max(...r) <= 0.005 ? 'off' : 'on')),
  });
}

test('S2: node 1854 mix 22.6 / 31.0 / 46.4 and Pat 9 EV +3.80 (best)', () => {
  const root = viewOf(String(file.root));
  const openIdx = file.nodes[String(file.root)].actions.findIndex((a) => a.kind === 'open' || a.kind === 'raise');
  assert.ok(openIdx >= 0);
  const priors = file.pre_classes.map((c) => pre.class_weights[c.slug] ?? 0);
  const reach = priors.map((p, i) => p * (file.nodes[String(file.root)].strategy[i][openIdx] ?? 0));
  const n1854 = viewOf('1854');
  const m = mixOf(n1854, reach).map((x) => Number((x * 100).toFixed(1)));
  assert.deepEqual(m, [22.6, 31, 46.4, 0].slice(0, n1854.actions.length));
  const i = n1854.rows.findIndex((r) => r.key === 'pat9');
  assert.equal(fmtEv(n1854.ev?.[i]?.[0]), '+3.80');
  assert.equal(rowEvFacts(n1854, i).best, 0);
  assert.equal(n1854.strategy[i][0], 1);
  void root;
});
