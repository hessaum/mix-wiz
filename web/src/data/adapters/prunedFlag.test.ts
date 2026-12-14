// The multiway exporter's `pruned: true` action flag (serialized only when true): the action's child was not exported
// (line reach below the exporter threshold) but the line CONTINUES in the engine — e.g. a blind-vs-blind closing call
// that goes on to the draw — so no surface may present it as a pot-ending / equity-leaf terminal or a showdown.
// Fixture: test/fixtures/pruned/sixmax_deuce_3max_cash_100bb.json (gen_pruned.py: the synthetic contract-C 3-max fixture
// re-exported with the flags; every strategy number is invented).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SixMaxFile } from '../loaders.ts';
import { makeMwAdapter } from '../adapters/mw.ts';

const read = (dir: string) => JSON.parse(readFileSync(new URL(`../../../test/fixtures/${dir}/sixmax_deuce_3max_cash_100bb.json`, import.meta.url), 'utf8')) as SixMaxFile;
const flagged = read('pruned');
const legacy = read('limp');
const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
const mw = makeMwAdapter(flagged, { sol });

const bvbCallAt = (ad = mw) => {
  const n = ad.node('1011')!;
  return { node: n, idx: n.actions.findIndex((a) => a.key === 'call') };
};

test('pruned flag: types and the fixture carry it only on low-reach continuations', () => {
  const acts = Object.values(flagged.tree).flatMap((n) => n.actions);
  assert.equal(acts.filter((a) => a.pruned === true).length, 17);
  assert.ok(acts.every((a) => a.pruned === undefined || a.pruned === true), 'serialized only when true');
  assert.ok(acts.filter((a) => a.pruned).every((a) => !flagged.tree[String(a.to)]), 'a flagged child is never exported');
});

test('pruned flag: the adapter marks flagged actions pruned (continues, flagged) and keeps hand ends as they are', () => {
  assert.deepEqual(mw.betToMismatches(), []);
  // same split as the unflagged legacy fixture: the inference and the flags agree on this tree
  assert.deepEqual(mw.missingCounts(), { terminal: 6, closed: 1, pruned: 17 });
  assert.deepEqual(makeMwAdapter(legacy, { sol }).missingCounts(), { terminal: 6, closed: 1, pruned: 17 });
  assert.deepEqual(mw.prunedFlags(), { flagged: 17, overridden: 0, inferred: 0, flaggedPresent: 0, unflaggedEnds: 0 });
  assert.deepEqual(makeMwAdapter(legacy, { sol }).prunedFlags(), { flagged: 0, overridden: 0, inferred: 17, flaggedPresent: 0, unflaggedEnds: 0 });
  // the blind-vs-blind closing call: pruned, goes on to the draw, never the equity leaf / a hand end
  const { node, idx } = bvbCallAt();
  assert.deepEqual(node.actions[idx].child, { state: 'pruned', id: null, continues: 'draw', flagged: true });
  assert.ok(node.notes.includes('mw-pruned-children'));
  assert.ok(!node.notes.includes('mw-equity-leaf'));
  // a raise with a cut child: pruned, but not "to the draw"
  assert.deepEqual(node.actions.find((a) => a.key === 'raise:9')!.child, { state: 'pruned', id: null, flagged: true });
  // unflagged missing children keep their meaning: BTN vs BB flat → all-in equity leaf; folds → hand over; post-draw call → showdown
  assert.equal(mw.node('110')!.actions.find((a) => a.key === 'call')!.child.state, 'closed');
  assert.ok(mw.node('110')!.notes.includes('mw-equity-leaf'));
  assert.equal(mw.node('1011')!.actions.find((a) => a.key === 'fold')!.child.state, 'terminal');
  assert.deepEqual(mw.node('1010001')!.actions.map((a) => [a.key, a.child.state, a.child.flagged ?? false]), [['allin', 'pruned', true], ['call', 'terminal', false], ['fold', 'terminal', false]]);
  // draw-node continuations are flagged too
  assert.ok(mw.node('1010')!.actions.filter((a) => a.key !== 'pat').every((a) => a.child.state === 'pruned' && a.child.flagged));
});

