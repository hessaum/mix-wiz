// WP3 tests for the pure reading helpers: filter grammar and pass weights, equity / Improve % / EQR, tile models,
// card grouping, exact-hand helpers and the blockers table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActionView, CardModel, NodeView, RowInfo } from '@contracts';
import { effectiveHideOff, hideOffDefault, isNarrowing, parseFilter, passWeights, serializeFilter } from './filters.ts';
import { classBuckets, committedHu, defaultImpTarget, drawCount, drawMixAhead, drawMixLabel, impAtOrBetter, impTargetLabel, lastDrawOnPath, researchEquity, rowEqr, rowImprove, tierEquity } from './equity.ts';
import { tileModels } from './tiles.ts';
import { cardGroups, gameRankOrder, groupMix, rankLabel } from './cardGroups.ts';
import { blockerTierOf, colexOf, parseHand, preByteToClass } from './hand.ts';
import { blockerGroups, blockerRows } from './blockers.ts';

const act = (key: string, family: ActionView['family'], level = 0): ActionView => ({
  key, token: key, label: key, short: key, family, level, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null },
});
const row = (key: string, kind?: RowInfo['kind'], space: RowInfo['space'] = 'pre'): RowInfo => ({ key, label: key, short: key, space, kind });
function node(p: Partial<NodeView> & Pick<NodeView, 'rows' | 'actions' | 'strategy'>): NodeView {
  return { id: 'n', street: 'draw1', kind: 'draw', actor: { seat: 0, label: 'LP' }, potBb: 5.5, toCallBb: 0, ev: null, rowStatus: p.rows.map(() => 'on'), notes: [], ...p };
}
const N = node({
  rows: [row('pat8', 'made'), row('pat9', 'made'), row('draw1_8', 'draw'), row('draw3_plus', 'trash')],
  actions: [act('pat', 'draw'), act('d1', 'draw', 1), act('d3', 'draw', 3)],
  strategy: [[1, 0, 0], [0.6, 0.4, 0], [0.2, 0.8, 0], [0, 0, 1]],
  ev: [[3, 1, -1], [2, 1.99, -1], [0.5, 0.6, -1], [NaN, NaN, -0.5]],
});

// ───────────── filters ─────────────
test('filter grammar round-trips (incl. Pattern, exclude, hide/show off, fallback, within)', () => {
  const s = 'cls:pat8+pat9;xcls:draw3_plus;kind:draw+made;act:d1;mixed;close:0.1;keys:7.5;pat:7532x;patx;hideoff;fallback;within';
  const f = parseFilter(s);
  assert.deepEqual(f.classes, ['pat8', 'pat9']);
  assert.deepEqual(f.exclude, ['draw3_plus']);
  assert.deepEqual(f.keyRanks, [7, 5]);
  assert.equal(f.pattern, '7532x');
  assert.equal(f.patternExclude, true);
  assert.equal(f.hideOff, true);
  assert.equal(f.scaling, 'full');
  assert.equal(serializeFilter(f), s);
  assert.equal(serializeFilter(parseFilter('showoff'))?.includes('showoff'), true);
  assert.equal(serializeFilter({}), undefined);
  assert.equal(isNarrowing(parseFilter('hideoff;within')), false);
  assert.equal(isNarrowing(parseFilter('mixed')), true);
  assert.deepEqual(parseFilter('bogus;cls:a'), { classes: ['a'] }, 'unknown tokens are dropped');
});

test('hide off-path defaults on when more than half of the rows are off', () => {
  const off = { rowStatus: ['on', 'off', 'off', 'impossible'] as NodeView['rowStatus'] };
  assert.equal(hideOffDefault(off), true);
  assert.equal(hideOffDefault({ rowStatus: ['on', 'off'] }), false);
  assert.equal(effectiveHideOff({ hideOff: false }, off), false);
});

