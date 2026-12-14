// Draw report scan (§2.7 `pots`) and pot-type labels against fullhand deuce cash 100.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFullAdapter, readRanges } from './fakeAdapters.test.ts';
import { drawCountOf, drawHistory, firstDrawNodes, potTypeOf } from './walk.ts';

type Fh = Parameters<typeof fakeFullAdapter>[1];
const full = readRanges<Fh>('fullhand_deuce_cash_100bb.json');
const pre = readRanges<{ classes: { slug: string }[]; class_weights: Record<string, number> }>('cash_100bb.json');
export const deuce100 = fakeFullAdapter({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, full, pre.classes.map((c) => pre.class_weights[c.slug]));

test('pot types (HU and TD)', () => {
  assert.equal(potTypeOf([], 'hu').label, 'Unopened');
  assert.equal(potTypeOf(['r', 'c'], 'hu').label, 'Single-raised');
  assert.equal(potTypeOf(['l', 'x'], 'hu').label, 'Limped');
  assert.equal(potTypeOf(['l', 'r', 'c'], 'hu').label, 'Limp-iso');
  assert.equal(potTypeOf(['r', 'r', 'c'], 'hu').label, '3-bet pot');
  assert.equal(potTypeOf(['l', 'r', 'r', 'c'], 'hu').label, 'Limp-3-bet');
  assert.equal(potTypeOf(['r', 'r', 'r', 'c'], 'hu').label, '4-bet pot');
  assert.equal(potTypeOf(['r', 'r', 'a', 'c'], 'hu').label, 'All-in pre');
  assert.equal(potTypeOf(['c', 'x'], 'td').label, 'Complete-check');
  assert.equal(potTypeOf(['c', 'r', 'c'], 'td').label, 'Complete-raise');
  assert.equal(potTypeOf(['r', 'r', 'r', 'c'], 'td').label, 'Capped');
  assert.equal(potTypeOf(['r', 'c'], 'hu').key, 'r.c');
});

test('OOP draw nodes of deuce cash 100 sit at the §0.3 pots', () => {
  const items = firstDrawNodes(deuce100);
  const pots = [...new Set(items.map((i) => i.node.potBb))].sort((a, b) => (a ?? 0) - (b ?? 0));
  // 2 × committed + 0.5: limped 1, SRP 3, isos 3.5 / 6, small 3-bet 7.5, limp-3-bets 10 / 17.5, 3-bet 10.2, 4-bets 16.8 / 22.8, all-in
  assert.deepEqual(pots, [2.5, 6.5, 7.5, 12.5, 15.5, 20.5, 20.9, 34.1, 35.5, 46.1, 200.5]);
  assert.ok(items.every((i) => i.node.actor?.label === 'BB'));
  const srp = items.find((i) => i.nodeId === '2474');
  assert.ok(srp);
  assert.equal(srp.pot.label, 'Single-raised');
  assert.deepEqual(srp.tokens, ['r', 'c']);
  const limped = items.find((i) => i.node.potBb === 2.5);
  assert.equal(limped?.pot.label, 'Limped');
});

test('draw history and counts', () => {
  assert.equal(drawCountOf('p'), 0);
  assert.equal(drawCountOf('d3'), 3);
  assert.equal(drawCountOf('r'), null);
  // walk the tree (root → open → call → BB draws 2) rather than hard-code node ids, which change with every re-solve
  const path: { nodeId: string; actionIdx: number; token: string }[] = [];
  let at: string | null = deuce100.rootId;
  for (const token of ['r', 'c', 'd2']) {
    const node = deuce100.node(at!);
    assert.ok(node, `node ${at}`);
    const actionIdx = node.actions.findIndex((a) => a.token === token);
    assert.ok(actionIdx >= 0, `${token} at ${at}`);
    path.push({ nodeId: node.id, actionIdx, token });
    at = node.actions[actionIdx].child.id;
  }
  assert.equal(path[2].nodeId, '2474', 'r-c reaches the SRP draw node');
  assert.equal(deuce100.node(path[2].nodeId)?.kind, 'draw');
  assert.deepEqual(drawHistory(deuce100, path), [{ seat: 1, label: 'BB', k: 2 }]);
});
