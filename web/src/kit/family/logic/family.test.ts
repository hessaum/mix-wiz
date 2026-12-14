// Unit tests of the family panels' pure logic (WP4; SPEC §7.1). Run: node --test src/kit/family/logic/family.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fmt, GameSlug } from '../../../contracts/ids.ts';
import { blockerDefinition, blockerRanksOf, blockerTierLocal, impossibleFooter, maxOf, myHandSentence, snowVisibleRows, vsDrawLabels } from './snow.ts';
import { classImpossible, SNOW_TIER_MASK, tierFeasible } from './snowFeasibility.ts';
import {
  TD_EQUIVALENCE_NOTE, equivalentPhrase, omittedStreets, orderRowKeys, strategyStreetOf, tdActionLabel, tdStreetShort, tdStreetTitle,
} from './tdSummary.ts';
import { seatChips, stepSeats } from './mwSeats.ts';

test('snow: blocker-tier definition per region, tier and my-hand sentence', () => {
  assert.equal(blockerDefinition('deuce'), 'Blocker tier = number of your 5 cards in 2–7 (0…4, where 4 means 4+)');
  assert.equal(blockerDefinition('a5'), 'Blocker tier = number of your 5 cards in A–5 (0…4, where 4 means 4+)');
  assert.equal(blockerDefinition('high'), 'Blocker tier = number of your 5 cards in T–A (0…4, where 4 means 4+)');
  assert.equal(blockerTierLocal('deuce', ['9s', '7d', '5c', '4h', '2c']), 4);
  assert.equal(blockerTierLocal('deuce', ['Ks', 'Qd', '9c', '8h', '2c']), 1);
  assert.equal(blockerTierLocal('a5', ['Ac', '2d', '3h', '4s', '5c']), 4);
  assert.deepEqual(blockerRanksOf('deuce', ['9s', '7d', '5c', '4h', '2c']), ['7', '5', '4', '2']);
  assert.equal(myHandSentence('Pat 9', 4, 0.934, 0.97), 'Pat 9 · blocker tier 4+: IP stands pat 93% with your blockers (OOP 97%).');
  assert.equal(myHandSentence('Pat 9', 2, null, null), 'Pat 9 · blocker tier 2: not in this table.');
  assert.deepEqual(vsDrawLabels('deuce'), ['vs Pat', 'vs D1', 'vs D2', 'vs D3']);
  assert.equal(vsDrawLabels('high')[0], 'vs made');
  assert.equal(maxOf([[0.01, 0.02]]), 0.05);
  assert.equal(maxOf([[0.2, 0.9], [0.4, Number.NaN]]), 0.9);
});

test('td summary: street titles, FL action headers, row order, omitted streets', () => {
  assert.equal(tdStreetTitle('preflop'), 'SB first action');
  assert.equal(tdStreetTitle('preflop_bb'), 'BB vs complete');
  assert.equal(tdStreetTitle('bet0_vs'), 'Facing a raise pre-draw');
  assert.equal(tdStreetTitle('draw1_oop'), 'BB draw 1');
  assert.equal(tdStreetTitle('draw1_ip'), 'SB draw 1');
  assert.equal(tdStreetTitle('bet1_oop'), 'Bet round 2 · BB');
  assert.equal(tdStreetTitle('bet3_vs'), 'Bet round 4 · facing a bet');
  assert.equal(tdStreetShort('bet2_ip'), 'Bet 3 · SB');
  assert.equal(tdActionLabel('call', 'preflop'), 'Complete');
  assert.equal(tdActionLabel('call', 'bet1_vs'), 'Call');
  assert.equal(tdActionLabel('draw2', 'draw1_oop'), 'Draw 2');
  assert.equal(tdActionLabel('fold', 'preflop'), 'Fold');
  assert.deepEqual(orderRowKeys(['m10', 'm2', 'm1'], null), ['m1', 'm2', 'm10']);
  assert.deepEqual(orderRowKeys(['b', 'c', 'a'], ['a', 'b', 'c']), ['a', 'b', 'c']);
  const om = omittedStreets(['preflop', 'draw1_oop', 'draw1_ip'], 1);
  assert.deepEqual(om.map((o) => o.key), ['draw2_oop', 'draw2_ip', 'draw3_oop', 'draw3_ip']);
  assert.match(om[0].reason, /late_draws = 1/);
  assert.deepEqual(omittedStreets([], 3), []);
  assert.equal(strategyStreetOf('bet0_vs'), 'pre');
  assert.equal(strategyStreetOf('bet2_oop'), 'bet2');
  assert.equal(strategyStreetOf('draw1_ip'), 'draw1');
  assert.equal(TD_EQUIVALENCE_NOTE, 'Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.');
  assert.equal(
    equivalentPhrase('td:deuce:cash:100', ['td:deuce:cash:25', 'td:deuce:cash:100', 'td:deuce:cash:200']),
    'Same strategy as Cash 25, 200bb (verified by hash).',
  );
  assert.equal(equivalentPhrase('td:deuce:mtt:10', ['td:deuce:mtt:10']), 'No other depth shares this strategy (verified by hash).');
  assert.equal(equivalentPhrase('x', null), null);
});

