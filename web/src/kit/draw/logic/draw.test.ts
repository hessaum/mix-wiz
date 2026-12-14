// Unit tests of the draw toolkit's pure logic (WP4; SPEC §7.1). Run: node --test src/kit/draw/logic/draw.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActionView, NodeInfo, NodeView, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { bannerText } from './banner.ts';
import { cardFromId, cardId, colexIndex, combinations, parseHand, rankOrder, sortForGame } from './cards.ts';
import { buildCatchCells, catchProb, catchSummary } from './catchMap.ts';
import { allDiscards, bestIndex, drawLabBlocker } from './discards.ts';
import { atMost, cumulative, defaultTarget, modelHistogram, orBetter, outcomeHistogram } from './drawMakes.ts';
import { cycleCount, drawSituation, rewriteDrawToken } from './draws.ts';
import { pct, signedBb } from './format.ts';
import { coreLabel, coresOf, keepFor } from './keptCores.ts';
import { tierLabel } from './labels.ts';
import { buildMatchup, initialFocus, moveFocus } from './matchup.ts';
import { readSiblings, sensitivitySentence, sentenceLabel } from './sensitivity.ts';
import { equityByTier } from './studyDraw.ts';

// ─── fixtures: a tiny two-player draw tree (BB draws first, LP second, then a BB bet node) ───
const drawAction = (k: number, child: string | null): ActionView => ({
  key: k ? `d${k}` : 'pat', token: k ? `d${k}` : 'p', label: k ? `Draw ${k}` : 'Pat', short: k ? `D${k}` : 'Pat', family: 'draw', level: k,
  sizeBb: null, potPct: null, srcIdx: k, child: { state: child ? 'node' : 'closed', id: child },
});
const betActions = (): ActionView[] => [
  { key: 'bet:75', token: 'b75', label: 'Bet 6.6 (75% pot)', short: 'B75', family: 'aggressive', level: 3, sizeBb: 6.6, potPct: 75, srcIdx: 0, child: { state: 'terminal', id: null } },
  { key: 'check', token: 'x', label: 'Check', short: 'X', family: 'passive', level: 0, sizeBb: null, potPct: null, srcIdx: 1, child: { state: 'terminal', id: null } },
];
const rows = ['pat8', 'pat10', 'draw1_8'].map((key, i) => ({ key, label: ['Pat 8', 'Pat 10', '1-card draw to 8'][i], short: key, space: 'pre' as const }));
// LP's Pat share per class vs BB's count k (rows: pat8, pat10, draw1_8)
const PAT: number[][] = [[1, 0.9, 0], [1, 0.4, 0], [1, 0.6, 0.1], [1, 0.8, 0]];
const nodes = new Map<string, NodeView>();
const node = (id: string, actor: { seat: number; label: string }, actions: ActionView[], strategy: number[][], street: NodeView['street'] = 'draw1'): NodeView => {
  const n: NodeView = { id, street, kind: actions[0].family === 'draw' ? 'draw' : 'bet', actor, potBb: 5.5, toCallBb: 0, rows, actions, strategy, ev: null, rowStatus: rows.map(() => 'on'), notes: [] };
  nodes.set(id, n);
  return n;
};
const BB = { seat: 1, label: 'BB' };
const LP = { seat: 0, label: 'LP' };
node('o', BB, [0, 1, 2, 3].map((k) => drawAction(k, `i${k}`)), rows.map(() => [0, 0, 0.4, 0.6]));
for (let k = 0; k <= 3; k++) {
  node(`i${k}`, LP, [0, 1, 2, 3].map((m) => drawAction(m, m === 3 ? null : `p${k}${m}`)), rows.map((_, r) => [PAT[k][r], 1 - PAT[k][r], 0, 0]));
  for (let m = 0; m <= 2; m++) node(`p${k}${m}`, BB, betActions(), rows.map(() => [0.25, 0.75]), 'bet1');
}
const parents = new Map<string, { parentId: string; actionIdx: number }>();
for (const n of nodes.values()) n.actions.forEach((a, i) => { if (a.child.id) parents.set(a.child.id, { parentId: n.id, actionIdx: i }); });
const adapter = {
  rootId: 'o',
  node: (id: string) => nodes.get(id) ?? null,
  parentOf: (id: string) => parents.get(id) ?? null,
  tokensOf: (p: PathStep[]) => p.map((s) => s.token),
} as unknown as TreeAdapter;
const step = (nodeId: string, actionIdx: number): PathStep => ({ nodeId, actionIdx, token: nodes.get(nodeId)!.actions[actionIdx].token });

