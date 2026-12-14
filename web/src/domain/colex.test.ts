// WP0b: domain/colex.ts (SPEC §7.1): §0.3 vectors; unrank5(colex5(h)) == h for 10k random hands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDS_5, binom, colex5, unrank5 } from './colex.ts';
import { cardId } from './cards.ts';
import { sfc32 } from './rng.ts';

const idx = (s: string) => colex5(s.match(/../g)!.map(cardId));

test('colex5: §0.3 vectors', () => {
  assert.equal(idx('7c5d4h3s2c'), 16360);
  assert.equal(idx('8c7d4h3s2c'), 48630);
  assert.equal(idx('8s5d4c3h2s'), 81519);
  assert.equal(idx('8s5d4c3hKs'), 1551809);
  assert.equal(idx('7s5d4c3h9s'), 179086);
  assert.equal(idx('Kc7d4h3s2c'), 1092134);
  assert.equal(idx('AcAdAhAsKc'), 2598956);
  assert.equal(idx('Kc4d3h2sAc'), 1848157);
  assert.equal(idx('6c4d3h2sAc'), 1714226);
});

test('colex5: order-independent, extremes', () => {
  assert.equal(colex5([4, 3, 2, 1, 0]), 0);
  assert.equal(colex5([47, 48, 49, 50, 51]), HANDS_5 - 1);
  assert.equal(binom(52, 5), HANDS_5);
  assert.throws(() => colex5([1, 1, 2, 3, 4]));
  assert.throws(() => colex5([1, 2, 3, 4]));
});

test('unrank5(colex5(h)) == h for 10k random hands', () => {
  const rand = sfc32(7);
  for (let n = 0; n < 10000; n++) {
    const set = new Set<number>();
    while (set.size < 5) set.add(Math.floor(rand() * 52));
    const h = [...set].sort((a, b) => a - b);
    assert.deepEqual(unrank5(colex5(h)), h);
  }
  for (const i of [0, 1, 16360, 2598959]) assert.equal(colex5(unrank5(i)), i);
  assert.throws(() => unrank5(HANDS_5));
});
