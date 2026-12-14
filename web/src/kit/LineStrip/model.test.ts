import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huFixture } from '../nav/__fixtures__/tree.ts';
import { blockedChildToast, buildColumns, childStateText, compactChip, fmtFreq, groupByStreet, stripLabel } from './model.ts';

const hu = huFixture();

test('columns and street groups with draw summary', () => {
  const r = hu.resolve(['r', 'c', 'd2']);
  const cols = buildColumns(r.path, hu.node(r.nodeId)!, (id) => hu.node(id));
  assert.equal(cols.length, 4);
  assert.ok(cols[3].isCurrent);
  const g = groupByStreet(cols, 'hu');
  assert.deepEqual(g.map((x) => x.label), ['Pre-draw', 'Draw']);
  assert.equal(g[1].drawSummary, 'BB D2 · LP ?');
  assert.deepEqual(cols.map(compactChip), ['LP Open 2.5', 'BB Call', 'BB D2', 'LP ?']);
});

test('labels, frequencies, child-state texts', () => {
  assert.equal(stripLabel({ key: 'bet:75', token: 'b75', label: 'Bet 3.75 (75% pot)', short: 'B75', family: 'aggressive', level: 3, sizeBb: 3.75, potPct: 75, srcIdx: 0, child: { state: 'node', id: 'x' } }), 'Bet 75%');
  assert.equal(fmtFreq(0.457), '45.7');
  assert.equal(fmtFreq(undefined), '—');
  assert.match(childStateText('pruned', 'mw'), /0\.03%/);
  assert.match(blockedChildToast('pruned', 'hu') ?? '', /^Pruned: reach below 0\.4%/);
  assert.equal(blockedChildToast('node', 'hu'), null);
});

test('mw pruned-line text: THR_PRE before the draw, THR_POST inside post-draw subtrees', () => {
  assert.match(childStateText('pruned', 'mw', 'pre'), /0\.03% \(exporter THR_PRE\)/);
  assert.match(childStateText('pruned', 'mw'), /THR_PRE/);
  assert.match(childStateText('pruned', 'mw', 'draw1'), /0\.002% \(exporter THR_POST, post-draw subtree\)/);
  assert.match(blockedChildToast('pruned', 'mw', 'bet1') ?? '', /THR_POST/);
  assert.match(childStateText('pruned', 'hu', 'bet1'), /0\.4%/);
});
