// Practice on the contract-C multiway fixture (SB complete + blind-vs-blind post-draw subtree; synthetic strategies):
// hands that reach the draw and post-draw nodes must play out without crashing, and the pot types see the limp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Drill } from '../../../contracts/practice.ts';
import { makeMwAdapter } from '../../../data/adapters/mw.ts';
import { createDerive } from '../../../data/derive/index.ts';
import { beginHand, currentNode, heroAct } from './hand.ts';
import { mwPotType } from './potTypes.ts';
import type { EngineEnv } from './types.ts';

const f = JSON.parse(readFileSync(new URL('../../../../test/fixtures/limp/sixmax_deuce_3max_cash_100bb.json', import.meta.url), 'utf8'));
const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
const adapter = makeMwAdapter(f, { sol });
const env: EngineEnv = { solKey: adapter.key, family: 'mw', game: 'deuce', adapter, derive: createDerive(adapter, null), cardModel: null, cardModelBorrowed: false, realCards: false, deal: null, examples: null };

const drill = (seat: string, potTypes: string[]): Drill => ({
  id: 'test:mw-limp', version: 1, name: 'mw limp', tags: [], createdAt: 0, updatedAt: 0, builtIn: false,
  sol: { family: 'mw', game: 'deuce', fmt: 'cash', depths: [100], seats: 3 },
  start: { kind: 'street', street: 'pre', potTypes }, hero: { seats: [seat], alternate: false },
  hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
  mode: { game: 'full', difficulty: 'standard', drawInput: 'count', input: 'actions', rng: 'off', pauseAfter: 'never', learning: false, autoNext: 'off', timebank: 0, handsPerSession: 25 },
  display: { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false },
} as Drill);

test('mw pot types: a limp before any raise is vs-limp; the limper facing the iso is limp-iso', () => {
  assert.equal(mwPotType([{ seat: 0, family: 'fold' }, { seat: 1, family: 'passive' }], 2), 'vs-limp');
  assert.equal(mwPotType([{ seat: 0, family: 'fold' }, { seat: 1, family: 'passive' }, { seat: 2, family: 'aggressive' }], 1), 'limp-iso');
  assert.equal(mwPotType([{ seat: 0, family: 'fold' }, { seat: 1, family: 'fold' }], 2), 'unopened');
});

test('mw fixture: SB limps and plays through the BvB draw and post-draw nodes (no crash, every hand ends)', async () => {
  let reachedPost = 0;
  let reachedDraw = 0;
  for (let i = 0; i < 24; i++) {
    const h = await beginHand(env, drill('SB', ['unopened']), { idx: i, sessionSeed: 11, depth: 100 });
    if (!h.ok) continue;
    let st = h.hand;
    for (let guard = 0; guard < 20 && st.status === 'hero'; guard++) {
      const node = currentNode(env, st)!;
      if (node.street === 'draw1') reachedDraw++;
      if (node.rows[0]?.space === 'post') reachedPost++;
      // the hero limps when it can, checks when it can, else takes the first action
      const pick = node.actions.find((a) => a.key === 'limp') ?? node.actions.find((a) => a.key === 'check' || a.key === 'pat') ?? node.actions[0];
      st = await heroAct(env, st, pick.family === 'draw' ? { kind: 'drawCount', k: pick.level as 0 | 1 | 2 | 3 } : { kind: 'action', key: pick.key }, { ms: 0 });
    }
    assert.equal(st.status, 'ended', `hand ${i} ends`);
    assert.ok(st.end, `hand ${i} has an end`);
  }
  assert.ok(reachedDraw > 0, 'some hands reach the hero draw decision');
  assert.ok(reachedPost > 0, 'some hands reach the post-draw betting node');
});

test('mw fixture: BB facing the SB limp is dealt as vs-limp', async () => {
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const h = await beginHand(env, drill('BB', ['vs-limp']), { idx: i, sessionSeed: 5, depth: 100 });
    if (!h.ok) continue;
    n++;
    assert.equal(h.hand.nodeId, '101');
  }
  assert.ok(n > 0, 'at least one vs-limp hand deals');
});
