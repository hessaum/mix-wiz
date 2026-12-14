import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bpOf, cycleView, defaultReport, matrixOrTable, nextLayout, panelSizesUpdate, tabForDigit, tabsFor } from './model.ts';

test('tabs per family; tab 5 only for rc / td', () => {
  assert.equal(tabForDigit('rc', 5), 'snow');
  assert.equal(tabForDigit('td', 5), 'summary');
  assert.equal(tabForDigit('hu', 5), null);
  assert.equal(tabsFor('hu', null).length, 4);
  assert.deepEqual(tabsFor('rc', null).map((t) => t.label), ['Strategy', 'Ranges', 'Composition', 'Reports', 'Snow']);
});

test('view cycling skips disabled views, both directions', () => {
  const en = new Set(['s', 'ev', 'rng']);
  const on = (v: string) => en.has(v);
  assert.equal(cycleView('s', on), 'ev');
  assert.equal(cycleView('ev', on), 'rng');
  assert.equal(cycleView('rng', on), 's');
  assert.equal(cycleView('s', on, -1), 'rng');
  assert.equal(cycleView('cmp', on), 's');
});

test('default reports, layouts, breakpoints, matrix/table', () => {
  assert.equal(defaultReport({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }), 'pots');
  assert.equal(defaultReport({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' }), 'depth');
  assert.equal(defaultReport({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 }), 'positions');
  assert.equal(defaultReport({ family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }), 'streets');
  assert.equal(nextLayout('wide-m'), 'split');
  assert.equal(bpOf(1440), 'xl');
  assert.equal(bpOf(390), 'xs');
  assert.equal(bpOf(1000), 'md');
  assert.equal(matrixOrTable(null, 'auto', 'xs'), 't');
  assert.equal(matrixOrTable(null, 'auto', 'xl'), 'm');
  assert.equal(matrixOrTable('m', 't', 'xs'), 'm');
  assert.equal(matrixOrTable('c', 't', 'xs'), 'm', 'w=c (Card Matrix) renders in the matrix slot');
});

test('pane widths persist in memory.panels; only a reset to the preset forgets them', () => {
  const preset = [420, 640, 340];
  const a = panelSizesUpdate({}, 'study.split.M', preset, [0.5, 0.3, 0.2]);
  assert.deepEqual(a, { 'study.split.M': [0.5, 0.3, 0.2] });
  // a drag elsewhere: stored (rounded), other keys untouched
  const b = panelSizesUpdate({ ...a, other: [1, 1] }, 'study.split.M', preset, [0.55555555, 0.25, 0.19444445]);
  assert.deepEqual(b['study.split.M'], [0.5556, 0.25, 0.1944]);
  assert.deepEqual(b.other, [1, 1]);
  // the same fractions again (e.g. a late echo) keep the stored width: no jump back to the preset
  assert.deepEqual(panelSizesUpdate(a, 'study.split.M', preset, [0.5, 0.3, 0.2]), a);
  // Split's reset reports its defaultSizes (the preset, normalised): forget the key
  assert.deepEqual(panelSizesUpdate(a, 'study.split.M', preset, [420 / 1400, 640 / 1400, 340 / 1400]), {});
  // wrong pane count or junk values are ignored
  assert.deepEqual(panelSizesUpdate({}, 'k', [1, 1], [0.5, 0.3, 0.2]), {});
  assert.deepEqual(panelSizesUpdate({}, 'k', [1, 1], [Number.NaN, 1]), {});
});