const info = (n: NodeView, position: 'IP' | 'OOP', hist: NodeInfo['drawHistory']): NodeInfo => ({
  node: n, offPath: 'on', actorLabel: n.actor!.label, position, potBb: 5.5, toCallBb: 0, potOdds: null, effStackBb: 100, drawHistory: hist, reachBySeat: [], anteNote: false,
});

test('cards: ids, parsing and §0.3 colex vectors', () => {
  assert.equal(cardId('2c'), 0);
  assert.equal(cardId('As'), 51);
  assert.equal(cardFromId(cardId('Td')), 'Td');
  assert.deepEqual(parseHand('8s5d4c3hKs'), ['8s', '5d', '4c', '3h', 'Ks']);
  assert.equal(parseHand('8s 8s 4c 3h Ks'), null);
  const idx = (h: string) => colexIndex(parseHand(h)!.map(cardId));
  assert.equal(idx('7c5d4h3s2c'), 16360);
  assert.equal(idx('8c7d4h3s2c'), 48630);
  assert.equal(idx('8s5d4c3h2s'), 81519);
  assert.equal(idx('8s5d4c3hKs'), 1551809);
  assert.equal(idx('7s5d4c3h9s'), 179086);
  assert.equal(idx('Kc7d4h3s2c'), 1092134);
  assert.equal(idx('AcAdAhAsKc'), 2598956);
  assert.equal(idx('Kc4d3h2sAc'), 1848157);
  assert.equal(combinations([1, 2, 3, 4, 5], 4).length, 5);
  assert.equal(rankOrder('deuce')[0], 2);
  assert.equal(rankOrder('a5')[0], 14);
  assert.equal(rankOrder('high')[0], 14);
  assert.deepEqual(sortForGame('deuce', ['Ks', '3h', '8s']), ['3h', '8s', 'Ks']);
});

test('PublicDrawBanner wording (§2.5.2)', () => {
  assert.equal(bannerText(info(nodes.get('o')!, 'OOP', [])), 'BB declares first. LP sees this.');
  assert.equal(bannerText(info(nodes.get('i2')!, 'IP', [{ seat: 1, label: 'BB', draws: [2] }])), 'BB drew 2. LP draws in position.');
  assert.equal(bannerText(info(nodes.get('p20')!, 'OOP', [{ seat: 1, label: 'BB', draws: [2] }, { seat: 0, label: 'LP', draws: [0] }])), 'BB drew 2 · LP stood pat');
});

test('draw situation and token rewrite (Shift+↑/↓)', () => {
  const atIp = drawSituation(adapter, [step('o', 2)], nodes.get('i2')!);
  assert.equal(atIp.kind, 'ip-draw');
  assert.equal(atIp.round?.oop.count, 2);
  assert.equal(drawSituation(adapter, [], nodes.get('o')!).kind, 'oop-draw');
  const post = drawSituation(adapter, [step('o', 2), step('i2', 1)], nodes.get('p21')!);
  assert.equal(post.kind, 'post');
  assert.equal(post.round?.ip?.count, 1);
  // S2: r-c-d2 + Shift+↓ → r-c-d3
  assert.deepEqual(rewriteDrawToken(['r', 'c', 'd2'], 2, cycleCount(2, 1)), ['r', 'c', 'd3']);
  assert.equal(cycleCount(3, 1), 0);
  assert.equal(cycleCount(0, -1), 3);
  assert.deepEqual(rewriteDrawToken(['r', 'c', 'd2', 'p'], 2, 0), ['r', 'c', 'p', 'p']);
});

test('opponent-draw sensitivity reads siblings and builds the sentence, skipping prob-0 counts', () => {
  const m = readSiblings(adapter, [step('o', 2)], nodes.get('i2')!, [0, 0, 0.4, 0.6])!;
  assert.ok(m);
  assert.deepEqual(m.siblings.map((s) => s.pat[1]), [0.9, 0.4, 0.6, 0.8]);
  assert.equal(sentenceLabel('Pat 10'), '10-low');
  assert.equal(sensitivitySentence(m), 'Pats 10-low or better vs D2; 10-low or better vs D3');
  const all = readSiblings(adapter, [step('o', 2)], nodes.get('i2')!, [0.1, 0.1, 0.4, 0.4])!;
  assert.equal(sensitivitySentence(all), 'Pats 10-low or better vs Pat; 8-low or better vs D1; 10-low or better vs D2; 10-low or better vs D3');
  assert.equal(readSiblings(adapter, [], nodes.get('o')!, null), null);
});

