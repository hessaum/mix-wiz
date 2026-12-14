import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cumulate, linear, niceStep, niceTicks, tickLabel } from './scale.ts';

test('niceStep', () => {
  assert.equal(niceStep(1, 5), 0.2);
  assert.equal(niceStep(100, 4), 25);
  assert.equal(niceStep(7, 5), 2);
  assert.equal(niceStep(0, 5), 1);
});

test('niceTicks covers the data with round ticks', () => {
  assert.deepEqual(niceTicks(0, 1, 5), { domain: [0, 1], ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] });
  const t = niceTicks(-0.37, 1.21, 4);
  assert.ok(t.domain[0] <= -0.37 && t.domain[1] >= 1.21);
  assert.deepEqual(t.ticks, [-0.5, 0, 0.5, 1, 1.5]);
  const flat = niceTicks(3, 3);
  assert.ok(flat.domain[0] < 3 && flat.domain[1] > 3);
  assert.deepEqual(niceTicks(10, 200, 4).ticks, [0, 50, 100, 150, 200]);
});

test('linear, tickLabel, cumulate', () => {
  const f = linear([0, 10], [100, 0]);
  assert.equal(f(0), 100);
  assert.equal(f(5), 50);
  assert.equal(tickLabel(0.30000000000000004), '0.3');
  assert.equal(tickLabel(2500), '2.5k');
  assert.deepEqual(cumulate([0.1, 0.2, 0.3]).map((x) => Number(x.toFixed(3))), [0.1, 0.3, 0.6]);
});
