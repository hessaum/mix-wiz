// Lab Next-draw map mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextDrawCells } from './nextDraw.ts';

test('per-suit cells: p passes through, tier −1 → null, NaN equity → null, opponent-held (p = 0) and held / dead cards blocked', () => {
  const hand = ['7s', '5d', '4c', '3h', '9s'];
  const out = nextDrawCells([
    { rank: 2, suit: 0, tier: 0, equity: 0.62, p: 0.03 },          // 2c: live
    { rank: 7, suit: 3, tier: -1, equity: NaN, p: 0 },             // 7s: P1 holds it
    { rank: 8, suit: 1, tier: 1, equity: NaN, p: 0 },              // 8d: an exact opponent holds it
    { rank: 13, suit: 2, tier: 6, equity: 0.21, p: 0.025 },        // Kh: dead
  ], hand, ['Kh']);
  assert.deepEqual(out[0], { rank: 2, suit: 0, tier: 0, mix: null, equity: 0.62, blocked: false, p: 0.03 });
  assert.deepEqual(out[1], { rank: 7, suit: 3, tier: null, mix: null, equity: null, blocked: true, p: 0 });
  assert.equal(out[2].blocked, true, 'p = 0 is not catchable even though the card is not P1\'s or dead');
  assert.equal(out[2].equity, null);
  assert.equal(out[2].tier, 1);
  assert.equal(out[3].blocked, true, 'dead card');
  assert.ok(out.every((c) => c.equity == null || Number.isFinite(c.equity)), 'no NaN reaches the map');
});

test('per-rank cells: blocked only when every suit is gone or p = 0; cells without p keep p absent', () => {
  const out = nextDrawCells([
    { rank: 7, suit: null, tier: 2, equity: 0.4 },                 // one 7 held, three live
    { rank: 14, suit: null, tier: 9, equity: 0.1, p: 0 },          // every A held by opponents
    { rank: 6, suit: null, tier: 3, equity: 0.5, p: 0.08 },
  ], ['7s', '5d', '4c', '3h', '9s'], []);
  assert.equal(out[0].blocked, false);
  assert.equal('p' in out[0], false);
  assert.equal(out[1].blocked, true);
  assert.equal(out[2].p, 0.08);
  const allSixes = nextDrawCells([{ rank: 6, suit: null, tier: 3, equity: 0.5 }], ['6c', '6d'], ['6h', '6s']);
  assert.equal(allSixes[0].blocked, true, 'all four suits held or dead');
});
