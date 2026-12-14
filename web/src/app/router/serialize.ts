// Canonical serializer (SPEC §1.3.1). `serialize(parse(x)) === x` for every canonical hash. Pure module. Owner: WP0a.
// Canonical study key order: src, tab, r, n, v, tgt, w, sc, seat, dt, c, h, a, cmp, base, g, u, f, from, ps; then globals
// seed, fixture, gallery, kit, freeze. `src` is always written for hu (D3); `tab` is written when it is not `strategy`,
// and always for td (the tab picks the file: summary vs tree, §1.3.5).
import type { Global, Route, StudyQuery } from '../../contracts/route.ts';
import type { SolutionId } from '../../contracts/ids.ts';
import { defaultHuSrc } from '../../domain/games.ts';
import { joinLine } from '../../domain/units.ts';
import { formatQuery, encodeValue } from './query.ts';

type Pairs = [string, string][];

export function studyPath(sol: SolutionId): string {
  const base = `study/${sol.family}/${sol.game}/${sol.fmt}-${sol.depth}`;
  return sol.family === 'mw' ? `${base}/${sol.seats ?? 6}max` : base;
}

export function studyPairs(sol: SolutionId, q: StudyQuery): Pairs {
  const p: Pairs = [];
  if (sol.family === 'hu') p.push(['src', sol.src ?? defaultHuSrc(sol.game, sol.fmt, sol.depth)]);
  if (q.tab !== 'strategy' || sol.family === 'td') p.push(['tab', q.tab]);
  if (q.report) p.push(['r', q.report]);
  if (q.line.length) p.push(['n', joinLine(q.line)]);
  if (q.view !== 's') p.push(['v', q.view]);
  if (q.target) p.push(['tgt', q.target]);
  if (q.mode) p.push(['w', q.mode]);
  if (q.scale) p.push(['sc', q.scale]);
  if (q.seat != null) p.push(['seat', String(q.seat)]);
  if (q.detail) p.push(['dt', q.detail]);
  if (q.pinnedRow) p.push(['c', q.pinnedRow]);
  if (q.pinnedHand) p.push(['h', q.pinnedHand]);
  if (q.actionFilter?.length) p.push(['a', q.actionFilter.join(',')]);
  if (q.cmp) p.push(['cmp', `${q.cmp[0]}~${q.cmp[1]}`]);
  if (q.base) p.push(['base', joinLine(q.base)]);
  if (q.grouping) p.push(['g', q.grouping]);
  if (q.unit) p.push(['u', q.unit]);
  if (q.filter) p.push(['f', q.filter]);
  if (q.from) p.push(['from', q.from]);
  if (q.session) p.push(['ps', `${q.session.seed}.${q.session.drill}`]);
  return p;
}

function pathAndPairs(route: Route): { path: string; pairs: Pairs } {
  switch (route.area) {
    case 'home': return { path: '', pairs: [] };
    case 'settings': return { path: 'settings', pairs: [] };
    case 'study': return { path: studyPath(route.sol), pairs: studyPairs(route.sol, route.q) };
    case 'reports': return { path: `reports/${route.kind}`, pairs: Object.entries(route.params) };
    case 'practice': {
      const path = ({
        home: 'practice', drills: 'practice/drills', 'drill-new': 'practice/drills/new', play: 'practice/play',
        sessions: 'practice/sessions', stats: 'practice/stats',
        drill: `practice/drills/${encodeValue(route.drillId ?? '')}`, 'drill-edit': `practice/drills/${encodeValue(route.drillId ?? '')}/edit`,
      } as const)[route.page];
      const pairs: Pairs = [];
      if (route.drill) pairs.push(['d', route.drill]);
      if (route.seed != null) pairs.push(['seed', String(route.seed)]);
      return { path, pairs };
    }
    case 'review': {
      const path = route.page === 'hand' ? `review/hands/${encodeValue(route.handId ?? '')}` : `review/${route.page}`;
      return { path, pairs: Object.entries(route.params) };
    }
    case 'lab': return { path: `lab/${route.page}`, pairs: Object.entries(route.params) };
    case 'hand': return { path: `hand/${route.game}/${route.cards}`, pairs: route.sol ? [['sol', route.sol]] : [] };
    case 'library': return {
      path: route.page === 'catalog' ? 'library' : `library/${route.page}`,
      pairs: route.page === 'quality' && route.params?.file ? [['file', route.params.file]] : [],
    };
  }
}

export function globalPairs(global: Global, skip: ReadonlySet<string>): Pairs {
  const p: Pairs = [];
  if (global.seed != null && !skip.has('seed')) p.push(['seed', String(global.seed)]);
  if (global.fixture) p.push(['fixture', global.fixture]);
  if (global.gallery) p.push(['gallery', '1']);
  if (global.kit) p.push(['kit', global.kit]);
  if (global.freeze) p.push(['freeze', '1']);
  return p;
}

/** `#/<path>[?query]`. Home is `#/`. */
export function serialize(route: Route, global: Global = {}): string {
  const { path, pairs } = pathAndPairs(route);
  const own = new Set(pairs.map(([k]) => k));
  const all = [...pairs, ...globalPairs(global, own)];
  const q = formatQuery(all);
  return `#/${path}${q ? `?${q}` : ''}`;
}
