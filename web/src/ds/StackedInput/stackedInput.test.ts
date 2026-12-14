import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundaries, moveBoundary, setPart, to100 } from './math.ts';

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

test('to100: integer percentages summing to 100', () => {
  assert.deepEqual(to100([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(to100([0.811, 0.189, 0]), [81, 19, 0]);
  assert.deepEqual(to100([0, 0]), [100, 0]);
  assert.deepEqual(to100([]), []);
  assert.equal(sum(to100([0.257, 0.336, 0.412, 0.0])), 100);
});

test('setPart rebalances the others in proportion', () => {
  assert.deepEqual(setPart([50, 30, 20], 0, 80), [80, 12, 8]);
  assert.deepEqual(setPart([100, 0, 0], 0, 40), [40, 30, 30]);
  assert.deepEqual(setPart([50, 50], 1, 130), [0, 100]);
  for (let v = 0; v <= 100; v += 7) assert.equal(sum(setPart([25, 25, 25, 25], 2, v)), 100);
});

test('boundaries and moveBoundary keep other parts', () => {
  assert.deepEqual(boundaries([25, 35, 40]), [25, 60]);
  assert.deepEqual(moveBoundary([25, 35, 40], 0, 40), [40, 20, 40]);
  assert.deepEqual(moveBoundary([25, 35, 40], 1, 10), [25, 0, 75]);
  assert.deepEqual(moveBoundary([25, 35, 40], 1, 120), [25, 75, 0]);
});

test('setPart: typing parts in order lands exactly on what was typed', () => {
  // the component passes the parts typed so far (oldest first) as `locked`
  const type = (start: number[], edits: [number, number][]) => {
    let v = start;
    const locked: number[] = [];
    for (const [i, n] of edits) {
      v = setPart(v, i, n, locked);
      assert.equal(sum(v), 100);
      const at = locked.indexOf(i);
      if (at >= 0) locked.splice(at, 1);
      locked.push(i);
    }
    return v;
  };
  assert.deepEqual(type([100, 0, 0], [[0, 50], [1, 30], [2, 20]]), [50, 30, 20]);
  assert.deepEqual(type([100, 0, 0], [[2, 20], [0, 50], [1, 30]]), [50, 30, 20]);
  assert.deepEqual(type([25, 34, 41, 0], [[1, 25], [2, 50], [0, 25]]), [25, 25, 50, 0]);
  assert.deepEqual(type([25, 25, 25, 25], [[0, 10], [1, 20], [2, 30], [3, 40]]), [10, 20, 30, 40]);
  // retyping a field keeps the others that were typed
  assert.deepEqual(type([100, 0, 0], [[0, 50], [1, 30], [0, 60]]), [60, 30, 10]);
});

test('setPart with locked parts: overflow and all-locked fallbacks', () => {
  assert.deepEqual(setPart([50, 30, 20], 2, 30, [0, 1]), [40, 30, 30]); // the oldest locked part absorbs it
  assert.deepEqual(setPart([50, 30, 20], 2, 90, [0, 1]), [6, 4, 90]); // locked parts exceed the rest: scale them
  assert.deepEqual(setPart([60, 40, 0], 2, 10, [0]), [60, 30, 10]);
});
