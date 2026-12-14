// WP6: leak report (§2.10.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { DecisionRecord, HandRecord } from '../contracts/practice.ts';
import { computeLeaks, decisionStats, handInStat, leakDeviation, leakDirection, LEAK_TOL, STAT_DEFS, statLabel } from './leaks.ts';

const fixture = JSON.parse(readFileSync(new URL('../routes/review/fixtures/history.json', import.meta.url), 'utf8')) as { hands: HandRecord[] };

const SOL = { family: 'hu' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, src: 'full' as const };

function dec(p: Partial<DecisionRecord> & Pick<DecisionRecord, 'tokens' | 'chosen' | 'options'>): DecisionRecord {
  return {
    solKey: 'hu:deuce:cash:100:full', nodeId: 'x', street: 'pre', seat: 0, rowKey: 'pat9', gradedAs: p.chosen, target: p.chosen,
    grade: 'best', basis: 'ev', score: 100, lossBb: 0, lossPct: 0, freqDiff: 0, decisionType: 'bet', potBb: 5.5, offPath: 'on', ms: 0, ...p,
  };
}

function hand(id: string, decisions: DecisionRecord[], extra: Partial<HandRecord> = {}): HandRecord {
  return {
    id, source: 'practice', sessionId: 's', idx: 0, sol: SOL, seed: 1, heroSeat: decisions[0]?.seat ?? 0, heroCards: null, heroClassStart: 'pat9', draws: [],
    villains: [{ seat: 1, classLabel: 'class-level', drawCounts: [2] }], decisions, end: { kind: 'showdown', heroNetBb: 1, text: '' }, at: 1000, ...extra,
  };
}

const DRAW_OPTS = (pat: number, d1: number) => [
  { key: 'pat', label: 'Pat', freq: pat, ev: 1 }, { key: 'd1', label: 'Draw 1', freq: d1, ev: 0.5 },
  { key: 'd2', label: 'Draw 2', freq: 1 - pat - d1, ev: 0 }, { key: 'd3', label: 'Draw 3', freq: 0, ev: -1 },
];

test('Pat % by class: user indicator mean vs solver frequency mean, class breakdown and opponent draw', () => {
  const hands = [
    hand('a', [dec({ tokens: ['r', 'c', 'd2'], chosen: 'pat', options: DRAW_OPTS(0.25, 0.75), street: 'draw1', decisionType: 'draw', rowKey: 'draw1_10' })]),
    hand('b', [dec({ tokens: ['r', 'c', 'd2'], chosen: 'pat', options: DRAW_OPTS(0.5, 0.5), street: 'draw1', decisionType: 'draw', rowKey: 'draw1_10', lossBb: 0.3, score: 50, grade: 'good' })]),
    hand('c', [dec({ tokens: ['r', 'c', 'p'], chosen: 'd1', options: DRAW_OPTS(1, 0), street: 'draw1', decisionType: 'draw', rowKey: 'pat9', offPath: 'B', grade: null, unscored: 'offpath' })]),
    hand('d', [dec({ tokens: ['r', 'c', 'd3'], chosen: 'pat', options: DRAW_OPTS(1, 0), street: 'draw1', decisionType: 'draw', rowKey: 'pat9' })], { villains: [{ seat: 1, classLabel: 'x', drawCounts: [3] }] }),
  ];
  const rows = computeLeaks(hands, { mode: 'absolute', minSample: 30 });
  const pat = rows.find((r) => r.stat === 'pat')!;
  assert.equal(pat.n, 3, 'the class B decision is excluded');
  assert.equal(pat.user, 1);
  assert.ok(Math.abs(pat.solver - (0.25 + 0.5 + 1) / 3) < 1e-12);
  assert.ok(pat.lowSample);
  const cls = pat.breakdown.filter((b) => b.dim === 'class');
  assert.deepEqual(cls.map((b) => b.key), ['pat9', 'draw1_10'], 'class order follows the game');
  const opp = pat.breakdown.filter((b) => b.dim === 'oppDraw');
  assert.deepEqual(opp.map((b) => [b.key, b.n]), [['D2', 2], ['D3', 1]]);
  assert.deepEqual(pat.breakdown.filter((b) => b.dim === 'seat').map((b) => b.key), ['LP']);
  assert.equal(pat.worst[0].handId, 'b', 'costliest first');
  assert.equal(pat.filter, 'stat:pat game:deuce family:hu');
  assert.equal(pat.study.area, 'study');
  if (pat.study.area === 'study') {
    assert.deepEqual(pat.study.q.line, ['r', 'c', 'd2']);
    assert.equal(pat.study.q.pinnedRow, 'draw1_10');
  }
  assert.equal(pat.drill.start.kind, 'spots');
  // snow: draw class standing pat
  const snow = rows.find((r) => r.stat === 'snow')!;
  assert.equal(snow.n, 2);
  assert.equal(snow.user, 1);
  // break: made class (pat9 at d) did not break
  const brk = rows.find((r) => r.stat === 'break')!;
  assert.equal(brk.n, 1);
  assert.equal(brk.user, 0);
  assert.ok(Math.abs(brk.solver - 0) < 1e-12);
});

