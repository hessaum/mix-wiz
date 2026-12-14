// WP5: domain/grading.ts + domain/rngMode.ts (SPEC §7.1): tier edges, S, scores, TVD, RNG bucket, Simple/Grouped
// mapping, off-strategy for freq; additions: freqDiff = f* − f, TVD in frequency input, draw/bet split, Mistakes deck.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DecisionRecord, Drill } from '../contracts/practice.ts';
import {
  accumulateDecision, closeDecision, emptySession, gradeDecision, groupActions, mistakeSize, resolveGroup, sessionKpis,
  tvd, typeKpis, updateMistakesDeck, type GroupableAction,
} from './grading.ts';
import { rngBuckets, rngRoll, rngTarget } from './rngMode.ts';

const close = (a: number | null, b: number, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('S = max(0.02·P, 0.05)', () => {
  close(mistakeSize(5.5), 0.11);
  close(mistakeSize(1.5), 0.05);
  close(mistakeSize(0), 0.05);
  close(mistakeSize(100), 2);
});

test('acceptance: node 1854, Pat 9 chooses D1 → Blunder −100, L 1.86, S 0.11, freqDiff 1', () => {
  // row Pat 9 = Pat 100%, EVs Pat +3.25, D1 +1.39, D2 +0.31, D3 −0.25 (§0.3); pot 5.5
  const g = gradeDecision({ basis: 'ev', mix: [1, 0, 0, 0], ev: [3.25, 1.39, 0.31, -0.25], chosen: 1, potBb: 5.5 });
  assert.equal(g.grade, 'blunder');
  close(g.lossBb, 1.86);
  assert.equal(g.score, -100);
  close(g.freqDiff, 1);
  close(g.lossPct, (100 * 1.86) / 5.5, 1e-3);
  // and the Best answer
  const b = gradeDecision({ basis: 'ev', mix: [1, 0, 0, 0], ev: [3.25, 1.39, 0.31, -0.25], chosen: 0, potBb: 5.5 });
  assert.deepEqual([b.grade, b.score, b.lossBb, b.freqDiff], ['best', 100, 0, 0]);
});

test('Best edge: f ≥ f* − 0.005', () => {
  assert.equal(gradeDecision({ basis: 'freq', mix: [0.5, 0.495, 0.005], ev: null, chosen: 1, potBb: 10 }).grade, 'best');
  const g = gradeDecision({ basis: 'freq', mix: [0.5, 0.4949, 0.0051], ev: null, chosen: 1, potBb: 10 });
  assert.equal(g.grade, 'good');
  assert.equal(g.score, Math.round((100 * 0.4949) / 0.5));
  close(g.freqDiff, 0.0051, 1e-4);
});

test('Good / Slip edge at f = 0.035 and Slip / Miss edge at f = 0.001 (EV, L < S)', () => {
  const ev = [1, 0.99, 0.98];
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.965, 0.035, 0], ev, chosen: 1, potBb: 10 }).grade, 'good');
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.9651, 0.0349, 0], ev, chosen: 1, potBb: 10 }).grade, 'slip');
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.999, 0.001, 0], ev, chosen: 1, potBb: 10 }).grade, 'slip');
  const m = gradeDecision({ basis: 'ev', mix: [0.9991, 0.0009, 0], ev, chosen: 1, potBb: 10 });
  assert.equal(m.grade, 'miss');
  assert.equal(m.score, -Math.min(100, 25 + (10 * 100 * 0.01) / 10));
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.9651, 0.0349, 0], ev, chosen: 1, potBb: 10 }).score, 0);
});

test('L = S edge: Slip→Miss and Miss→Blunder', () => {
  // P = 10 → S = 0.2
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.99, 0.01], ev: [1, 0.8], chosen: 1, potBb: 10 }).grade, 'miss');
  assert.equal(gradeDecision({ basis: 'ev', mix: [0.99, 0.01], ev: [1, 0.80001], chosen: 1, potBb: 10 }).grade, 'slip');
  const b = gradeDecision({ basis: 'ev', mix: [1, 0], ev: [1, 0.8], chosen: 1, potBb: 10 });
  assert.equal(b.grade, 'blunder');
  assert.equal(b.score, -Math.min(100, 50 + 20));
  assert.equal(gradeDecision({ basis: 'ev', mix: [1, 0], ev: [1, 0.80001], chosen: 1, potBb: 10 }).grade, 'miss');
});

test('frequency-graded: Slip for 0.001 ≤ f < 0.035, Off-strategy below (−50), never Blunder', () => {
  assert.equal(gradeDecision({ basis: 'freq', mix: [0.98, 0.02], ev: null, chosen: 1, potBb: 3 }).grade, 'slip');
  const o = gradeDecision({ basis: 'freq', mix: [1, 0], ev: null, chosen: 1, potBb: 3 });
  assert.deepEqual([o.grade, o.score, o.lossBb], ['off', -50, null]);
  close(o.freqDiff, 1);
  // EV present but basis freq: EV ignored
  assert.equal(gradeDecision({ basis: 'freq', mix: [1, 0], ev: [5, -5], chosen: 1, potBb: 3 }).grade, 'off');
});

