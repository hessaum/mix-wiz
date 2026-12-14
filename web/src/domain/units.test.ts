// WP0a: domain/units.ts (SPEC §7.1): orderActions, levelOf, STREET_LABEL, line-token helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HU_PRE_SIZES, LEVEL_ALLIN, huEvSum, opponentNodeEv, opponentEvNote, STREET_LABEL, bbLabel, compressFoldRuns, expandAtTokens, familyOfKind, levelOf, orderActions,
  displayLineToken, fmtMinus, parseLineToken, potPctFromLabel, splitLine, stripPotSuffix, type OrderableAction,
} from './units.ts';

const A = (key: string, family: OrderableAction['family'], sizeBb: number | null = null, level = 0, potPct: number | null = null): OrderableAction =>
  ({ key, family, sizeBb, level, potPct });

test('orderActions: aggressive by size desc (all-in first), then call, check, limp, then fold', () => {
  const out = orderActions([A('fold', 'fold'), A('limp', 'passive'), A('open', 'aggressive', 2.5, 3)]);
  assert.deepEqual(out.map((a) => a.key), ['open', 'limp', 'fold']); // HU root: Open 2.5, Limp, Fold
  const mw = orderActions([A('fold', 'fold'), A('call', 'passive', 3), A('raise:7.5', 'aggressive', 7.5, 2), A('raise:10.5', 'aggressive', 10.5, 4), A('allin', 'allin', 100, 7)]);
  assert.deepEqual(mw.map((a) => a.key), ['allin', 'raise:10.5', 'raise:7.5', 'call', 'fold']);
  const post = orderActions([A('check', 'passive'), A('bet:25', 'aggressive', 3.9, 1, 25), A('bet:150', 'aggressive', 10.8, 5, 150), A('bet:75', 'aggressive', 6.6, 3, 75)]);
  assert.deepEqual(post.map((a) => a.key), ['bet:150', 'bet:75', 'bet:25', 'check']);
  const draws = orderActions([A('d3', 'draw', 3, 3), A('pat', 'draw', 0, 0), A('d1', 'draw', 1, 1), A('d2', 'draw', 2, 2)]);
  assert.deepEqual(draws.map((a) => a.key), ['pat', 'd1', 'd2', 'd3']);
  const passive = orderActions([A('limp', 'passive'), A('check', 'passive'), A('call', 'passive')]);
  assert.deepEqual(passive.map((a) => a.key), ['call', 'check', 'limp']);
  // stable for ties and never mutates the input
  const input = [A('fold', 'fold'), A('x', 'passive')];
  orderActions(input);
  assert.deepEqual(input.map((a) => a.key), ['fold', 'x']);
});

test('levelOf: HU / RC preflop levels', () => {
  const pre = { street: 'pre' as const };
  assert.equal(levelOf({ kind: 'open', sizeBb: 2.5, potPct: null }, pre, 'hu'), 3);
  assert.equal(levelOf({ kind: 'iso', sizeBb: 4.5, potPct: null }, pre, 'hu'), 3);
  assert.equal(levelOf({ kind: '3bet', sizeBb: 8.5, potPct: null }, pre, 'hu'), 4);
  assert.equal(levelOf({ kind: '4bet', sizeBb: 19, potPct: null }, pre, 'rc'), 5);
  assert.equal(levelOf({ kind: 'jam', sizeBb: 100, potPct: null }, pre, 'hu'), LEVEL_ALLIN);
  assert.equal(levelOf({ kind: 'fold', sizeBb: null, potPct: null }, pre, 'hu'), 0);
  assert.equal(levelOf({ kind: 'call', sizeBb: 2.5, potPct: null }, pre, 'hu'), 0);
});

