// Draw report (§2.7 pots) numbers against fullhand deuce cash 100 (node 2474 D2 54.7 / D3 45.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDerive } from './fakeAdapters.test.ts';
import { deuce100 } from './walk.test.ts';
import { potRows, weightedByKey } from './pots.ts';

const pct = (v: number | undefined | null) => Math.round((v ?? NaN) * 1000) / 10;

test('pots rows: SRP BB draw mix and LP draw averaged over BB draws', () => {
  const rows = potRows(deuce100, fakeDerive(deuce100));
  assert.equal(rows.length, 15); // 10 pot sizes (3-bet lattice, two iso sizes); all-in pre is reached from 5 raise lines
  const srp = rows.find((r) => r.nodeId === '2474');
  assert.ok(srp);
  assert.equal(srp.pot.label, 'Single-raised');
  assert.equal(srp.potBb, 6.5);
  const by = new Map(srp.oop.actions.map((a, i) => [a.key, srp.oop.mix[i]]));
  assert.equal(pct(by.get('d2')), 54.7);
  assert.equal(pct(by.get('d3')), 45.3);
  assert.equal(pct(by.get('pat')), 0);
  assert.ok(srp.ip);
  assert.ok(Math.abs(srp.ip.mix.reduce((s, v) => s + v, 0) - 1) < 1e-6);
  // SRP is the most common pot: open 49.7% × BB call share 53.8%
  assert.ok(srp.reach != null && Math.abs(srp.reach - 0.497 * 0.538) < 0.002, `reach ${srp.reach}`);
  assert.ok(rows.every((r) => (r.reach ?? 0) <= srp.reach!), 'SRP has the largest reach');
  const total = rows.reduce((s, r) => s + (r.reach ?? 0), 0);
  assert.ok(total > 0.25 && total <= 0.35, `total reach ${total}`);
});

test('weightedByKey averages by reach', () => {
  const a = { key: 'x', token: 'x', label: 'x', short: 'x', family: 'draw' as const, level: 0, sizeBb: 0, potPct: null, srcIdx: 0, child: { state: 'node' as const, id: null } };
  const m = weightedByKey([{ reach: 3, actions: [a], values: [1] }, { reach: 1, actions: [a], values: [0] }]);
  assert.equal(m.get('x'), 0.75);
});
