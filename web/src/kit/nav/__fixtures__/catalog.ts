// Fixture CatalogApi for WP2 unit tests and the nav gallery (shape of the real catalogs, §1.2). Pure. Owner: WP2.
import type { CatalogApi, CatalogEntry } from '../../../contracts/data.ts';
import type { Family, Fmt, GameSlug, SolutionId } from '../../../contracts/ids.ts';

function key(s: SolutionId): string {
  return [s.family, s.game, s.fmt, s.depth, s.family === 'hu' ? s.src : s.family === 'mw' ? s.seats : null].filter((x) => x != null).join(':');
}

export function fixtureCatalog(): CatalogApi {
  const e: CatalogEntry[] = [];
  const add = (sol: SolutionId, caps: CatalogEntry['caps'] = {}, bytes: number | null = null) => e.push({ sol, key: key(sol), file: `${key(sol)}.json`, companions: [], bytesHint: bytes, caps });
  const huGames: GameSlug[] = ['deuce', 'a5', 'high', 'archie', 'badeucy', 'badacey'];
  for (const g of huGames) {
    for (const d of [25, 50, 100, 150, 200]) add({ family: 'hu', game: g, fmt: 'cash', depth: d, src: 'pre' }, { limp: d >= 50, postDraw: d >= 50 }, 9000);
    for (const d of [10, 20, 30, 40, 50, 75, 100]) add({ family: 'hu', game: g, fmt: 'mtt', depth: d, src: 'pre' }, { limp: d >= 50, postDraw: d >= 50 }, 9000);
    for (const d of [50, 100, 150, 200]) add({ family: 'hu', game: g, fmt: 'cash', depth: d, src: 'full' }, { full: true, limp: true, postDraw: true }, 3_900_000);
    for (const d of [50, 75, 100]) add({ family: 'hu', game: g, fmt: 'mtt', depth: d, src: 'full' }, { full: true, limp: true, postDraw: true }, 3_100_000);
  }
  for (const n of [3, 4, 5, 6, 7, 8]) {
    const fmts: Fmt[] = n <= 5 ? ['mtt'] : n === 8 ? ['cash'] : ['cash', 'mtt'];
    for (const f of fmts) for (const d of f === 'mtt' ? [20, 30, 50] : [50, 100]) add({ family: 'mw', game: 'deuce', fmt: f, depth: d, seats: n }, {}, 1_200_000);
  }
  for (const d of [25, 50, 100]) add({ family: 'rc', game: 'deuce', fmt: 'cash', depth: d }, { postDraw: d >= 50 }, 10_000);
  for (const d of [25, 50, 100, 200]) add({ family: 'td', game: 'deuce', fmt: 'cash', depth: d }, {}, 8_000);
  for (const d of [10, 20, 50, 100]) add({ family: 'td', game: 'badugi', fmt: 'mtt', depth: d }, {}, 8_000);
  const of = (f: Family) => e.filter((x) => x.sol.family === f);
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  return {
    loaded: () => true,
    list: (f, filter) => of(f).filter((x) => !filter || Object.entries(filter).every(([k, v]) => v == null || (x.sol as unknown as Record<string, unknown>)[k] === v)),
    has: (sol) => e.some((x) => x.key === key(sol)),
    games: (f) => uniq(of(f).map((x) => x.sol.game)),
    fmts: (f, g, seats) => uniq(of(f).filter((x) => x.sol.game === g && (seats == null || f !== 'mw' || x.sol.seats === seats)).map((x) => x.sol.fmt)),
    depths: (f, g, fmt, seats) => uniq(of(f).filter((x) => x.sol.game === g && x.sol.fmt === fmt && (seats == null || f !== 'mw' || x.sol.seats === seats)).map((x) => x.sol.depth)).sort((a, b) => a - b),
    seats: (g) => uniq(of('mw').filter((x) => x.sol.game === g).map((x) => x.sol.seats ?? 6)).sort((a, b) => a - b),
  };
}
