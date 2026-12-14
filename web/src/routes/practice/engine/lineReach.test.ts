// Line starts behind an action played at 0% (offered but unused in the shipped files) never deal: the builder blocks
// them and the engine says why, instead of "no eligible spot in 6,000 deals".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SolutionId } from '../../../contracts/ids.ts';
import type { Drill } from '../../../contracts/practice.ts';
import { makeHuPreAdapter } from '../../../data/adapters/huPre.ts';
import { createDerive } from '../../../data/derive/index.ts';
import { beginHand } from './hand.ts';
import { linePath, lineUnreachableReason } from './sim.ts';
import type { EngineEnv } from './types.ts';

const RANGES = new URL('../../../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));

function envOf(file: string, sol: SolutionId): EngineEnv {
  const adapter = makeHuPreAdapter(raw(file), { sol, fullExists: false });
  return {
    solKey: 'hu:deuce', family: 'hu', game: 'deuce', adapter, derive: createDerive(adapter, raw('card_model.json')),
    cardModel: null, cardModelBorrowed: false, realCards: false, deal: null, examples: null,
  } as unknown as EngineEnv;
}

test('a line start behind a 0% action is unreachable (deuce MTT 10: LP never opens to 2; cash 100: LP never limps)', async () => {
  const mtt10 = envOf('mtt_10bb.json', { family: 'hu', game: 'deuce', fmt: 'mtt', depth: 10, src: 'pre' });
  const why = lineUnreachableReason(mtt10, linePath(mtt10, ['r'])!);
  assert.match(why ?? '', /No LP hand plays this line in equilibrium/);
  assert.equal(lineUnreachableReason(mtt10, linePath(mtt10, ['a'])!), null, 'the open-jam is played');
  assert.equal(lineUnreachableReason(mtt10, linePath(mtt10, [])!), null);
  const cash = envOf('cash_100bb.json', { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' });
  assert.match(lineUnreachableReason(cash, linePath(cash, ['l'])!) ?? '', /off-path/);
  assert.equal(lineUnreachableReason(cash, linePath(cash, ['r'])!), null);
  // the engine reports the reason instead of the generic "6,000 simulated deals"
  const drill = { start: { kind: 'line', tokens: ['r'] }, hero: { seats: [], alternate: false }, hands: { classes: [] }, mode: {}, display: {} } as unknown as Drill;
  const res = await beginHand(mtt10, drill, { idx: 0, sessionSeed: 1, depth: 10 });
  assert.equal(res.ok, false);
  if (!res.ok) assert.match(res.reason, /No LP hand plays this line/);
});
