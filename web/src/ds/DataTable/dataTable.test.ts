import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byNumber, byText, nextSort, sortRows } from './sort.ts';

const rows = [
  { k: 'a', v: 3, t: 'pat10' }, { k: 'b', v: 1, t: 'pat9' }, { k: 'c', v: 3, t: 'pat7' }, { k: 'd', v: null as number | null, t: 'draw1_8' },
];

test('sortRows is stable in both directions', () => {
  assert.deepEqual(sortRows(rows, byNumber((r) => r.v), 'asc').map((r) => r.k), ['b', 'a', 'c', 'd']);
  assert.deepEqual(sortRows(rows, byNumber((r) => r.v), 'desc').map((r) => r.k), ['a', 'c', 'b', 'd']);
  assert.deepEqual(sortRows(rows, undefined, 'asc').map((r) => r.k), ['a', 'b', 'c', 'd']);
});

test('byNumber keeps missing values last in both directions', () => {
  const r2 = [{ k: 'x', v: NaN }, { k: 'a', v: 2 }, { k: 'n', v: null as number | null }, { k: 'b', v: -1 }];
  assert.deepEqual(sortRows(r2, byNumber((r) => r.v), 'asc').map((r) => r.k), ['b', 'a', 'x', 'n']);
  assert.deepEqual(sortRows(r2, byNumber((r) => r.v), 'desc').map((r) => r.k), ['a', 'b', 'x', 'n']);
  assert.deepEqual([...r2].sort(byNumber((r) => r.v)).map((r) => r.k).slice(0, 2), ['b', 'a']);
});

test('byText is numeric-aware', () => {
  assert.deepEqual(sortRows(rows, byText((r) => r.t), 'asc').map((r) => r.t), ['draw1_8', 'pat7', 'pat9', 'pat10']);
});

test('nextSort: new column descending, same column flips', () => {
  assert.deepEqual(nextSort(null, 'ev'), { key: 'ev', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'ev', dir: 'desc' }, 'ev'), { key: 'ev', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'ev', dir: 'asc' }, 'ev'), { key: 'ev', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'ev', dir: 'asc' }, 'name'), { key: 'name', dir: 'desc' });
});
