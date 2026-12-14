// TD depth-column merge (§2.14.4): only verified groups collapse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fmt, SolutionId } from '../../../contracts/ids.ts';
import { solutionKey } from '../../../domain/games.ts';
import { mergeTdColumns, tdEquivalenceGroups } from './tdmerge.ts';

const td = (fmt: Fmt, depth: number): SolutionId => ({ family: 'td', game: 'deuce', fmt, depth });
const col = (fmt: Fmt, depth: number): { key: string; sol: SolutionId; fmt: Fmt; depth: number; label: string; merged?: string } => ({ key: solutionKey(td(fmt, depth)), sol: td(fmt, depth), fmt, depth, label: `${depth}` });
const CASH = [25, 50, 100, 150, 200].map((d) => col('cash', d));
const MTT = [10, 20, 30, 40, 50, 75, 100].map((d) => col('mtt', d));

test('tdEquivalenceGroups: one ensure call per verified group; unverified members stay alone', async () => {
  const calls: string[] = [];
  // cash all verified equal; MTT 20–100 verified except 75 (hash differs → the verifier drops it from the group)
  const verified: Record<string, string[] | null> = {
    ...Object.fromEntries(CASH.map((c) => [c.key, CASH.map((x) => x.key)])),
    [MTT[0].key]: null,
    ...Object.fromEntries(MTT.slice(1).filter((c) => c.depth !== 75).map((c) => [c.key, MTT.slice(1).filter((x) => x.depth !== 75).map((x) => x.key)])),
    [MTT[5].key]: null,
  };
  const groups = await tdEquivalenceGroups([...CASH, ...MTT].map((c) => c.sol), async (sol) => { calls.push(solutionKey(sol)); return verified[solutionKey(sol)]; });
  assert.deepEqual(calls, [CASH[0].key, MTT[0].key, MTT[1].key, MTT[5].key]);
  const { cols, tdBanner } = mergeTdColumns([...CASH, ...MTT], groups);
  // 75 sits between verified members: the merged label lists the depths instead of a misleading range
  assert.deepEqual(cols.map((c) => c.label), ['Cash 25–200', '10', 'MTT 20/30/40/50/100', '75']);
  assert.equal(tdBanner, 'Cash 25–200 identical; MTT 20/30/40/50/100 identical');
  assert.equal(cols[0].merged, 'Cash 25–200');
});

test('mergeTdColumns: pending (null) or unverified groups keep every column', () => {
  assert.deepEqual(mergeTdColumns(CASH, null).cols.map((c) => c.label), CASH.map((c) => c.label));
  const r = mergeTdColumns(CASH, Object.fromEntries(CASH.map((c) => [c.key, null])));
  assert.equal(r.cols.length, CASH.length);
  assert.equal(r.tdBanner, null);
});

test('tdEquivalenceGroups: a failing check counts as unverified; abort propagates', async () => {
  const g = await tdEquivalenceGroups([CASH[0].sol], async () => { throw new Error('offline'); });
  assert.deepEqual(g, { [CASH[0].key]: null });
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  await assert.rejects(tdEquivalenceGroups([CASH[0].sol], async () => { throw abort; }), (e: unknown) => e === abort);
});
