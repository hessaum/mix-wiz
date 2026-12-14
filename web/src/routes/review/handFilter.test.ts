// WP6: Review › Hands filter string and table metrics (§2.10.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { HandRecord } from '../../contracts/practice.ts';
import { DEFAULT_SORT, formatHandFilter, handLoss, matchHand, parseHandFilter, parseSort, sortHands, worstGrade } from './handFilter.ts';

const { hands } = JSON.parse(readFileSync(new URL('./fixtures/history.json', import.meta.url), 'utf8')) as { hands: HandRecord[] };

test('fixture shape: 60 hands (§7.3): 57 over 3 sessions plus manual / paste hands', () => {
  assert.equal(hands.length, 60);
  const bySession = new Map<string, number>();
  for (const h of hands) if (h.sessionId) bySession.set(h.sessionId, (bySession.get(h.sessionId) ?? 0) + 1);
  assert.equal(bySession.size, 3);
  assert.equal([...bySession.values()].reduce((a, b) => a + b, 0), 57);
  assert.ok(hands.some((h) => h.source === 'manual') && hands.some((h) => h.source === 'paste'));
});

test('parse / format round trip, quoting and errors', () => {
  const s = 'source:practice session:s_1 starred game:deuce family:hu seat:BB round:draw1 decision:draw class:pat9 opp:2 grade:miss loss:0.1 from:2026-12-01 to:2026-12-06 line:"r2.5 c | d2 *" stat:pre-fold/vs-open status:partial';
  const p = parseHandFilter(s);
  assert.deepEqual(p.errors, []);
  assert.equal(formatHandFilter(p.filter), s);
  assert.deepEqual(parseHandFilter('nope:1 grade:awful line:"zz"').errors.length, 3);
  assert.deepEqual(parseHandFilter('').filter, {});
});

test('filters on the fixture', () => {
  const by = (s: string) => hands.filter((h) => matchHand(h, parseHandFilter(s).filter));
  const s2 = by('session:s_20261205_srp');
  assert.equal(s2.length, 25);
  const line = by('line:"r2.5 c | d2 *"');
  assert.ok(line.length > 0 && line.every((h) => h.sol.family === 'hu'));
  const bad = by('grade:miss');
  assert.ok(bad.length > 0);
  for (const h of bad) assert.ok(['miss', 'blunder', 'off'].includes(worstGrade(h)!));
  const mw = by('family:mw seat:BTN');
  assert.ok(mw.every((h) => h.sol.family === 'mw' && h.heroSeat === 3));
  const loss = by('loss:0.5');
  assert.ok(loss.every((h) => (handLoss(h) ?? 0) >= 0.5));
  assert.ok(by('stat:pat').length > 0);
});

test('default sort is EV loss desc, nulls last', () => {
  assert.deepEqual(parseSort(null), DEFAULT_SORT);
  const sorted = sortHands(hands, DEFAULT_SORT);
  const losses = sorted.map(handLoss);
  const firstNull = losses.indexOf(null);
  const numeric = (firstNull < 0 ? losses : losses.slice(0, firstNull)) as number[];
  for (let i = 1; i < numeric.length; i++) assert.ok(numeric[i - 1] >= numeric[i]);
  if (firstNull >= 0) assert.ok(losses.slice(firstNull).every((x) => x == null));
  assert.deepEqual(parseSort('score.asc'), { key: 'score', dir: 'asc' });
});