test('pass weights: classes, kinds, mixed, close EV, action share, key-card and pattern shares', () => {
  assert.deepEqual(passWeights(N, parseFilter('cls:pat8+pat9')), [1, 1, 0, 0]);
  assert.deepEqual(passWeights(N, parseFilter('xcls:pat8')), [0, 1, 1, 1]);
  assert.deepEqual(passWeights(N, parseFilter('kind:draw')), [0, 0, 1, 0]);
  assert.deepEqual(passWeights(N, parseFilter('mixed')), [0, 1, 1, 0]);
  assert.deepEqual(passWeights(N, parseFilter('close:0.05')), [0, 1, 0, 0]);
  assert.deepEqual(passWeights(N, parseFilter('act:d1')), [0, 0.4, 0.8, 0]);
  assert.deepEqual(passWeights(N, parseFilter('keys:7'), { keyShare: [0.5, 0.25, 1, 0] }), [0.5, 0.25, 1, 0]);
  assert.deepEqual(passWeights(N, parseFilter('pat:7xxxx;patx'), { matchShare: [1, 0.25, 0, 0] }), [0, 0.75, 1, 1]);
});

// ───────────── equity ─────────────
const CM: CardModel = {
  pre_prior: [0.5, 0.5],
  transition: { t: [[[1, 0, 0], [0.2, 0.5, 0.3]], [[0, 1, 0], [0.1, 0.3, 0.6]]] },
  equity: { share: [[0.5, 0.9, 1], [0.1, 0.5, 0.9], [0, 0.1, 0.5]] },
} as unknown as CardModel;

test('tier equity vs an opponent post distribution; research equity by opponent draw', () => {
  const eq = tierEquity(CM, [0, 1, 1]) as number[];
  assert.deepEqual(eq.map((x) => Number(x.toFixed(3))), [0.95, 0.7, 0.3]);
  assert.equal(tierEquity(CM, [0, 0, 0]), null);
  const research = { samples: 1, table: { pat8: { '1': { pat: 0.6, draw1: 0.7, draw2: 0.8, draw3: 0.9 } } } };
  assert.deepEqual(researchEquity([row('pat8'), row('x')], research, 2), [0.8, null]);
  // No known draw and no mix: no single number (an equal-weight mean would assume 25% pat / D1 / D2 / D3).
  assert.deepEqual(researchEquity([row('pat8')], research, null), [null]);
  // Weighted by the opponent's draw distribution: (1·0.6 + 3·0.9) / 4.
  assert.ok(Math.abs((researchEquity([row('pat8')], research, null, [1, 0, 0, 3])[0] as number) - 0.825) < 1e-12);
  assert.deepEqual(researchEquity([row('pat8')], research, 1, [1, 0, 0, 3]), [0.7]);
  assert.deepEqual(researchEquity([row('pat8')], research, null, [0, 0, 0, 0]), [null]);
  assert.equal(drawMixLabel([0.62, 0.3, 0.08, 0]), '62% pat · 30% D1 · 8% D2');
});

test('drawMixAhead: the opponent\'s next draw mix played forward through betting, weighted by both reaches', () => {
  // root: seat 0 (hero) bets / checks; after a check seat 1 checks behind → seat 1 draw node; after a bet seat 1
  // folds or calls → seat 1 draw node. Two classes per seat.
  const draw1 = node({ id: 'd1', kind: 'draw', actor: { seat: 1, label: 'B' }, rows: [row('a'), row('b')], actions: [act('pat', 'draw'), act('d2', 'draw', 2)], strategy: [[1, 0], [0, 1]] });
  const root = node({ id: 'r', kind: 'bet', actor: { seat: 0, label: 'A' }, rows: [row('a'), row('b')], actions: [act('bet', 'aggressive'), act('check', 'passive')], strategy: [[1, 0], [0, 1]] });
  const vsBet = node({ id: 'vb', kind: 'bet', actor: { seat: 1, label: 'B' }, rows: [row('a'), row('b')], actions: [act('call', 'passive'), act('fold', 'fold')], strategy: [[1, 0], [0, 1]] });
  const vsCheck = node({ id: 'vc', kind: 'bet', actor: { seat: 1, label: 'B' }, rows: [row('a'), row('b')], actions: [act('check', 'passive')], strategy: [[1], [1]] });
  const nodes: Record<string, NodeView> = { r: root, vb: vsBet, vc: vsCheck, d1: draw1 };
  const kids: Record<string, { action: { key: string }; childId: string | null }[]> = {
    r: [{ action: { key: 'bet' }, childId: 'vb' }, { action: { key: 'check' }, childId: 'vc' }],
    vb: [{ action: { key: 'call' }, childId: 'd1' }, { action: { key: 'fold' }, childId: null }],
    vc: [{ action: { key: 'check' }, childId: 'd1' }],
    d1: [],
  };
  const tree = { node: (id: string) => nodes[id] ?? null, children: (id: string) => kids[id] ?? [] };
  // Hero always checks (reach on class b only): opponent reaches its draw with both classes → 50% pat / 50% D2.
  const m1 = drawMixAhead(tree, 'r', 1, { 0: [0, 1], 1: [1, 1] })!;
  assert.deepEqual(m1.map((x) => Number(x.toFixed(6))), [0.5, 0, 0.5, 0]);
  // Hero always bets: the opponent's class b folds → only class a (pat) reaches the draw.
  assert.deepEqual(drawMixAhead(tree, 'r', 1, { 0: [1, 0], 1: [1, 1] }), [1, 0, 0, 0]);
  // Opponent reach skewed 3:1 toward b, hero 50/50: bet → a calls (w .5 · 1), check → a and b (w .5 · 4).
  const m3 = drawMixAhead(tree, 'r', 1, { 0: [1, 1], 1: [1, 3] })!;
  assert.ok(Math.abs(m3[0] - (0.5 * 1 + 0.5 * 1) / (0.5 * 1 + 0.5 * 4)) < 1e-12);
  // A seat that never draws → null; the walk also reads the last draw on a path.
  assert.equal(drawMixAhead(tree, 'r', 0, { 0: [1, 1], 1: [1, 1] }), null);
  assert.equal(lastDrawOnPath(tree, [{ nodeId: 'r', actionIdx: 1 }, { nodeId: 'vc', actionIdx: 0 }, { nodeId: 'd1', actionIdx: 1 }], 1), 2);
  assert.equal(lastDrawOnPath(tree, [{ nodeId: 'r', actionIdx: 1 }], 1), null);
});

