import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionSubText } from './model.ts';
import { betToLabel } from '../../data/adapters/fhTree.ts';
import { actionText } from '../read/lib/model.ts';
import type { ActionView } from '@contracts';

const bet: ActionView = { key: 'bet:150', token: 'b150', label: betToLabel('Bet 10.8 (150% pot)'), short: 'B150', family: 'aggressive', level: 5, sizeBb: 10.75, potPct: 150, srcIdx: 0, child: { state: 'node', id: '1' } };

test('post-draw bet labels spell out the cumulative to-amount and keep the % pot as secondary text', () => {
  assert.equal(bet.label, 'Bet to 10.8 (150% pot)');
  assert.equal(actionText(bet, 'bb'), 'Bet to 10.8');
  assert.equal(actionSubText(bet, 'bb'), '150%');
  assert.equal(actionText(bet, 'pot'), 'Bet 150%');
  assert.equal(actionSubText(bet, 'pot'), null);
});

test('betToLabel leaves other labels alone', () => {
  assert.equal(betToLabel('Bet to 10.8 (150% pot)'), 'Bet to 10.8 (150% pot)');
  assert.equal(betToLabel('Raise to 33.0'), 'Raise to 33.0');
});

test('actionSubText: none for draws, TD (no potPct) and non-bb units', () => {
  assert.equal(actionSubText({ family: 'draw', potPct: null }, 'bb'), null);
  assert.equal(actionSubText({ family: 'aggressive', potPct: null }, 'bb'), null);
  assert.equal(actionSubText({ family: 'aggressive', potPct: 75 }, 'sb'), null);
});
