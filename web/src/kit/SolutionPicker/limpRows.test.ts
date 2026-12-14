// Picker glyphs and the Study preview spot for the contract-A limp / open-jam / two-iso shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHuEntries, setCapsIndex } from '../../data/catalog.ts';
import { capsOf } from './rows.ts';
import { previewSpot } from '../StudyWorkspace/lineOps.ts';

test('picker glyphs follow the caps index (limp, open-jam)', () => {
  setCapsIndex({ 'cash_20bb.json': 'lpj@2/6.5/14/3,4.5/10' });
  try {
    const e20 = buildHuEntries({ deuce: { abstraction_version: 2, iterations: 1, cash_depths: [20], mtt_depths: [] } }, [])[0];
    const glyphs = capsOf(e20).map((c) => c.glyph);
    assert.ok(glyphs.includes('L') && glyphs.includes('J'), `picker glyphs ${glyphs.join(',')}`);
  } finally {
    setCapsIndex(null);
  }
});

test('preview spot: open-jam and the two iso sizes', () => {
  assert.equal(previewSpot(['a']), 'bb_vs_openjam');
  assert.equal(previewSpot(['l', 'r4.5'], [3, 4.5]), 'opener_vs_iso_big');
  assert.equal(previewSpot(['l', 'r3'], [3, 4.5]), 'opener_vs_iso');
  assert.equal(previewSpot(['l', 'r']), 'opener_vs_iso');
});