test('RNG on: Best iff chosen is the target bucket', () => {
  const mix = [0, 0.88, 0.12, 0];
  assert.equal(gradeDecision({ basis: 'freq', mix, ev: null, chosen: 2, potBb: 5.5, target: 2 }).grade, 'best');
  assert.equal(gradeDecision({ basis: 'freq', mix, ev: null, chosen: 1, potBb: 5.5, target: 2 }).grade, 'good');
});

test('RNG 68 bucket on a fixed mix (§2.9.6)', () => {
  // display order Pat, D1, D2, D3; High: high rolls → aggressive end (Pat)
  const mix = [0.25, 0.35, 0.4, 0];
  assert.equal(rngTarget(mix, 68, 'high'), 1); // u = 32.5: Pat (0,25], D1 (25,60]
  assert.equal(rngTarget(mix, 68, 'low'), 2); // u = 67.5: D2 (60,100]
  assert.equal(rngTarget(mix, 100, 'high'), 0);
  assert.equal(rngTarget(mix, 1, 'high'), 2);
  assert.equal(rngTarget(mix, 1, 'low'), 0);
  assert.equal(rngTarget([0, 0], 50, 'high'), -1);
  const b = rngBuckets(mix, 'high');
  assert.deepEqual(b, [{ lo: 76, hi: 100 }, { lo: 41, hi: 75 }, { lo: 1, hi: 40 }, null]);
  const r = rngRoll(() => 0.999999);
  assert.equal(r, 100);
  assert.equal(rngRoll(() => 0), 1);
});

test('frequency input: TVD tiers and score; freqDiff = TVD', () => {
  close(tvd([1, 0], [0.5, 0.5]), 0.5);
  const sigma = [0.6, 0.4];
  const best = gradeDecision({ basis: 'freqInput', mix: sigma, ev: null, chosen: 0, potBb: 5, dist: [0.62, 0.38] });
  assert.equal(best.grade, 'best');
  close(best.freqDiff, 0.02);
  assert.equal(best.score, 96);
  assert.equal(gradeDecision({ basis: 'freqInput', mix: sigma, ev: null, chosen: 0, potBb: 5, dist: [0.5, 0.5] }).grade, 'good');
  assert.equal(gradeDecision({ basis: 'freqInput', mix: sigma, ev: null, chosen: 0, potBb: 5, dist: [0.4, 0.6] }).grade, 'slip');
  assert.equal(gradeDecision({ basis: 'freqInput', mix: sigma, ev: null, chosen: 0, potBb: 5, dist: [0.2, 0.8] }).grade, 'miss');
  const off = gradeDecision({ basis: 'freqInput', mix: [1, 0], ev: null, chosen: 0, potBb: 5, dist: [0, 1] });
  assert.deepEqual([off.grade, off.score], ['off', -100]);
  const bl = gradeDecision({ basis: 'freqInput', mix: [1, 0], ev: [2, 0], chosen: 0, potBb: 5, dist: [0, 1] });
  assert.equal(bl.grade, 'blunder');
  close(bl.lossBb, 2);
});

const acts = (spec: [string, GroupableAction['family'], number, number | null][]): GroupableAction[] =>
  spec.map(([key, family, level, potPct]) => ({ key, label: key, family, level, potPct }));

test('Simple / Grouped mapping resolve to the highest-σ concrete action', () => {
  const post = acts([['bet:150', 'aggressive', 5, 150], ['bet:75', 'aggressive', 3, 75], ['bet:50', 'aggressive', 2, 50], ['bet:25', 'aggressive', 1, 25], ['check', 'passive', 0, null]]);
  const simple = groupActions(post, 'simple');
  assert.deepEqual(simple.map((g) => g.key), ['aggressive', 'passive']);
  assert.deepEqual(simple[0].members, [0, 1, 2, 3]);
  const mix = [0.05, 0.1, 0.3, 0.05, 0.5];
  assert.equal(resolveGroup(simple[0].members, mix), 2);
  const grouped = groupActions(post, 'grouped');
  assert.deepEqual(grouped.map((g) => g.key), ['bet-big', 'bet-small', 'passive']);
  assert.equal(resolveGroup(grouped[0].members, mix), 1);
  const draws = acts([['pat', 'draw', 0, null], ['d1', 'draw', 1, null], ['d2', 'draw', 2, null], ['d3', 'draw', 3, null]]);
  assert.deepEqual(groupActions(draws, 'simple').map((g) => g.key), ['pat', 'draw']);
  assert.equal(resolveGroup(groupActions(draws, 'simple')[1].members, [0.1, 0.2, 0.6, 0.1]), 2);
  assert.deepEqual(groupActions(draws, 'grouped').map((g) => g.key), ['pat', 'd1', 'd2', 'd3']);
  assert.equal(groupActions(post, 'standard').length, 5);
  // ties go to display order
  assert.equal(resolveGroup([0, 1], [0.5, 0.5]), 0);
});