test('matchup grid: joint reach, never cells, tokens and roving focus', () => {
  const entries = [];
  for (let k = 0; k <= 3; k++) for (let m = 0; m <= 3; m++) {
    const p = [0, 0, 0.4, 0.6][k] * [0.3, 0.4, 0.3, 0][m];
    entries.push({ k, m, p, nodeId: m < 3 ? `p${k}${m}` : null, offPath: (p > 0 ? 'on' : 'B') as 'on' | 'B', oopEv: -0.5, oopBet: 0.25 });
  }
  const g = buildMatchup(adapter, 'o', entries);
  assert.equal(g.cells[0][0].never, true);
  assert.equal(g.cells[2][3].never, true);
  assert.equal(g.cells[2][0].never, false);
  assert.ok(Math.abs(g.cells[3][1].p! - 0.24) < 1e-12);
  assert.deepEqual(g.cells[2][1].tokens, ['d2', 'd1']);
  assert.ok(Math.abs(g.total - 1) < 1e-12);
  assert.deepEqual(g.rowP.map((x) => +x.toFixed(3)), [0, 0, 0.4, 0.6]);
  assert.deepEqual(initialFocus(g), [3, 1]);
  assert.deepEqual(moveFocus([3, 1], 'ArrowDown'), [3, 1]);
  assert.deepEqual(moveFocus([3, 1], 'Home'), [3, 0]);
});