test('Improve %: σ-weighted P(final tier ≤ target); single-draw filter', () => {
  const n = node({ rows: [row('a'), row('b')], actions: [act('pat', 'draw'), act('d1', 'draw', 1)], strategy: [[0.5, 0.5], [0, 1]] });
  const v = rowImprove('a5', n, CM, 0, null);
  assert.ok(Math.abs((v[0] as number) - (0.5 * 1 + 0.5 * 0.2)) < 1e-12);
  assert.ok(Math.abs((v[1] as number) - 0.1) < 1e-12);
  assert.ok(Math.abs((rowImprove('a5', n, CM, 1, 1)[0] as number) - 0.7) < 1e-12);
  assert.equal(drawCount('pat'), 0);
  assert.equal(drawCount('d3'), 3);
  assert.equal(drawCount('bet:50'), null);
  assert.deepEqual(classBuckets('a5', 1, CM), [{ b: 1, w: 1 }]);
});

test('default Improve % targets and EQR', () => {
  const deucePost = ['wheel (7-5-4-3-2)', '7-low', 'smooth 8', 'rough 8 (8-7)', '9-low'].map((l, i) => ({ ...row(`m${i}`, undefined, 'post'), label: l }));
  assert.equal(defaultImpTarget('deuce', deucePost), 'm3');
  assert.equal(committedHu(5.5, 0, 0), 2.75);
  assert.equal(committedHu(7, 0, 1.5), 2.75);
  const eqr = rowEqr([1, null], [0.5, 0.5], 2.75, 5.5);
  assert.ok(Math.abs((eqr[0] as number) - (3.75 / 2.75)) < 1e-12);
  assert.equal(eqr[1], null);
});

