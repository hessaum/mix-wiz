// Mini-chart tick thinning (depth report small multiples: 12 depths in ~200 px must not overlap).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tickPlan, type XGroup } from './ticks.ts';

const PLOT = 206; // MiniLines: 240 − padL 26 − padR 8
const noOverlap = (ticks: string[], show: boolean[], plotW: number) => {
  const spacing = plotW / (ticks.length - 1);
  const widest = Math.max(...ticks.map((t) => t.length)) * 5.6 + 5;
  const idx = show.flatMap((v, i) => (v ? [i] : []));
  for (let k = 1; k < idx.length; k++) assert.ok((idx[k] - idx[k - 1]) * spacing >= widest, `ticks ${idx[k - 1]} and ${idx[k]} overlap`);
  return idx;
};

test('ticks: cash + MTT depth sweep is thinned without overlap, ends kept', () => {
  const ticks = ['25', '50', '100', '150', '200', '10', '20', '30', '40', '50', '75', '100'];
  const groups: XGroup[] = [{ label: 'Cash', from: 0, to: 4 }, { label: 'MTT', from: 5, to: 11 }];
  const show = tickPlan(ticks, groups, PLOT);
  const idx = noOverlap(ticks, show, PLOT);
  assert.equal(idx[0], 0);
  assert.equal(idx[idx.length - 1], 11);
  assert.ok(idx.length >= 5, `enough labels (${idx.length})`);
  assert.ok(idx.some((i) => i >= 5 && i < 11), 'MTT run gets an inner label');
});

test('ticks: few points all labelled; long labels thinned', () => {
  assert.deepEqual(tickPlan(['Pat', 'D1', 'D2', 'D3'], undefined, PLOT), [true, true, true, true]);
  const long = Array.from({ length: 12 }, (_, i) => `Cash ${i * 25}`);
  const show = tickPlan(long, undefined, PLOT);
  noOverlap(long, show, PLOT);
  assert.equal(show[0], true);
  assert.equal(show[11], true);
  assert.deepEqual(tickPlan([], undefined, PLOT), []);
  assert.deepEqual(tickPlan(['100'], undefined, PLOT), [true]);
});
