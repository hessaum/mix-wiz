// The multiway exporter's `pruned: true` action flag (serialized only when true): the action's child was not exported
// (line reach below the exporter threshold) but the line CONTINUES in the engine — e.g. a blind-vs-blind closing call
// that goes on to the draw — so no surface may present it as a pot-ending / equity-leaf terminal or a showdown.
// Fixture: test/fixtures/pruned/sixmax_deuce_3max_cash_100bb.json (gen_pruned.py: the synthetic contract-C 3-max fixture
// re-exported with the flags; every strategy number is invented).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SixMaxFile } from '../../data/loaders.ts';
import { makeMwAdapter } from '../../data/adapters/mw.ts';
import { lineEnd, takeAt } from './lineOps.ts';
import { actionTitle, blockedChildToast, childStateText } from '../LineStrip/model.ts';

const read = (dir: string) => JSON.parse(readFileSync(new URL(`../../../test/fixtures/${dir}/sixmax_deuce_3max_cash_100bb.json`, import.meta.url), 'utf8')) as SixMaxFile;
const flagged = read('pruned');
const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
const mw = makeMwAdapter(flagged, { sol });

/** The SB's call of the BB's 3bb iso over the SB limp: closes a blind-vs-blind pot that goes on to the draw. */
const BVB_CALL = ['@SB', 'l', 'r3', 'c'];

test('pruned flag: Study walker / LineStrip never treat it as a terminal', () => {
  const r = mw.resolve(BVB_CALL.slice(0, 3));
  assert.equal(r.status, 'ok');
  assert.equal(r.nodeId, '1011');
  const node = mw.node('1011')!;
  const idx = node.actions.findIndex((a) => a.key === 'call');
  const take = takeAt(mw, r.path, r.nodeId, r.path.length, idx);
  assert.equal(take?.kind, 'blocked', 'clicking the pruned call is blocked (toast), not an end card');
  // a URL line ending in the pruned call is not an end-of-hand line
  assert.equal(lineEnd(mw, BVB_CALL), null);
  // copy: continues to the draw, not exported, never "Hand over" / the equity leaf
  const title = actionTitle(node.actions[idx], 'mw', node.street);
  assert.match(title, /Line continues to the draw — not exported: public reach below 0\.03% \(exporter THR_PRE\)/);
  assert.doesNotMatch(title, /Hand over|equity leaf|showdown/);
  assert.match(blockedChildToast('pruned', 'mw', 'pre', 'draw') ?? '', /^Line continues to the draw — not exported/);
  assert.match(childStateText('pruned', 'mw', 'bet1'), /^Line continues — not exported: public reach below 0\.002% \(exporter THR_POST, post-draw subtree\)/);
});
