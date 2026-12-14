// Report table helpers (§2.7): pinned rows stay on top, sort cycle, highlight trend, CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filteredLabel, nextSort, sortRows, toCsv, trendOf } from './table.ts';

const rows = [
  { key: 'b', v: 2, t: 'b' }, { key: '__all', pinned: 'all' as const, v: 9, t: 'all' }, { key: 'a', v: null as number | null, t: 'a' }, { key: 'c', v: 5, t: 'c' },
];
const cols = [{ key: 'v', title: 'V', num: (r: typeof rows[number]) => r.v }, { key: 't', title: 'T', text: (r: typeof rows[number]) => r.t }];

test('sortRows keeps pinned rows first and missing values last', () => {
  assert.deepEqual(sortRows(rows, cols, { key: 'v', dir: 'desc' }).map((r) => r.key), ['__all', 'c', 'b', 'a']);
  assert.deepEqual(sortRows(rows, cols, { key: 'v', dir: 'asc' }).map((r) => r.key), ['__all', 'b', 'c', 'a']);
  assert.deepEqual(sortRows(rows, cols, null).map((r) => r.key), ['__all', 'b', 'a', 'c']);
});

test('sort cycle and trend', () => {
  assert.deepEqual(nextSort(null, 'v'), { key: 'v', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'v', dir: 'desc' }, 'v'), { key: 'v', dir: 'asc' });
  assert.equal(nextSort({ key: 'v', dir: 'asc' }, 'v'), null);
  assert.equal(trendOf(0.5, 0.4), 'up');
  assert.equal(trendOf(0.39, 0.4), null);
  assert.equal(trendOf(0.3, 0.4), 'down');
  assert.equal(trendOf(null, 0.4), null);
});

test('csv and filtered label', () => {
  const csv = toCsv(cols, [{ key: 'x', v: 1.5, t: 'a, "b"' }]);
  assert.equal(csv.split('\n')[0], 'V,T');
  assert.match(csv, /"a, ""b"""/);
  assert.equal(filteredLabel(0.62), 'Filtered (62% of reach)');
});