test('levelOf: post-draw bets by pot %, raises', () => {
  const post = { street: 'bet1' as const };
  const lv = (pct: number) => levelOf({ kind: 'bet', sizeBb: null, potPct: pct }, post, 'hu');
  assert.deepEqual([25, 50, 75, 100, 150].map(lv), [1, 2, 3, 4, 5]);
  assert.equal(levelOf({ kind: 'raise', sizeBb: 20, potPct: null }, { street: 'bet1', facingBet: true }, 'hu'), 5);
  assert.equal(levelOf({ kind: 'raise', sizeBb: 40, potPct: null }, { street: 'bet1', facingBet: true, raisesOnStreet: 1 }, 'hu'), 6);
  assert.equal(levelOf({ kind: 'allin', sizeBb: 100, potPct: null }, post, 'hu'), LEVEL_ALLIN);
});

test('levelOf: multiway spreads sizes over 2..5 (Raise 2 != Raise 3)', () => {
  const two = { street: 'pre' as const, aggSizes: [2, 3] };
  const l2 = levelOf({ kind: 'raise', sizeBb: 2, potPct: null }, two, 'mw');
  const l3 = levelOf({ kind: 'raise', sizeBb: 3, potPct: null }, two, 'mw');
  assert.deepEqual([l2, l3], [2, 4]);
  const four = { street: 'pre' as const, aggSizes: [7.5, 10.5, 15, 22] };
  assert.deepEqual([7.5, 10.5, 15, 22].map((s) => levelOf({ kind: 'raise', sizeBb: s, potPct: null }, four, 'mw')), [2, 3, 4, 5]);
  assert.equal(levelOf({ kind: 'allin', sizeBb: 100, potPct: null }, four, 'mw'), LEVEL_ALLIN);
});

test('levelOf: TD bet 2, first raise 3, second raise 5, cap 6; draws by count', () => {
  const b = { street: 'bet1' as const };
  assert.equal(levelOf({ kind: 'bet', sizeBb: 1, potPct: null }, b, 'td'), 2);
  assert.equal(levelOf({ kind: 'raise', sizeBb: 2, potPct: null }, { ...b, raisesOnStreet: 0 }, 'td'), 3);
  assert.equal(levelOf({ kind: 'raise', sizeBb: 3, potPct: null }, { ...b, raisesOnStreet: 1 }, 'td'), 5);
  assert.equal(levelOf({ kind: 'raise', sizeBb: 4, potPct: null }, { ...b, raisesOnStreet: 2 }, 'td'), 6);
  const d = { street: 'draw1' as const };
  assert.deepEqual([0, 1, 2, 3].map((k) => levelOf({ kind: 'draw', sizeBb: k, potPct: null }, d, 'hu')), [0, 1, 2, 3]);
  assert.equal(familyOfKind('draw'), 'draw');
  assert.equal(familyOfKind('limp'), 'passive');
  assert.equal(familyOfKind('3bet'), 'aggressive');
});

test('STREET_LABEL per family (§4.4.2)', () => {
  assert.equal(STREET_LABEL.hu.pre, 'Pre-draw');
  assert.equal(STREET_LABEL.hu.draw1, 'Draw');
  assert.equal(STREET_LABEL.hu.bet1, 'Post-draw');
  assert.equal(STREET_LABEL.hu.draw2, '—');
  assert.deepEqual(
    (['pre', 'draw1', 'bet1', 'draw2', 'bet2', 'draw3', 'bet3'] as const).map((s) => STREET_LABEL.td[s]),
    ['Pre-draw', 'Draw 1', 'Bet 2', 'Draw 2', 'Bet 3', 'Draw 3', 'Bet 4'],
  );
  assert.equal(STREET_LABEL.rc.bet1, 'Post-draw');
  assert.equal(STREET_LABEL.mw.pre, 'Pre-draw');
});