test('what this draw makes: model histograms (deuce 13 → 11 buckets) and cumulative target', () => {
  const model = {
    pre_prior: [1, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    transition: { t: Array.from({ length: 13 }, (_, b) => [0, 1, 2, 3].map((k) => Array.from({ length: 10 }, (_, t) => (t === (b + k) % 10 ? 1 : 0)))) },
  };
  const h = modelHistogram('deuce', 1, 0, model)!;    // buckets 1 and 2, weights 1:3
  assert.ok(Math.abs(h.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(Math.abs(h[1] - 0.25) < 1e-12 && Math.abs(h[2] - 0.75) < 1e-12);
  assert.deepEqual(cumulative([0.1, 0.2, 0.7]).map((x) => +x.toFixed(2)), [0.1, 0.3, 1]);
  assert.equal(atMost([0.1, 0.2, 0.3, 0.4], 2), 0.6000000000000001);
  assert.equal(defaultTarget('deuce', 10), 3);
  assert.equal(orBetter('rough 8 (8-7)'), '8-low or better');
  const ex = outcomeHistogram(Float64Array.from([2, 0, 6]), 4);
  assert.deepEqual(ex, [0.25, 0, 0.75, 0]);
});

test('kept cores and discard sets', () => {
  assert.deepEqual(keepFor('deuce', ['8s', '5d', '4c', '3h', 'Ks'], 1), ['3h', '4c', '5d', '8s']);
  assert.equal(coreLabel('deuce', ['3h', '4c', '5d', '8s'], 1), '8-5-4-3 +x');
  assert.equal(coreLabel('deuce', ['2c', '3d', '5h'], 2), '5-3-2 +xx');
  const cores = coresOf('deuce', ['8s 5d 4c 3h Ks', '8d 5s 4h 3c Qc', '7s 5d 4c 3h Ks'], 1);
  assert.deepEqual(cores.map((c) => [c.label, c.count]), [['8-5-4-3 +x', 2], ['7-5-4-3 +x', 1]]);
  const groups = allDiscards('deuce', ['8s', '5d', '4c', '3h', 'Ks']);
  assert.deepEqual(groups.map((g) => g.length), [1, 5, 10, 10, 5, 1]);
  assert.equal(groups.flat().length, 32);
  assert.equal(bestIndex([0.2, null, 0.7, 0.5], (x) => x), 2);
});

test('catch map: 13 rank cells for deuce, held ranks hatched; 52 cells where suits matter', () => {
  const hand = ['8s', '5d', '4c', '3h', 'Ks'];
  const cells = buildCatchCells({ game: 'deuce', hand, dead: [], tierOf: (id) => Math.floor(id / 4) % 10, mixOf: () => null, equityOf: (t) => 1 - t / 10 });
  assert.equal(cells.length, 13);
  assert.deepEqual(cells.filter((c) => c.blocked).map((c) => c.rank).sort((a, b) => a - b), [3, 4, 5, 8, 13]);
  const sum = catchSummary(cells, hand, [], 0.5);
  assert.ok(sum.expected != null && sum.expected > 0 && sum.expected < 1);
  const high = buildCatchCells({ game: 'high', hand: ['Ah', 'Kh', 'Qh', 'Jh', '2c'], dead: [], tierOf: () => 0, mixOf: () => null, equityOf: () => null });
  assert.equal(high.length, 52);
  assert.equal(high.filter((c) => c.blocked).length, 5);
});

test('catch map: cell p weights the summary (Σ p·equity), NaN equities are skipped', () => {
  const hand = ['8s', '5d', '4c', '3h', 'Ks'];
  // uniform weight without p: 1 / 47 live cards per suit cell
  assert.ok(Math.abs(catchProb({ rank: 2, suit: 0 }, hand, []) - 1 / 47) < 1e-12);
  assert.equal(catchProb({ rank: 2, suit: 0, p: 0.25 }, hand, []), 0.25);
  assert.equal(catchProb({ rank: 2, suit: 0, p: 0 }, hand, []), 0, 'an exact opponent card cannot be caught');
  assert.ok(Math.abs(catchProb({ rank: 2, suit: 0, p: null }, hand, []) - 1 / 47) < 1e-12, 'null p falls back to live cards');
  const cell = (rank: number, suit: number, p: number, equity: number) => ({ rank, suit, tier: equity > 0 ? 1 : -1, mix: null, equity, blocked: p === 0, p });
  const cells = [cell(2, 0, 0.5, 0.2), cell(6, 1, 0.3, 0.1), cell(7, 2, 0.2, 0.4), cell(8, 3, 0, Number.NaN), cell(9, 0, 0.1, Number.NaN)];
  const sum = catchSummary(cells, hand, [], 0.15);
  // Σ p·equity over the cells with a finite equity (Σ p = 1 there)
  assert.ok(Math.abs((sum.expected ?? 0) - (0.5 * 0.2 + 0.3 * 0.1 + 0.2 * 0.4)) < 1e-12);
  assert.ok(Math.abs((sum.pBetter ?? 0) - 0.7) < 1e-12);
  assert.ok(Number.isFinite(sum.expected ?? Number.NaN));
});

test('formatting, tier labels and equity by tier', () => {
  assert.equal(pct(0.399), '39.9%');
  assert.equal(pct(null), '—');
  assert.equal(signedBb(-0.86), '−0.86');
  assert.equal(signedBb(0.12), '+0.12');
  assert.equal(tierLabel('deuce', 3), 'rough 8 (8-7)');
  const eq = equityByTier(Float64Array.from([0, 1]), [[0.5, 1], [0, 0.5]]);
  assert.deepEqual(eq, [1, 0.5]);
  assert.deepEqual(equityByTier(null, [[0.5]]), [null]);
});

test('draw lab: applies only with an exact hand at a draw node, never for Badugi', () => {
  assert.equal(drawLabBlocker('deuce', [], true), 'no-hand');
  assert.equal(drawLabBlocker('deuce', ['8s', '5d', '4c', '3h'], true), 'no-hand');
  assert.equal(drawLabBlocker('deuce', ['8s', '8s', '4c', '3h', 'Ks'], true), 'no-hand');
  assert.equal(drawLabBlocker('deuce', ['8s', '5d', '4c', '3h', 'Ks'], false), 'not-draw');
  assert.equal(drawLabBlocker('badugi', ['As', '2d', '3c', '4h'], true), 'badugi');
  assert.equal(drawLabBlocker('deuce', ['8s', '5d', '4c', '3h', 'Ks'], true), null);
  // cycling the opponent's count (Shift+↑/↓ inside the chips uses the same rule as the global binding)
  assert.equal(cycleCount(3, -1), 2);
  assert.equal(cycleCount(3, 1), 0);
});
