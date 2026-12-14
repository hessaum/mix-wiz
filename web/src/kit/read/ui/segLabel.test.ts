import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitSegLabel } from './segLabel.ts';

test('fitSegLabel: falls back to shorter forms, never wider than the segment', () => {
  const ch = 6;
  assert.equal(fitSegLabel('Pat', '12.1%', 200, ch), 'Pat 12.1%');
  assert.equal(fitSegLabel('Pat', '12.1%', 58, ch), 'Pat 12.1%');
  assert.equal(fitSegLabel('Pat', '12.1%', 57, ch), 'Pat 12.1');
  assert.equal(fitSegLabel('Pat', '12.1%', 40, ch), 'P 12.1');
  assert.equal(fitSegLabel('Pat', '12.1%', 30, ch), '12.1');
  assert.equal(fitSegLabel('Pat', '12.1%', 20, ch), null);
  // two-char shorts have no initial form
  assert.equal(fitSegLabel('D1', '31.1%', 40, ch), '31.1');
  assert.equal(fitSegLabel('D1', '31.1%', 50, ch), 'D1 31.1');
  assert.equal(fitSegLabel('D1', '31.1%', 0, ch), null);
  assert.equal(fitSegLabel('D1', '31.1%', 100, 0), null);
});