test('pruned flag: authoritative over the inference (closing call / fold flagged in a file without BvB metadata)', () => {
  // without `limp.post_draw_bvb` the inference alone calls the closing BvB call the equity leaf ('closed')
  const noMeta = { ...legacy, limp: { sb_complete: true, post_draw_bvb: false }, post_draw: false } as SixMaxFile;
  const inferred = makeMwAdapter(noMeta, { sol });
  assert.equal(bvbCallAt(inferred).node.actions[bvbCallAt(inferred).idx].child.state, 'closed');
  const withFlag = makeMwAdapter({ ...flagged, limp: { sb_complete: true, post_draw_bvb: false }, post_draw: false } as SixMaxFile, { sol });
  const { node, idx } = bvbCallAt(withFlag);
  assert.deepEqual(node.actions[idx].child, { state: 'pruned', id: null, continues: 'draw', flagged: true });
  assert.equal(withFlag.prunedFlags().overridden, 1);
  // a flag on an action the inference calls a hand end (contrived: the SB fold) still wins
  const tree = structuredClone(flagged.tree);
  tree['10'].actions.find((a) => a.kind === 'fold')!.pruned = true;
  const foldFlag = makeMwAdapter({ ...flagged, tree }, { sol });
  assert.equal(foldFlag.node('10')!.actions.find((a) => a.key === 'fold')!.child.state, 'pruned');
  assert.equal(foldFlag.prunedFlags().overridden, 1);
  // an inconsistent flag on an exported child: the child is shown (data wins) and counted
  const tree2 = structuredClone(flagged.tree);
  tree2['101'].actions.find((a) => a.kind === 'check')!.pruned = true;
  const present = makeMwAdapter({ ...flagged, tree: tree2 }, { sol });
  assert.deepEqual(present.node('101')!.actions.find((a) => a.key === 'check')!.child, { state: 'node', id: '1010' });
  assert.equal(present.prunedFlags().flaggedPresent, 1);
});

test('pruned flag: in a file that carries flags an unflagged missing child is a hand end, never pruned', () => {
  // drop the flag of the raise whose child was cut (betting still open: the inference alone says pruned)
  const tree = structuredClone(flagged.tree);
  const raise = tree['1011'].actions.find((a) => a.kind === 'raise')!;
  delete raise.pruned;
  // and of a pre-draw-node action whose line closes with two seats in (a BvB closing call: hand end = the draw leaf)
  const call = tree['1011'].actions.find((a) => a.kind === 'call')!;
  delete call.pruned;
  const ad = makeMwAdapter({ ...flagged, tree }, { sol });
  const n = ad.node('1011')!;
  assert.equal(n.actions.find((a) => a.key === 'raise:9')!.child.state, 'closed', 'two seats still in: the all-in draw-equity leaf');
  assert.equal(n.actions.find((a) => a.key === 'call')!.child.state, 'closed');
  assert.equal(ad.prunedFlags().unflaggedEnds, 2, 'both were inferred pruned (betting open; the BvB call goes on to the post-draw subtree)');
  assert.equal(ad.prunedFlags().flagged, 15);
  // a draw-node continuation without its flag: the hand ends (terminal)
  const tree2 = structuredClone(flagged.tree);
  for (const a of tree2['1010'].actions) if (a.pruned) delete a.pruned;
  const ad2 = makeMwAdapter({ ...flagged, tree: tree2 }, { sol });
  assert.ok(ad2.node('1010')!.actions.filter((a) => a.key !== 'pat').every((a) => a.child.state === 'terminal'));
  // a file without any flag keeps the inference (legacy exports)
  assert.equal(makeMwAdapter(legacy, { sol }).node('1011')!.actions.find((a) => a.key === 'raise:9')!.child.state, 'pruned');
});
