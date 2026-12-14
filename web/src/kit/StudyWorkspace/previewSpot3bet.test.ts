// previewSpot (the Study preview's preflop spot of a line) for the engine 3-bet sizes, on the synthetic fixture in
// test/fixtures/threebet/ (gen_threebet.py): the canonical lines the HU pre adapter writes map to their RangeFile tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { RangeFile } from '../../data/loaders.ts';
import { HU_PRE_SPOT_NODE, huPreSpotLine, makeHuPreAdapter } from '../../data/adapters/huPre.ts';
import { previewSpot } from './lineOps.ts';

const rf = JSON.parse(readFileSync(new URL('../../../test/fixtures/threebet/a5_cash_100bb.json', import.meta.url), 'utf8')) as RangeFile;

test('previewSpot: the small 3-bet, the BB jam and the two iso sizes from the adapter lines', () => {
  const pre = makeHuPreAdapter(rf, { sol: { family: 'hu', game: 'a5', fmt: 'cash', depth: 100, src: 'pre' }, fullExists: false });
  const sizes = { iso: [3.5, 6], threeBet: [9.3, 6.9], threeBetJam: true, depth: 100 };
  let n = 0;
  for (const spot of Object.keys(HU_PRE_SPOT_NODE) as (keyof typeof HU_PRE_SPOT_NODE)[]) {
    const line = huPreSpotLine(pre, spot);
    if (!line) continue;
    assert.equal(previewSpot(line, sizes), spot, `${spot} ${line.join('-')}`);
    n++;
  }
  assert.equal(n, 8);
  // without the sizes a sized 3-bet line is not told apart (no preview); the legacy lines keep their spots
  assert.equal(previewSpot(['r', 'r6.9']), null);
  assert.equal(previewSpot(['r', 'a']), null);
  assert.equal(previewSpot(['r', 'r']), 'opener_vs_3bet');
  assert.equal(previewSpot(['r', 'r'], sizes), 'opener_vs_3bet_small', 'unsized r picks the smaller 3-bet');
  assert.equal(previewSpot(['l', 'r6'], [3.5, 6]), 'opener_vs_iso_big', 'the legacy iso-size list still works');
  assert.equal(previewSpot(['r', 'a'], { threeBet: [10, 8.8], threeBetJam: false, depth: 10 }), 'opener_vs_3bet', 'an all-in 3-bet');
  assert.equal(previewSpot(['r', 'a'], { threeBet: [9.3], threeBetJam: false, depth: 100 }), null, 'no jam, no all-in 3-bet: no spot');
});
