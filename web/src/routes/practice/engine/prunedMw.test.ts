// The multiway exporter's `pruned: true` action flag (serialized only when true): the action's child was not exported
// (line reach below the exporter threshold) but the line CONTINUES in the engine — e.g. a blind-vs-blind closing call
// that goes on to the draw — so no surface may present it as a pot-ending / equity-leaf terminal or a showdown.
// Fixture: test/fixtures/pruned/sixmax_deuce_3max_cash_100bb.json (gen_pruned.py: the synthetic contract-C 3-max fixture
// re-exported with the flags; every strategy number is invented).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SixMaxFile } from '../../../data/loaders.ts';
import { makeMwAdapter } from '../../../data/adapters/mw.ts';
import type { Drill } from '../../../contracts/practice.ts';
import { createDerive } from '../../../data/derive/index.ts';
import { beginHand, heroAct } from './hand.ts';
import type { EngineEnv } from './types.ts';

const read = (dir: string) => JSON.parse(readFileSync(new URL(`../../../../test/fixtures/${dir}/sixmax_deuce_3max_cash_100bb.json`, import.meta.url), 'utf8')) as SixMaxFile;
const flagged = read('pruned');
const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
const mw = makeMwAdapter(flagged, { sol });

test('pruned flag: Practice ends such hands gracefully as pruned (no showdown, no equity leaf)', async () => {
  const env: EngineEnv = { solKey: mw.key, family: 'mw', game: 'deuce', adapter: mw, derive: createDerive(mw, null), cardModel: null, cardModelBorrowed: false, realCards: false, deal: null, examples: null };
  const drill = {
    id: 'test:mw-pruned', version: 1, name: 'mw pruned', tags: [], createdAt: 0, updatedAt: 0, builtIn: false,
    sol: { family: 'mw', game: 'deuce', fmt: 'cash', depths: [100], seats: 3 },
    start: { kind: 'street', street: 'pre', potTypes: ['limp-iso'] }, hero: { seats: ['SB'], alternate: false },
    hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
    mode: { game: 'full', difficulty: 'standard', drawInput: 'count', input: 'actions', rng: 'off', pauseAfter: 'never', learning: false, autoNext: 'off', timebank: 0, handsPerSession: 25 },
    display: { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false },
  } as Drill;
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const h = await beginHand(env, drill, { idx: i, sessionSeed: 7, depth: 100 });
    if (!h.ok || h.hand.nodeId !== '1011') continue;
    n++;
    const st = await heroAct(env, h.hand, { kind: 'action', key: 'call' }, { ms: 0 });
    assert.equal(st.status, 'ended');
    assert.equal(st.end?.kind, 'pruned');
    assert.match(st.end?.text ?? '', /^Line continues to the draw — not exported \(public reach below 0\.03%\); the practice hand stops here \(no showdown\)/);
    assert.deepEqual(st.unscoredExtra, ['pruned']);
    assert.equal(st.end?.heroNetBb ?? null, null, 'no pot result is invented for a line that continues');
  }
  assert.ok(n > 0, 'some limp-iso hands deal the SB at the iso');
});