test('preflop facing variants: vs open and vs 3-bet are sibling rows', () => {
  const vsOpen = [{ key: '3bet', label: '3-bet to 8.5', freq: 0.2, ev: 1 }, { key: 'call', label: 'Call 2.5', freq: 0.8, ev: 1 }, { key: 'fold', label: 'Fold', freq: 0, ev: -1 }];
  const vs3 = [{ key: '4bet', label: '4-bet to 19', freq: 0.1, ev: 1 }, { key: 'call', label: 'Call 8.5', freq: 0.5, ev: 1 }, { key: 'fold', label: 'Fold', freq: 0.4, ev: 0 }];
  const hands = [
    hand('a', [dec({ tokens: ['r'], chosen: 'call', options: vsOpen, seat: 1 })], { heroSeat: 1 }),
    hand('b', [dec({ tokens: ['r'], chosen: 'fold', options: vsOpen, seat: 1 })], { heroSeat: 1 }),
    hand('c', [dec({ tokens: ['r', 'r'], chosen: 'fold', options: vs3, seat: 0 })]),
  ];
  const rows = computeLeaks(hands, { mode: 'absolute', minSample: 30 });
  const r3 = rows.find((r) => r.stat === 'pre-reraise' && r.scope === 'vs-open')!;
  assert.equal(r3.n, 2);
  assert.equal(r3.user, 0);
  assert.ok(Math.abs(r3.solver - 0.2) < 1e-12);
  assert.deepEqual(r3.facing, ['vs-open', 'vs-3bet']);
  const f3 = rows.find((r) => r.stat === 'pre-fold' && r.scope === 'vs-3bet')!;
  assert.equal(f3.n, 1);
  assert.equal(f3.user, 1);
  assert.equal(f3.filter, 'stat:pre-fold/vs-3bet game:deuce family:hu');
  assert.equal(statLabel('pre-reraise', 'vs-3bet'), '4-bet % vs 3-bet');
  assert.deepEqual(decisionStats(hands[0], 0).sort(), ['pre-call/vs-open', 'pre-fold/vs-open', 'pre-reraise/vs-open']);
  assert.ok(handInStat(hands[2], 'pre-fold'));
  assert.ok(!handInStat(hands[2], 'pre-fold/vs-open'));
});

