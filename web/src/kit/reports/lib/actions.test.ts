// Action grouping for report columns (§2.7 Actions [All | Grouped | Simple]) and verdict text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActionView } from '../../../contracts/node.ts';
import { groupMix, groupOf, verdictOf } from './actions.ts';

const a = (key: string, label: string, family: ActionView['family'], level: number, potPct: number | null = null): ActionView => ({ key, token: key, label, short: label, family, level, sizeBb: null, potPct, srcIdx: 0, child: { state: 'node', id: null } });

test('simple grouping merges draws and aggressive actions', () => {
  const acts = [a('pat', 'Pat', 'draw', 0), a('d1', 'Draw 1', 'draw', 1), a('d2', 'Draw 2', 'draw', 2)];
  const g = groupMix(acts, [0.2, 0.3, 0.5], 'simple', 'draw1');
  assert.deepEqual(g.map((x) => [x.group.key, +x.value.toFixed(2)]), [['pat', 0.2], ['draw', 0.8]]);
  assert.equal(groupOf(a('r3', 'Raise 3', 'aggressive', 3), 'simple').key, 'aggressive');
  assert.equal(groupOf(a('f', 'Fold', 'fold', 0), 'grouped').key, 'fold');
});

test('grouped post-draw bets bucket by pot fraction', () => {
  assert.equal(groupOf(a('b25', 'Bet 25%', 'aggressive', 1, 25), 'grouped', 'bet1').key, 'bet:small');
  assert.equal(groupOf(a('b100', 'Bet 100%', 'aggressive', 4, 100), 'grouped', 'bet1').key, 'bet:medium');
  assert.equal(groupOf(a('b150', 'Bet 150%', 'aggressive', 5, 150), 'grouped', 'bet1').key, 'bet:large');
});

test('verdicts', () => {
  assert.equal(verdictOf(['Pat', 'Draw 1'], [1, 0]), 'Always Pat');
  assert.match(verdictOf(['Pat', 'Draw 1'], [0.7, 0.3]), /^Mostly Pat/);
  assert.match(verdictOf(['Pat', 'Draw 1', 'Draw 2'], [0.4, 0.35, 0.25]), /^Mix/);
});
