// Positions report on the contract-C multiway fixture: the SB complete is its own column, not an open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeMwAdapter } from '../../data/adapters/mw.ts';
import { positionsFromTree, vs3betRows } from './lib/positions.ts';
import type { ActionView } from '../../contracts/node.ts';

const FIX = new URL('../../../test/fixtures/limp/', import.meta.url);
const fixture = (f: string) => JSON.parse(readFileSync(new URL(f, FIX), 'utf8'));

test('Positions: SB limp share at the first-in node; vs-3-bet open rate counts raises only', () => {
  const ad = makeMwAdapter(fixture('sixmax_deuce_3max_cash_100bb.json'), { sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 3 } });
  const rows = positionsFromTree(ad);
  const sb = rows.find((r) => r.pos === 'SB')!;
  assert.ok((sb.limp ?? 0) > 0);
  assert.ok(Math.abs((sb.open ?? 0) + (sb.limp ?? 0) + (sb.fold ?? 0) - 1) < 1e-9);
  assert.equal(rows.find((r) => r.pos === 'BTN')!.limp, 0);
  const A = (key: string, family: ActionView['family']): ActionView => ({ key, token: key[0], label: key, short: key, family, level: 0, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null } });
  const rfi = [{ key: 'rfi:SB', opener: null, hero: 'SB', actions: [A('open', 'aggressive'), A('limp', 'passive'), A('fold', 'fold')], rows: [{ key: 'x' }], strategy: [[0.25, 0.5, 0.25]] }];
  const vs3 = [{ key: 'SB_v_BB', opener: 'SB', hero: 'SB', actions: [A('call', 'passive'), A('fold', 'fold')], rows: [{ key: 'x' }], strategy: [[1, 0]] }];
  assert.equal(vs3betRows(vs3, rfi, ['SB', 'BB'], () => 1)[0].reach, 0.25);
});
