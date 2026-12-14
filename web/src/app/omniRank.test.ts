// WP0a: Omnibox Spot ranking by context (current / last solution first, then likeness), capped with a "+N more" count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OmniboxResult } from '../contracts/app.ts';
import type { SolutionId } from '../contracts/ids.ts';
import { rankSpotResults } from './omniRank.ts';

const q = { line: ['r'], tab: 'strategy' as const, view: 's' as const, mode: null, scale: null };
const res = (sol: SolutionId): OmniboxResult => ({ id: `spot:${sol.family}:${sol.fmt}:${sol.depth}:${sol.src ?? sol.seats ?? ''}`, group: 'spot', title: 'BB vs open', to: { area: 'study', sol, q } });
const hu = (fmt: 'cash' | 'mtt', depth: number, src: 'pre' | 'full'): SolutionId => ({ family: 'hu', game: 'deuce', fmt, depth, src });

// the provider's generation order: hu cash 25 pre … (the bug: cash 25bb Preflop+draw listed first)
const provider = [
  hu('cash', 25, 'pre'), hu('cash', 30, 'pre'), hu('cash', 50, 'pre'), hu('cash', 50, 'full'), hu('cash', 75, 'full'), hu('cash', 100, 'pre'),
  hu('cash', 100, 'full'), hu('cash', 150, 'full'), hu('cash', 200, 'full'), hu('mtt', 30, 'pre'), hu('mtt', 100, 'full'),
  { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 } as SolutionId, { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 } as SolutionId,
].map(res);

test('the current / last solution ranks first, then the closest by family, format, source and depth', () => {
  const { shown, more } = rankSpotResults(provider, [hu('cash', 100, 'full')]);
  const sols = shown.map((r) => (r.to?.area === 'study' ? r.to.sol : null)!);
  assert.deepEqual([sols[0].fmt, sols[0].depth, sols[0].src], ['cash', 100, 'full']);
  assert.deepEqual(sols.slice(1, 4).map((x) => x.depth), [75, 150, 200], 'nearest depths of the same source next (log distance, ties deeper)');
  assert.equal(shown.length, 8);
  assert.equal(more, provider.length - 8);
});

test('a multiway context puts the multiway spot first; ties keep the provider order', () => {
  const mw = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 } as SolutionId;
  const { shown } = rankSpotResults(provider, [mw, hu('cash', 100, 'full')]);
  assert.equal(shown[0].to?.area === 'study' && shown[0].to.sol.family, 'mw');
  assert.equal(shown[1].to?.area === 'study' && shown[1].to.sol.src, 'full');
  const none = rankSpotResults(provider.slice(0, 3), []);
  assert.deepEqual(none.shown.map((r) => r.id), provider.slice(0, 3).map((r) => r.id));
  assert.equal(none.more, 0);
});
