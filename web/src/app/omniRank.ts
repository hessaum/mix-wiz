// Omnibox Spot ranking (SPEC §2.1): the provider's fuzzy order is re-ranked by context, so the solution the user is in
// (or last studied, memory.lastByFamily) comes first, then the closest solutions by game, family, format, source, seats
// and depth; the list is capped and the rest counted ("+N more"). Pure; relative imports only (node --test). Owner: WP0a.
import type { OmniboxResult } from '../contracts/app.ts';
import type { SolutionId } from '../contracts/ids.ts';
import { solutionKey } from '../domain/games.ts';

export const SPOT_CAP = 8;

/** Sort key of a solution against the preferred list: exact hits by list position, then likeness to the first. */
function rankKey(sol: SolutionId, prefer: readonly SolutionId[], keys: readonly string[]): number[] {
  const hit = keys.indexOf(solutionKey(sol));
  if (hit >= 0) return [0, hit];
  const p = prefer[0];
  if (!p) return [1];
  const huSrc = (x: SolutionId) => (x.family === 'hu' ? x.src ?? 'full' : '');
  return [
    1,
    sol.game === p.game ? 0 : 1,
    sol.family === p.family ? 0 : 1,
    sol.fmt === p.fmt ? 0 : 1,
    huSrc(sol) === huSrc(p) ? 0 : 1,
    (sol.seats ?? 0) === (p.seats ?? 0) ? 0 : 1,
    // nearest depth by |ln d − ln wanted|, ties go deeper (as the HopBar does)
    Math.round(Math.abs(Math.log(sol.depth) - Math.log(p.depth)) * 1e6) / 1e6,
    -sol.depth,
  ];
}

function cmp(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Re-ranks Spot results (stable: equal keys keep the provider's match order) and caps them.
 * `prefer`: current solution first, then the last solution of each family, then the family default.
 */
export function rankSpotResults(results: readonly OmniboxResult[], prefer: readonly SolutionId[], cap = SPOT_CAP): { shown: OmniboxResult[]; more: number } {
  const keys = [...new Set(prefer.map((x) => solutionKey(x)))];
  const uniq = keys.map((k) => prefer.find((x) => solutionKey(x) === k) as SolutionId);
  const ranked = results
    .map((r, i) => ({ r, i, k: r.to?.area === 'study' ? rankKey(r.to.sol, uniq, keys) : [2] }))
    .sort((a, b) => cmp(a.k, b.k) || a.i - b.i)
    .map((x) => x.r);
  return { shown: ranked.slice(0, cap), more: Math.max(0, ranked.length - cap) };
}