test('mw seat chips: availability and MTT-only / Cash-only tags', () => {
  const fmtsBySeats: Record<number, Fmt[]> = { 3: ['mtt'], 4: ['mtt'], 5: ['mtt'], 6: ['cash', 'mtt'], 7: ['cash', 'mtt'], 8: ['cash'] };
  const catalog = {
    seats: (g: GameSlug) => (g === 'deuce' ? [3, 4, 5, 6, 7, 8] : [6, 7, 8]),
    fmts: (_f: string, _g: GameSlug, seats?: number) => fmtsBySeats[seats ?? 6] ?? [],
  };
  const chips = seatChips(catalog, 'deuce', '2-7');
  assert.deepEqual(chips.map((c) => c.tag), ['MTT only', 'MTT only', 'MTT only', null, null, 'Cash only']);
  assert.ok(chips.every((c) => c.available));
  const a5 = seatChips(catalog, 'a5', 'A-5');
  assert.deepEqual(a5.filter((c) => !c.available).map((c) => c.seats), [3, 4, 5]);
  assert.equal(a5[0].reason, 'No A-5 3-max solution');
  assert.equal(stepSeats(a5, 6, 1), 7);
  assert.equal(stepSeats(a5, 6, -1), null);
  assert.equal(stepSeats(chips, 8, 1), null);
});

test('snow: impossible classes hidden, unreachable class × blocker-tier cells flagged', () => {
  // archie pre1 (prior 0) has no hands at all → hidden and counted
  assert.equal(classImpossible('archie', 1), true);
  const slugs = Array.from({ length: 12 }, (_, i) => `pre${i}`);
  const w = Object.fromEntries(slugs.map((s) => [s, s === 'pre1' ? 0 : 0.1]));
  const vis = snowVisibleRows(slugs, w, (i) => classImpossible('archie', i));
  assert.equal(vis.hidden, 1);
  assert.equal(vis.keep.includes(1), false);
  assert.equal(impossibleFooter(vis.hidden), '1 impossible class hidden (weight 0)');
  assert.equal(impossibleFooter(2), '2 impossible classes hidden (weight 0)');
  assert.equal(impossibleFooter(0), '');
  // prior 0 alone also hides a class
  assert.equal(snowVisibleRows(['a', 'b'], { a: 0, b: 1 }, () => false).hidden, 1);
  // deuce: every Pat 7 hand and every 1-card draw to 7 hand has 4+ cards in 2–7
  for (const t of [0, 1, 2, 3]) { assert.equal(tierFeasible('deuce', 0, t), false); assert.equal(tierFeasible('deuce', 4, t), false); }
  assert.equal(tierFeasible('deuce', 0, 4), true);
  // Pat 9: tiers 3 and 4+ only; trash / 3+ draw: every tier
  assert.deepEqual([0, 1, 2, 3, 4].map((t) => tierFeasible('deuce', 2, t)), [false, false, false, true, true]);
  assert.deepEqual([0, 1, 2, 3, 4].map((t) => tierFeasible('deuce', 10, t)), [true, true, true, true, true]);
  // class counts match the humc files
  assert.equal(SNOW_TIER_MASK.deuce?.length, 11);
  assert.equal(SNOW_TIER_MASK.archie?.length, 12);
  // unknown game / class → assume feasible
  assert.equal(tierFeasible('badugi', 0, 0), true);
});
