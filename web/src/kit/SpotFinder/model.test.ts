import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huFixture, makeDerive, mwFixture } from '../nav/__fixtures__/tree.ts';
import { mixAlong } from '../nav/reach.ts';
import type { PathStep, TreeAdapter } from '../../contracts/node.ts';
import { NEVER_REASON, PRUNED_REASON, drawFinder, mwFinder, type SpotEnv } from './model.ts';

function env(ad: TreeAdapter): SpotEnv {
  const d = makeDerive(ad);
  return {
    adapter: ad,
    offPath: (p) => d.offPath(p),
    mixAt: (p: PathStep[]) => {
      const last = p[p.length - 1];
      const id = last ? ad.node(last.nodeId)?.actions[last.actionIdx]?.child.id : ad.rootId;
      const n = id ? ad.node(id) : null;
      return n ? mixAlong(d, p, n) : [];
    },
  };
}

test('HU grid walks the tree: SRP row, BB draw cell, LP draw by BB count', () => {
  const f = drawFinder(env(huFixture()));
  const srp = f.rows.find((r) => r.pot === 'Single-raised');
  assert.ok(srp, 'single-raised row');
  assert.equal(srp.pre.label, 'BB vs open');
  assert.deepEqual(srp.oopDraw?.tokens, ['r', 'c']);
  const d2 = srp.ipDraws.find((c) => c.label === 'D2');
  assert.deepEqual(d2?.tokens, ['r', 'c', 'd2']);   // J acceptance: SRP × "LP draw D2" → n=r-c-d2
  const pat = srp.ipDraws.find((c) => c.label === 'Pat');
  assert.equal(pat?.disabled, NEVER_REASON);        // BB never stands pat in an SRP (fixture)
  assert.ok(srp.gridNodeId);
  assert.ok(f.rows.some((r) => r.pot === 'Limped'));
  assert.equal(f.rows[0].pot, 'Unopened');
  assert.equal(f.headers.ip, 'LP draw, after BB Pat · D1 · D2 · D3');   // full label, spans the 4 columns
});

test('multiway grid: RFI, vs open chips, pruned chips disabled', () => {
  const g = mwFinder(env(mwFixture()));
  assert.deepEqual(g.columns, ['RFI', 'UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']);
  const rfi = g.cells.get('0|RFI');
  assert.equal(rfi?.[0].situation, 'RFI');
  const hjVsUtg = g.cells.get('1|0');
  assert.equal(hjVsUtg?.[0].situation, 'vs open');
  assert.equal(hjVsUtg?.[0].chips[0].label, '3bb');
  const pruned = [...g.cells.values()].flat().flatMap((e) => e.chips).filter((c) => c.disabled === PRUNED_REASON);
  assert.ok(pruned.length > 0);
});

test('averaged LP draw cell enters through a BB draw that is actually played (not BB Pat)', async () => {
  const { makeAdapter, spread, DEUCE_PRE, HU_SOL } = await import('../nav/__fixtures__/tree.ts');
  const P = DEUCE_PRE.length;
  const dr = (to: string) => [0, 1, 2, 3].map((k) => ({ key: k ? `d${k}` : 'pat', token: k ? `d${k}` : 'p', label: k ? `Draw ${k}` : 'Pat', short: k ? `D${k}` : 'Pat', family: 'draw' as const, level: k, to }));
  const ad = makeAdapter({ ...HU_SOL, src: 'pre' }, [{ idx: 0, label: 'LP', stackBb: 100 }, { idx: 1, label: 'BB', stackBb: 100 }], [
    { id: 'a0', street: 'pre', kind: 'bet', seat: 0, pot: 1.5, actions: [
      { key: 'open', token: 'r', label: 'Open 2.5', short: 'R2.5', family: 'aggressive', level: 1, sizeBb: 2.5, to: 'a1' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'af' },
    ], strat: spread([0.5, 0.5], P, 1) },
    { id: 'a1', street: 'pre', kind: 'bet', seat: 1, pot: 3.5, toCall: 1.5, actions: [
      { key: 'call', token: 'c', label: 'Call', short: 'C', family: 'passive', to: 'a2' },
      { key: 'fold', token: 'f', label: 'Fold', short: 'F', family: 'fold', to: 'af' },
    ], strat: spread([0.9, 0.1], P, 2) },
    { id: 'a2', street: 'draw1', kind: 'draw', seat: 1, pot: 5, actions: dr('a3'), strat: spread([0, 0, 0.4, 0.6], P, 3), notes: [] },
    { id: 'a3', street: 'draw1', kind: 'draw', seat: 0, pot: 5, actions: dr('af'), strat: spread([0.3, 0.3, 0.4, 0], P, 4), notes: ['ip-averaged-over-oop-draw'] },
    { id: 'af', street: 'pre', kind: 'terminal', seat: null, pot: 1.5, actions: [], terminal: { reason: 'fold' } },
  ], []);
  const f = drawFinder(env(ad));
  const srp = f.rows.find((r) => r.pot === 'Single-raised');
  assert.equal(srp?.ipDraws.length, 1);
  const c = srp!.ipDraws[0];
  assert.equal(c.disabled, null);
  assert.deepEqual(c.tokens, ['r', 'c', 'd3']);   // BB's most frequent draw, not Pat
  assert.equal(f.headers.ip, 'LP draw');   // one averaged column: no per-count suffix
});