test('Improve % on the 2-D post grids: product order and per-game defaults (archie 6-low, split games 8-low badugi)', () => {
  const postRows = (n: number) => Array.from({ length: n }, (_, i) => ({ ...row(`m${i}`, undefined, 'post'), label: `t${i}` }));
  assert.equal(defaultImpTarget('archie', postRows(15)), 'm9');
  assert.equal(defaultImpTarget('badeucy', postRows(20)), 'm5');
  assert.equal(defaultImpTarget('badacey', postRows(20)), 'm9');
  assert.equal(defaultImpTarget('high', postRows(10)), 'm6');
  assert.equal(defaultImpTarget('a5', postRows(10)), 'm3');
  // archie m9 = 6-low / no high → every tier with a wheel or 6-low, any high (10 of 15), never "no low"
  const ar = impAtOrBetter('archie', 9, 15);
  assert.deepEqual(ar.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(impTargetLabel('archie', 9, 'x'), '6-low or better (any high)');
  // badeucy m5 = 8-low / badugi (8+) → 7-low or 8-low AND a badugi (≤7 or 8+): m0 m1 m4 m5 only
  const bd = impAtOrBetter('badeucy', 5, 20);
  assert.deepEqual(bd.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 1, 4, 5]);
  assert.equal(impTargetLabel('badeucy', 5, 'x'), '8-low or better with a badugi');
  // badacey m9 = 8-low / badugi (8+) → 6-, 7-, 8-low with a badugi
  assert.deepEqual(impAtOrBetter('badacey', 9, 20).map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 1, 4, 5, 8, 9]);
  // 1-D ladders keep the index prefix
  assert.deepEqual(impAtOrBetter('deuce', 3, 10).filter(Boolean).length, 4);
  assert.equal(impTargetLabel('deuce', 3, 'rough 8 (8-7)'), 'rough 8 (8-7) or better');
  // rowImprove on a grid sums the product-order set, not the index prefix
  const T = Array.from({ length: 15 }, (_, t) => (t === 6 ? 0.5 : t === 10 ? 0.5 : 0)); // 6-low/trips + no low/straight+
  const cm = { ...CM, pre_prior: [1], transition: { t: [[T, T, T, T]] } } as unknown as CardModel;
  const n = node({ rows: [row('a')], actions: [act('pat', 'draw')], strategy: [[1]] });
  assert.ok(Math.abs((rowImprove('archie', n, cm, 9, null)[0] as number) - 0.5) < 1e-12);
});

// ───────────── tiles ─────────────
test('tile models: By reach / Uniform / Relative heights, EV text, row status precedence', () => {
  const n = { ...N, rowStatus: ['on', 'on', 'off', 'impossible'] as NodeView['rowStatus'] };
  const reach = [0.1, 0.2, 0, 0];
  const base = { node: n, reach, view: 'sev' as const, evUnit: 'bb' as const, potBb: 5.5, offPath: 'on' as const };
  const rh = tileModels({ ...base, scale: 'rh' });
  assert.equal(rh[0].h, 0.5);
  assert.equal(rh[1].h, 1);
  assert.equal(rh[0].metric, '+3.00');
  assert.equal(rh[2].status, 'off');
  assert.equal(rh[3].status, 'impossible');
  assert.deepEqual(tileModels({ ...base, scale: 'fh' }).slice(0, 2).map((t) => t.h), [1, 1]);
  const nm = tileModels({ ...base, scale: 'nm' });
  assert.equal(nm[0].reachText, '33.3%');
  const cmp = tileModels({ ...base, scale: 'fh', view: 'cmp', cmp: ['pat', 'd1'] });
  assert.equal(cmp[0].metric, '+2.00');
  assert.equal(cmp[0].heat?.kind, 'div');
  const hidden = tileModels({ ...base, scale: 'fh', offPath: 'A' });
  assert.equal(hidden[0].metric, '—', 'class-A nodes show no EV');
  const all = tileModels({ ...base, scale: 'fh', view: 'all' });
  assert.equal(all[0].all?.find((x) => x.best)?.idx, 0);
});

// ───────────── card groups ─────────────
test('card grouping: game rank order, top / top-2 shares and the reach-weighted mix', () => {
  assert.deepEqual(gameRankOrder('a5').slice(0, 3), [12, 0, 1]);
  assert.deepEqual(gameRankOrder('deuce').slice(0, 2), [0, 1]);
  assert.equal(rankLabel(8), '10');
  const C = 2;
  const data = new Float32Array(13 * 13 * C);
  data[((5 * 13) + 3) * C + 0] = 0.5; // 7-5, class 0
  data[((5 * 13) + 4) * C + 0] = 0.5; // 7-6, class 0
  data[((6 * 13) + 4) * C + 1] = 1; // 8-6, class 1
  const top = cardGroups('deuce', data, C, 'top');
  assert.deepEqual(top.map((g) => g.label), ['7-high', '8-high']);
  assert.deepEqual(top[0].share, [1, 0]);
  const top2 = cardGroups('deuce', data, C, 'top2');
  assert.deepEqual(top2.map((g) => g.label), ['7-6', '7-5', '8-6']);
  const mix = groupMix(top2[0], [0.2, 0.8], [[1, 0], [0, 1]], [true, true], 2);
  assert.deepEqual(mix.mix, [1, 0]);
  assert.ok(Math.abs(mix.reach - 0.1) < 1e-12);
});

