// GameChip semantics (SPEC §2.1, §1.4): the current route with the global game replaced. Each area snaps afterwards
// (Study through resolveSolution; badugi in a single-draw family is repaired by the parser with the D6 reason).
// Pure module. Owner: WP0a.
import type { GameSlug } from '../../contracts/ids.ts';
import type { Route } from '../../contracts/route.ts';
import { GAME_ORDER, familySupports, parseSolutionKey, solutionKey } from '../../domain/games.ts';

export function withGame(r: Route, game: GameSlug): Route {
  switch (r.area) {
    case 'study': return { ...r, sol: { ...r.sol, game } };
    case 'hand': return { ...r, game };
    case 'lab': return { ...r, params: { ...r.params, g: game } };
    case 'reports': {
      const a = r.params.a ? parseSolutionKey(r.params.a) : null;
      if (!a) return r;
      return { ...r, params: { ...r.params, a: solutionKey({ ...a, game }) } };
    }
    default: return r;
  }
}

/** Alt+↑/↓ game hop: the next game in display order (§1.2) that the route's family supports. */
export function hopGame(current: GameSlug, dir: 1 | -1, family?: Parameters<typeof familySupports>[0]): GameSlug {
  const n = GAME_ORDER.length;
  let i = GAME_ORDER.indexOf(current);
  for (let k = 0; k < n; k++) {
    i = (i + dir + n) % n;
    const g = GAME_ORDER[i];
    if (!family || familySupports(family, g)) return g;
  }
  return current;
}