test('post-draw: lead, bet after pat, fold to bet vs check-raise, check-raise, call-down, showdown', () => {
  const post = (check: boolean) => check
    ? [{ key: 'bet:75', label: 'Bet 6.6 (75% pot)', freq: 0.6, ev: 1 }, { key: 'check', label: 'Check', freq: 0.4, ev: 0.9 }]
    : [{ key: 'raise:13', label: 'Raise to 13', freq: 0.1, ev: 1 }, { key: 'call', label: 'Call', freq: 0.5, ev: 0.5 }, { key: 'fold', label: 'Fold', freq: 0.4, ev: 0 }];
  // hero BB (seat 1) first to act after the draw: leads; then hero LP (seat 0) facing a bet; then BB check-raise spot
  const lead = hand('lead', [dec({ tokens: ['r', 'c', 'p', 'd1'], chosen: 'bet:75', options: post(true), seat: 1, street: 'bet1', rowKey: 'm2' })], { heroSeat: 1 });
  const facing = hand('facing', [dec({ tokens: ['r', 'c', 'd2', 'p', 'b75'], chosen: 'fold', options: post(false), seat: 0, street: 'bet1', rowKey: 'm6' })], { end: { kind: 'fold', heroNetBb: -2.5, text: '' } });
  const xr = hand('xr', [
    dec({ tokens: ['r', 'c', 'd2', 'p'], chosen: 'check', options: post(true), seat: 1, street: 'bet1', rowKey: 'm1' }),
    dec({ tokens: ['r', 'c', 'd2', 'p', 'x', 'b75'], chosen: 'raise:13', options: post(false), seat: 1, street: 'bet1', rowKey: 'm1' }),
  ], { heroSeat: 1, draws: [{ round: 1, discarded: ['Kc', 'Qd'], drawn: ['2c', '3d'] }] });
  const vsxr = hand('vsxr', [
    dec({ tokens: ['r', 'c', 'd2', 'p', 'x'], chosen: 'bet:75', options: post(true), seat: 0, street: 'bet1', rowKey: 'm1' }),
    dec({ tokens: ['r', 'c', 'd2', 'p', 'x', 'b75', 'r13'], chosen: 'call', options: post(false), seat: 0, street: 'bet1', rowKey: 'm1' }),
  ]);
  const rows = computeLeaks([lead, facing, xr, vsxr], { mode: 'absolute', minSample: 30 });
  const get = (s: string, sc = 'all') => rows.find((r) => r.stat === s && r.scope === sc);
  assert.equal(get('lead')!.n, 2, 'BB first to act in lead and xr');
  assert.equal(get('lead')!.user, 0.5);
  assert.equal(get('bet-after-pat')!.n, 2, 'BB stood pat in lead, LP in vsxr');
  assert.equal(get('fold-to-bet', 'vs-bet')!.n, 2);
  assert.equal(get('fold-to-bet', 'vs-bet')!.user, 0.5);
  assert.equal(get('fold-to-bet', 'vs-checkraise')!.n, 1);
  assert.equal(get('check-raise')!.n, 1);
  assert.equal(get('check-raise')!.user, 1);
  assert.equal(get('call-down', 'vs-bet'), undefined);
  assert.equal(get('call-down')!.n, 3, 'HU single draw: the post-draw round is the last');
  const sd = get('showdown')!;
  assert.equal(sd.n, 4, 'every hand with a post-draw decision; none ended with the opponent folding');
  assert.equal(sd.user, 0.75, 'the hero folded in one of them');
  assert.ok(sd.solver > 0 && sd.solver <= 1);
});

test('fixture: the report has data, at least one low-sample row, and excludes off-path decisions', () => {
  const rows = computeLeaks(fixture.hands, { mode: 'relative', minSample: 30 });
  assert.ok(rows.length >= 10, `rows: ${rows.map((r) => r.stat).join(', ')}`);
  assert.ok(rows.some((r) => r.lowSample && r.n < 30));
  for (const r of rows) {
    assert.ok(r.user >= 0 && r.user <= 1 && r.solver >= 0 && r.solver <= 1, r.stat);
    assert.ok(r.worst.length <= 10);
    for (const w of r.worst) {
      const h = fixture.hands.find((x) => x.id === w.handId)!;
      assert.equal(h.decisions[w.decisionIdx].offPath, 'on');
    }
    assert.ok(STAT_DEFS.some((d) => d.id === r.stat && d.scope === r.scope));
  }
  const open = rows.find((r) => r.stat === 'open')!;
  assert.deepEqual(open.breakdown.filter((b) => b.dim === 'seat').map((b) => b.key), ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'LP']);
});