// ───────────── exact hand ─────────────
test('exact hand: parse, colex index, deuce bucket map, blocker tier (§0.3 vectors)', () => {
  assert.deepEqual(parseHand('9s7d5c4h2c'), ['9s', '7d', '5c', '4h', '2c']);
  assert.deepEqual(parseHand('9♠ 7♦ 5♣ 4♥ 2♣'), ['9s', '7d', '5c', '4h', '2c']);
  assert.deepEqual(parseHand('10s9d8c7h6s'), ['Ts', '9d', '8c', '7h', '6s']);
  assert.equal(parseHand('9s9s5c4h2c'), null);
  assert.equal(parseHand('9s7d5c4h'), null);
  assert.equal(colexOf(['2c', '2d', '2h', '2s', '3c']), 0);
  assert.equal(colexOf(['Ks', 'Ac', 'Ad', 'Ah', 'As']), 2598959);
  assert.equal(preByteToClass('deuce', 12), 10);
  assert.equal(preByteToClass('a5', 7), 7);
  assert.equal(blockerTierOf('deuce', ['9s', '7d', '5c', '4h', '2c'])?.tier, 4);
  assert.equal(blockerTierOf('high', ['As', 'Kd', 'Qh', 'Js', 'Tc'])?.tier, 4);
  assert.equal(blockerTierOf('a5', ['Kc', '4d', '3h', '2s', 'Ac'])?.tier, 4);
  assert.equal(blockerTierOf('badugi', ['Kc', '4d', '3h', '2s']), null);
});

// ───────────── blockers ─────────────
test('blockers: groups, Δ reach (pp), Δ mix and the "Your hand" row on top', () => {
  assert.deepEqual(blockerGroups(N.rows).map((g) => g.key), ['made', 'draw', 'trash']);
  const post = [0, 1, 2, 3, 4].map((i) => row(`m${i}`, undefined, 'post'));
  // games without a split: per-class Δ for the top 4 classes by reach (display order)
  assert.deepEqual(blockerGroups(post).map((g) => g.key), ['row:m0', 'row:m1', 'row:m2', 'row:m3']);
  assert.deepEqual(blockerGroups(post, [0.1, 0, 0.3, 0.2, 0.4]).map((g) => g.key), ['row:m0', 'row:m2', 'row:m3', 'row:m4']);
  const next = node({ kind: 'bet', rows: N.rows, actions: [act('bet', 'aggressive', 1), act('check', 'passive')], strategy: [[1, 0], [1, 0], [0, 1], [0, 1]] });
  const reach = [0.25, 0.25, 0.25, 0.25];
  // card 0 removes made hands; card 1 neutral; hero row (last) removes draws
  const out = [0.15, 0.15, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.1, 0.25];
  const rows = blockerRows(next, reach, out, ['7', '8'], true);
  assert.equal(rows[0].hero, true);
  assert.equal(rows[0].label, 'Your hand');
  assert.equal(rows[0].index, 'removes draws');
  assert.equal(rows[1].index, 'removes value');
  assert.ok(rows[1].dMix[0] < 0, 'fewer made hands → fewer bets');
  assert.equal(rows[2].index, 'neutral');
  assert.ok(Math.abs(rows[2].dGroup[0]) < 1e-9);
});

test('Card matrix lives in the URL (w=c): on reads q.mode, the toggle writes c / the previous Matrix·Table mode', async () => {
  const { cardMatrixOn, cardMatrixToggle } = await import('./studyCtx.ts');
  const ctxOf = (mode: 'm' | 't' | 'c' | null) => ({ q: { mode } }) as unknown as Parameters<typeof cardMatrixOn>[0];
  assert.equal(cardMatrixOn(ctxOf('c')), true);
  assert.equal(cardMatrixOn(ctxOf('t')), false);
  assert.equal(cardMatrixOn(null), false);
  assert.equal(cardMatrixToggle('t', 't'), 'c');
  assert.equal(cardMatrixToggle(null, null), 'c');
  assert.equal(cardMatrixToggle('c', 't'), 't');
  assert.equal(cardMatrixToggle('c', null), null);
});
