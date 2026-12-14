import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DecisionRecord, HandRecord } from '../../contracts/practice.ts';
import { breakdown, filterRows, heat, split, STATS_FILTER_DEFAULT, trend } from './statsModel.ts';

const dec = (p: Partial<DecisionRecord>): DecisionRecord => ({ solKey: 'hu:deuce:cash:100:full', tokens: [], nodeId: 'n', street: 'draw1', seat: 0, rowKey: 'pat9', options: [], chosen: 'd1', gradedAs: 'Draw 1',
  target: 'pat', grade: 'miss', basis: 'ev', score: -40, lossBb: 0.5, lossPct: 0.1, freqDiff: 0.6, decisionType: 'draw', potBb: 5.5, offPath: 'on', ms: 0, ...p });
const hand = (id: string, sessionId: string, at: number, ds: DecisionRecord[]): HandRecord => ({ id, source: 'practice', sessionId, idx: 0, sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, seed: 1, heroSeat: 0,
  heroCards: null, heroClassStart: 'pat9', draws: [], villains: [{ seat: 1, classLabel: 'x', drawCounts: [0] }], decisions: ds, end: { kind: 'fold', heroNetBb: 1, text: '' }, at });

test('stats: filters, Draw | Bet split, breakdowns, heat and trend', () => {
  const hands = [
    hand('a', 's1', 1000, [dec({}), dec({ street: 'bet1', decisionType: 'bet', grade: 'best', score: 100, lossBb: 0 })]),
    hand('b', 's2', 2000, [dec({ grade: 'good', score: 70, lossBb: 0.01 }), dec({ unscored: 'hinted', grade: null, score: null })]),
  ];
  const rows = filterRows(hands, [], STATS_FILTER_DEFAULT, 3000);
  assert.equal(rows.length, 3);
  const sp = split(rows);
  assert.equal(sp.draw.graded, 2);
  assert.equal(sp.bet.graded, 1);
  assert.equal(sp.bet.score, 100);
  assert.equal(sp.draw.score, 15);
  const st = breakdown(rows, 'street');
  // keys are display labels (STREET_LABEL[family]), never raw street ids
  assert.deepEqual(st.map((x) => x.key), ['Draw', 'Post-draw']);
  assert.deepEqual(breakdown(rows, 'type').map((x) => x.key).sort(), ['Bet decisions', 'Draw decisions']);
  assert.deepEqual(breakdown(rows, 'oppDraw').map((x) => x.key), ['pat']);
  assert.deepEqual(breakdown(rows, 'seat').map((x) => x.key), ['LP']);
  const h = heat(rows);
  assert.equal(h.cells['deuce|pat9'].draw.n, 2);
  assert.equal(h.cells['deuce|pat9'].bet.score, 100);
  assert.ok(!/^pat9$/.test(h.labels['deuce|pat9']), `heat label is the class label, got ${h.labels['deuce|pat9']}`);
  assert.deepEqual(trend(rows).map((p) => p.y), [30, 70]);
  assert.equal(filterRows(hands, [], { ...STATS_FILTER_DEFAULT, session: 's2' }, 3000).length, 1);
  assert.equal(filterRows(hands, [], { ...STATS_FILTER_DEFAULT, grading: 'freq' }, 3000).length, 0);
});

test('stats: hinted decisions keep their grade and count only with Include hinted', () => {
  const hands = [hand('a', 's1', 1000, [dec({ unscored: 'hinted', grade: 'best', score: 100, lossBb: 0 }), dec({})])];
  const off = filterRows(hands, [], STATS_FILTER_DEFAULT, 3000);
  assert.equal(off.length, 1);
  const on = filterRows(hands, [], { ...STATS_FILTER_DEFAULT, includeHinted: true }, 3000);
  assert.equal(on.length, 2);
  assert.equal(split(on).draw.graded, 2);
  assert.equal(split(on).draw.score, 30);
});
