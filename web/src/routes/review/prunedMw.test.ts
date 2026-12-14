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
import { createDerive } from '../../data/derive/index.ts';
import { analyzeHand, locate } from './analyze.ts';

const read = (dir: string) => JSON.parse(readFileSync(new URL(`../../../test/fixtures/${dir}/sixmax_deuce_3max_cash_100bb.json`, import.meta.url), 'utf8')) as SixMaxFile;
const flagged = read('pruned');
const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
const mw = makeMwAdapter(flagged, { sol });

/** The SB's call of the BB's 3bb iso over the SB limp: closes a blind-vs-blind pot that goes on to the draw. */
const BVB_CALL = ['@SB', 'l', 'r3', 'c'];

test('pruned flag: Review stops the line there as "continues, not exported", not as a finished hand', () => {
  const line = [...BVB_CALL, 'p', 'p'];
  const loc = locate(mw, line);
  assert.equal(loc.consumed, 4, 'BTN fold (@SB), SB limp, BB iso, SB call are placed');
  assert.deepEqual(loc.line, ['f', 'l', 'r3', 'c', 'p', 'p']);
  assert.equal(loc.actions[loc.consumed - 1].child.state, 'pruned');
  const d = createDerive(mw, null);
  const res = analyzeHand({ id: 't', source: 'manual', sol, heroSeat: 1, heroCards: null, heroClass: flagged.classes[0].slug, heroTiers: [], line, draws: [], at: 0 },
    { adapter: mw, offPath: (p) => d.offPath(p) });
  assert.ok(res.reasons.some((x) => /continues in the solver but is not exported \(low reach\)/.test(x)), res.reasons.join(' | '));
  assert.ok(!res.reasons.some((x) => /hand is over|post-draw not solved/.test(x)));
  assert.ok(res.steps.slice(loc.consumed).every((s) => s.outside));
});