test('fixture S17: the first row of the default scope (deuce · heads-up) lists costliest decisions', () => {
  const scope = fixture.hands.filter((h) => h.sol.game === 'deuce' && h.sol.family === 'hu');
  const rows = computeLeaks(scope, { mode: 'absolute', minSample: 30 });
  assert.equal(rows[0].stat, 'open');
  assert.ok(rows[0].worst.length > 0, 'Open % has an EV-losing open');
  const w = rows[0].worst[0];
  const d = fixture.hands.find((h) => h.id === w.handId)!.decisions[w.decisionIdx];
  assert.equal(d.chosen, 'open');
  assert.equal(d.grade, 'blunder');
  assert.ok((d.lossBb ?? 0) > 0.3, `${d.lossBb}`);
});

test('deviation and direction', () => {
  assert.equal(leakDeviation({ user: 0.5, solver: 0.4 }, 'absolute').toFixed(3), '0.100');
  assert.equal(leakDeviation({ user: 0.5, solver: 0.4 }, 'relative').toFixed(3), '0.250');
  assert.equal(leakDirection({ user: 0.5, solver: 0.5 + LEAK_TOL / 2 }), 'ok');
  assert.equal(leakDirection({ user: 0.6, solver: 0.5 }), 'high');
  assert.equal(leakDirection({ user: 0.4, solver: 0.5 }), 'low');
});

test('limp pots: the limper facing the iso is "vs iso", not "vs open"; the BB facing a limp has Iso %', () => {
  const VS = (raise: number, call: number) => [
    { key: '3bet', label: 'Raise to 14.5', freq: raise, ev: 1 }, { key: 'call', label: 'Call 5', freq: call, ev: 0.5 }, { key: 'fold', label: 'Fold', freq: 1 - raise - call, ev: 0 },
  ];
  const ISO = (iso: number) => [
    { key: 'iso', label: 'Raise to 5', freq: iso, ev: 1 }, { key: 'iso_big', label: 'Raise to 9', freq: 0, ev: 0.5 }, { key: 'check', label: 'Check', freq: 1 - iso, ev: 0.4 },
  ];
  const hands = [
    hand('limper', [dec({ tokens: ['l', 'r5'], chosen: 'call', options: VS(0.2, 0.5), seat: 0 })]),
    hand('opener', [dec({ tokens: ['r'], chosen: 'call', options: VS(0.1, 0.4), seat: 1 })], { heroSeat: 1 }),
    hand('bb', [dec({ tokens: ['l'], chosen: 'iso', options: ISO(0.3), seat: 1 })], { heroSeat: 1 }),
  ];
  const keys = (h: HandRecord) => decisionStats(h, 0);
  assert.deepEqual(keys(hands[0]).filter((k) => k.startsWith('pre-')).sort(), ['pre-call/vs-iso', 'pre-fold/vs-iso', 'pre-reraise/vs-iso']);
  assert.deepEqual(keys(hands[1]).filter((k) => k.startsWith('pre-')).sort(), ['pre-call/vs-open', 'pre-fold/vs-open', 'pre-reraise/vs-open']);
  assert.deepEqual(keys(hands[2]), ['iso/vs-limp']);
  const rows = computeLeaks(hands, { mode: 'absolute', minSample: 30 });
  const row = (stat: string, scope: string) => rows.find((r) => r.stat === stat && r.scope === scope);
  assert.equal(row('pre-call', 'vs-open')!.n, 1, 'the limp-call is not counted vs open');
  assert.equal(row('pre-call', 'vs-iso')!.user, 1);
  assert.equal(row('iso', 'vs-limp')!.user, 1);
  assert.ok(Math.abs(row('iso', 'vs-limp')!.solver - 0.3) < 1e-12);
  assert.equal(statLabel('pre-reraise', 'vs-iso'), 'Limp-reraise % vs iso');
});
