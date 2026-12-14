// Class × blocker-tier counts from the shipped deuce pre table (§0.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { classTierCounts, dealWeightedByTier } from './tiers.ts';

const RANGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../public/ranges');

test('deuce: Pat 7 and 1-card draws to 7 exist only at tier 4+', () => {
  const table = new Uint8Array(readFileSync(path.join(RANGES, 'deuce_humc_pre.bin')));
  const counts = classTierCounts('deuce', table, 11);
  const total = counts.flat().reduce((a, b) => a + b, 0);
  assert.ok(total > 0 && total <= 2598960);
  // class order: pat7, pat8, pat9, pat10, draw1_7 …
  assert.deepEqual(counts[0].slice(0, 4), [0, 0, 0, 0]);
  assert.ok(counts[0][4] > 0);
  assert.deepEqual(counts[4].slice(0, 4), [0, 0, 0, 0]);
  assert.ok(counts[3].slice(0, 4).some((n) => n > 0), 'Pat 10 has lower tiers');
});

test('deal-weighted mean skips impossible cells', () => {
  const v = [[0, 0, 0, 0, 0.95], [0.2, 0.4, 0.6, 0.8, 1]];
  const n = [[0, 0, 0, 0, 10], [10, 10, 10, 10, 30]];
  const m = dealWeightedByTier(v, n);
  assert.deepEqual(m.slice(0, 4), [0.2, 0.4, 0.6, 0.8]);
  assert.ok(Math.abs((m[4] as number) - (10 * 0.95 + 30) / 40) < 1e-12);
});
