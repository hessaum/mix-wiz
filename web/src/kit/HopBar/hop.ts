// Pure hop helpers (SPEC §2.2.2, §1.3.4 rule 4): nearest depth by |ln d − ln wanted| (ties → deeper), depth / format /
// source / seats / game hops over the live catalog. Relative imports only (node --test). Owner: WP2.
import type { CatalogApi } from '../../contracts/data.ts';
import type { Fmt, GameSlug, SolutionId } from '../../contracts/ids.ts';
import { familyGames, gameLabel } from '../../domain/games.ts';

/** Nearest available depth by |ln d − ln wanted|; ties go deeper. Null for an empty list. */
export function nearestDepth(list: readonly number[], wanted: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  for (const d of list) {
    const dist = Math.abs(Math.log(d) - Math.log(wanted));
    if (dist < bestD - 1e-12 || (Math.abs(dist - bestD) <= 1e-12 && best != null && d > best)) { best = d; bestD = dist; }
  }
  return best;
}

export function depthsOf(cat: CatalogApi, sol: SolutionId): number[] {
  return [...cat.depths(sol.family, sol.game, sol.fmt, sol.seats)].sort((a, b) => a - b);
}

/** True when the hu full tree exists for this solution's game / format / depth. */
export function hasFull(cat: CatalogApi, sol: SolutionId): boolean {
  return sol.family === 'hu' && cat.has({ ...sol, src: 'full' });
}

/** Depth hop (↑ = deeper, ↓ = shallower): the next listed depth, or null at the end. The line is kept by the caller. */
export function hopDepth(cat: CatalogApi, sol: SolutionId, dir: 1 | -1): SolutionId | null {
  const list = depthsOf(cat, sol);
  if (!list.length) return null;
  const sorted = dir > 0 ? list.filter((d) => d > sol.depth) : list.filter((d) => d < sol.depth).reverse();
  const next = sorted[0];
  if (next == null) return null;
  return withDepth(cat, sol, next);
}

/** Same solution at another depth; keeps `src` when it exists there (falls back to pre otherwise). */
export function withDepth(cat: CatalogApi, sol: SolutionId, depth: number): SolutionId {
  const next: SolutionId = { ...sol, depth };
  if (sol.family === 'hu' && sol.src === 'full' && !cat.has({ ...next, src: 'full' })) next.src = 'pre';
  return next;
}

/** Format toggle: the other format at the nearest depth (null when the other format does not exist here). */
export function hopFormat(cat: CatalogApi, sol: SolutionId, to?: Fmt): SolutionId | null {
  const fmt: Fmt = to ?? (sol.fmt === 'cash' ? 'mtt' : 'cash');
  if (fmt === sol.fmt) return null;
  const fmts = cat.fmts(sol.family, sol.game, sol.seats);
  if (fmts.length && !fmts.includes(fmt)) return null;
  const list = cat.depths(sol.family, sol.game, fmt, sol.seats);
  const depth = nearestDepth(list, sol.depth) ?? sol.depth;
  return withDepth(cat, { ...sol, fmt }, depth);
}

/** Source toggle (hu): full ⇄ pre; null when the full tree does not exist here. */
export function hopSource(cat: CatalogApi, sol: SolutionId, to?: 'pre' | 'full'): SolutionId | null {
  if (sol.family !== 'hu') return null;
  const src = to ?? (sol.src === 'full' ? 'pre' : 'full');
  if (src === sol.src) return null;
  if (src === 'full' && !hasFull(cat, sol)) return null;
  return { ...sol, src };
}

/** Seats hop (mw): the next available table size; format / depth snap to the nearest available. */
export function hopSeats(cat: CatalogApi, sol: SolutionId, dir: 1 | -1): SolutionId | null {
  if (sol.family !== 'mw') return null;
  const list = [...cat.seats(sol.game)].sort((a, b) => a - b);
  const cur = sol.seats ?? 6;
  const next = dir > 0 ? list.find((n) => n > cur) : [...list].reverse().find((n) => n < cur);
  if (next == null) return null;
  return withSeats(cat, sol, next);
}

export function withSeats(cat: CatalogApi, sol: SolutionId, seats: number): SolutionId {
  const fmts = cat.fmts('mw', sol.game, seats);
  const fmt = fmts.includes(sol.fmt) || !fmts.length ? sol.fmt : fmts[0];
  const depth = nearestDepth(cat.depths('mw', sol.game, fmt, seats), sol.depth) ?? sol.depth;
  return { ...sol, seats, fmt, depth };
}

/** Games of the family in display order, filtered by the catalog when it is loaded. */
export function familyGameList(cat: CatalogApi, sol: SolutionId): GameSlug[] {
  const live = cat.loaded(sol.family) ? new Set(cat.games(sol.family)) : null;
  return familyGames(sol.family).filter((g) => !live || live.has(g));
}

/** Neighbouring games for the "Game ‹A-5 · 2-7 · High›" control. */
export function gameNeighbours(cat: CatalogApi, sol: SolutionId): { prev: GameSlug | null; next: GameSlug | null } {
  const list = familyGameList(cat, sol);
  const i = list.indexOf(sol.game);
  if (i < 0 || list.length < 2) return { prev: null, next: null };
  return { prev: list[(i - 1 + list.length) % list.length], next: list[(i + 1) % list.length] };
}

/** Reason a format is unavailable for this game / table size ("2-7 3-max is MTT only"). */
export function fmtReason(sol: SolutionId, fmt: Fmt): string {
  const what = sol.family === 'mw' ? `${gameLabel(sol.game)} ${sol.seats ?? 6}-max` : gameLabel(sol.game);
  return `${what} is ${fmt === 'cash' ? 'MTT' : 'Cash'} only`;
}

export const FULL_REASON = 'Full-hand tree exists only at Cash 50–200, MTT 50–100';