test('sizes, labels and tokens', () => {
  assert.deepEqual(HU_PRE_SIZES, { open: 2.5, threeBet: 8.5, fourBet: 19, iso: 4.5, limpThreeBet: 13 });
  assert.equal(bbLabel(2.5), '2.5bb');
  assert.equal(bbLabel(19, 10), 'all-in');
  assert.equal(potPctFromLabel('Bet 6.6 (75% pot)'), 75);
  assert.equal(potPctFromLabel('Raise to 3bb'), null);
  assert.equal(stripPotSuffix('Bet 1.0 (12% pot)'), 'Bet 1.0');
  assert.deepEqual(splitLine('r-c-d2'), ['r', 'c', 'd2']);
  assert.deepEqual(splitLine(''), []);
  assert.deepEqual(parseLineToken('r2.5'), { t: 'r', size: 2.5 });
  assert.deepEqual(parseLineToken('b75'), { t: 'b', pct: 75 });
  assert.deepEqual(parseLineToken('d3'), { t: 'd', n: 3 });
  assert.deepEqual(parseLineToken('@CO'), { t: '@', pos: 'CO' });
  assert.deepEqual(parseLineToken('~153069'), { t: '~', id: '153069' });
  assert.equal(parseLineToken('zz'), null);
});

test('@POS ⇄ explicit folds (6-max)', () => {
  const POS = ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  // all-fold order: the n-th actor after n folds (enough for these lines)
  const actorAt = (prefix: readonly string[]) => (prefix.every((t) => t === 'f') && prefix.length < POS.length ? POS[prefix.length] : null);
  assert.deepEqual(compressFoldRuns(['f', 'f', 'r3'], actorAt), ['@CO', 'r3']);
  assert.deepEqual(expandAtTokens(['@CO', 'r3'], actorAt), ['f', 'f', 'r3']);
  assert.deepEqual(compressFoldRuns(['f', 'f'], actorAt), ['f', 'f']); // trailing fold run stays explicit
  assert.equal(expandAtTokens(['@XX'], actorAt), null);
});

test('opponent node EV: HU full-hand has 0.5 bb dead SB, TD is zero-sum, others underived', () => {
  assert.equal(huEvSum('hu', 'full'), 0.5);
  assert.equal(huEvSum('td'), 0);
  assert.equal(huEvSum('hu', 'pre'), null);
  assert.equal(huEvSum('mw'), null);
  // node 1390 (deuce cash 100, r-c-d2-p): BB −0.86 → LP +1.36, not +0.86
  assert.ok(Math.abs((opponentNodeEv('hu', 'full', -0.86) ?? NaN) - 1.36) < 1e-9);
  assert.ok(Math.abs((opponentNodeEv('hu', 'full', 0.81) ?? NaN) - -0.31) < 1e-9);
  assert.equal(opponentNodeEv('td', undefined, 0.4), -0.4);
  assert.equal(opponentNodeEv('hu', 'full', null), null);
  assert.equal(opponentNodeEv('mw', undefined, 1), null);
  assert.match(opponentEvNote('hu', 'full'), /dead SB/);
  assert.match(opponentEvNote('td'), /zero-sum/);
});

test('fmtMinus: typographic minus for negatives, never "−0"', () => {
  assert.equal(fmtMinus(-100), '−100');
  assert.equal(fmtMinus(-26.62, 1), '−26.6');
  assert.equal(fmtMinus(12), '12');
  assert.equal(fmtMinus(-0.04, 1), '0.0');
  assert.equal(fmtMinus(null), '–');
  assert.equal(fmtMinus(undefined, 0, '—'), '—');
  assert.ok(!fmtMinus(-5).includes('-'));
});

test('displayLineToken rounds raise sizes to one decimal; other tokens unchanged', () => {
  assert.equal(displayLineToken('r6.625'), 'r6.6');
  assert.equal(displayLineToken('r10.75'), 'r10.8');
  assert.equal(displayLineToken('r3'), 'r3');
  assert.equal(displayLineToken('r2.5'), 'r2.5');
  for (const t of ['r', 'c', 'x', 'd2', 'b75', '@CO', 'p', 'f']) assert.equal(displayLineToken(t), t);
});
