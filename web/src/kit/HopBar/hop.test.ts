import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureCatalog } from '../nav/__fixtures__/catalog.ts';
import { gameNeighbours, hopDepth, hopFormat, hopSeats, hopSource, nearestDepth, withDepth } from './hop.ts';
import type { SolutionId } from '../../contracts/ids.ts';

const cat = fixtureCatalog();
const S1: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

test('nearestDepth: log distance, ties go deeper', () => {
  assert.equal(nearestDepth([50, 100, 150, 200], 125), 150);
  assert.equal(nearestDepth([20, 30, 50], 25), 30);
  assert.equal(nearestDepth([], 10), null);
  assert.equal(nearestDepth([10, 40], 20), 40); // |ln 2| tie → deeper
});

test('depth hop: ↓ from S1 → cash-50 (full kept); ↑↑ → 150 → 200; end → null', () => {
  assert.deepEqual(hopDepth(cat, S1, -1), { ...S1, depth: 50 });
  assert.deepEqual(hopDepth(cat, { ...S1, depth: 50 }, -1), { ...S1, depth: 25, src: 'pre' });
  const up1 = hopDepth(cat, S1, 1)!;
  assert.equal(up1.depth, 150);
  assert.equal(up1.src, 'full');
  const up2 = hopDepth(cat, up1, 1)!;
  assert.equal(up2.depth, 200);
  assert.equal(hopDepth(cat, up2, 1), null);
});

test('withDepth keeps full where it exists, else pre', () => {
  assert.equal(withDepth(cat, S1, 50).src, 'full');
  assert.equal(withDepth(cat, S1, 25).src, 'pre');
});

test('format and source hops', () => {
  const m = hopFormat(cat, S1)!;
  assert.equal(m.fmt, 'mtt');
  assert.equal(m.depth, 100);
  assert.equal(m.src, 'full');
  assert.equal(hopSource(cat, S1)!.src, 'pre');
  assert.equal(hopSource(cat, { ...S1, depth: 25, src: 'pre' }), null);
});

test('seats hop snaps the format', () => {
  const mw: SolutionId = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 };
  const five = hopSeats(cat, mw, -1)!;
  assert.equal(five.seats, 5);
  assert.equal(five.fmt, 'mtt');
  assert.equal(hopSeats(cat, mw, 1)!.seats, 7);
});

test('game neighbours wrap in display order', () => {
  const n = gameNeighbours(cat, S1);
  assert.ok(n.next && n.prev);
  assert.notEqual(n.next, 'deuce');
});