test('close decision chip', () => {
  const ev = closeDecision([{ key: 'd1', label: 'Draw 1', freq: 0.6, ev: 0.35 }, { key: 'd2', label: 'Draw 2', freq: 0.4, ev: 0.33 }, { key: 'pat', label: 'Pat', freq: 0, ev: 0.34 }], 'ev');
  assert.deepEqual(ev, { a: 'Draw 1', b: 'Draw 2', deltaBb: 0.02 });
  assert.equal(closeDecision([{ key: 'a', label: 'A', freq: 0.6, ev: 1 }, { key: 'b', label: 'B', freq: 0.4, ev: 0.5 }], 'ev'), null);
  assert.deepEqual(closeDecision([{ key: 'a', label: 'A', freq: 0.52, ev: null }, { key: 'b', label: 'B', freq: 0.48, ev: null }], 'freq'), { a: 'A', b: 'B', deltaBb: null });
  assert.equal(closeDecision([{ key: 'a', label: 'A', freq: 0.7, ev: null }, { key: 'b', label: 'B', freq: 0.3, ev: null }], 'freq'), null);
});

const drill = { id: 'x' } as unknown as Drill;
function dec(p: Partial<DecisionRecord>): DecisionRecord {
  return {
    solKey: 'hu:deuce:cash:100:full', tokens: ['r', 'c', 'd2'], nodeId: '1854', street: 'draw1', seat: 0, rowKey: 'pat9', options: [],
    chosen: 'd1', gradedAs: 'd1', target: 'pat', grade: 'best', basis: 'ev', score: 100, lossBb: 0, lossPct: 0, freqDiff: 0,
    decisionType: 'draw', potBb: 5.5, offPath: 'on', ms: 0, ...p,
  };
}

test('session counters: draw / bet split, EV vs freq columns, unscored reasons', () => {
  let s = emptySession('s1', drill, 42, 0);
  s = accumulateDecision(s, dec({ grade: 'blunder', score: -100, lossBb: 1.86, lossPct: 33.8, freqDiff: 1 }));
  s = accumulateDecision(s, dec({ grade: 'best', score: 100, decisionType: 'bet' }));
  s = accumulateDecision(s, dec({ grade: 'off', score: -50, basis: 'freq', lossBb: null, lossPct: null, freqDiff: 1, decisionType: 'bet' }));
  s = accumulateDecision(s, dec({ grade: null, score: null, unscored: 'skipped' }));
  s = accumulateDecision(s, dec({ grade: null, score: null, unscored: 'revealed' }));
  assert.equal(s.decisions, 5);
  assert.deepEqual(s.graded, { ev: 2, freq: 1 });
  assert.deepEqual(s.unscored, { skipped: 1, revealed: 1 });
  assert.equal(s.byType.draw.graded, 1);
  assert.equal(s.byType.bet.graded, 2);
  close(s.byType.draw.lossSumBb, 1.86);
  assert.equal(s.byType.bet.mistakes, 1);
  const k = sessionKpis(s);
  close(k.score, -50 / 3);
  close(k.evLossPer100, (100 * 1.86) / 2);
  close(k.evLossPctPot, 33.8 / 2);
  close(k.avgLossPerMistake, 1.86);
  close(k.mistakesPer100, (100 * 2) / 3);
  close(k.avgFreqDiff, 2 / 3);
  assert.equal(k.unscored, 2);
  close(typeKpis(s, 'bet').score, 25);
  close(typeKpis(s, 'draw').avgFreqDiff, 1);
});

test('Mistakes deck fill rule: Miss / Blunder / Off appended (dedup, cap), Best removes, others ignored', () => {
  let deck = updateMistakesDeck([], dec({ grade: 'blunder' }), { hand: '9s7d5c4h2c', seed: 3 });
  assert.equal(deck.length, 1);
  assert.deepEqual(deck[0], { solKey: 'hu:deuce:cash:100:full', tokens: ['r', 'c', 'd2'], rowKey: 'pat9', hand: '9s7d5c4h2c', seed: 3 });
  assert.equal(updateMistakesDeck(deck, dec({ grade: 'miss' })), deck); // dedup
  deck = updateMistakesDeck(deck, dec({ grade: 'off', rowKey: 'pat8' }));
  assert.equal(deck.length, 2);
  assert.equal(updateMistakesDeck(deck, dec({ grade: 'slip', rowKey: 'pat7' })), deck);
  assert.equal(updateMistakesDeck(deck, dec({ grade: 'good' })), deck);
  assert.equal(updateMistakesDeck(deck, dec({ grade: null, unscored: 'skipped', rowKey: 'pat7' })), deck);
  deck = updateMistakesDeck(deck, dec({ grade: 'best' }));
  assert.deepEqual(deck.map((s) => s.rowKey), ['pat8']);
  let big: ReturnType<typeof updateMistakesDeck> = [];
  for (let i = 0; i < 505; i++) big = updateMistakesDeck(big, dec({ grade: 'miss', rowKey: `r${i}` }));
  assert.equal(big.length, 500);
  assert.equal(big[0].rowKey, 'r5');
});
