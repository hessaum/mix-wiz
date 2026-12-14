// Canonical + legacy hash parser (SPEC §1.3.1, §1.3.5, D7, D8). Pure module. Owner: WP0a.
// Malformed parameters inside a known area are repaired here and reported as `fixes` (shown as a "Snapped" toast,
// D6); catalog-dependent snapping happens later through `resolveSolution` (§1.3.4).
import type { Family, GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { DetailTab, Global, Grouping, ParsedLocation, ReportKind, Route, StudyQuery, StudyTab, ViewMode } from '../../contracts/route.ts';
import type { SnapChange } from '../../contracts/data.ts';
import type { Memory } from '../../contracts/prefs.ts';
import {
  DEFAULT_SOLUTION, FAMILY_LABEL, defaultHuSrc, familySupports, gameLabel, isFamily, isFmt, isGameSlug, parseSolutionKey, solutionKey,
} from '../../domain/games.ts';
import { splitLine } from '../../domain/units.ts';
import { parseSeed } from '../../domain/rng.ts';
import { decodeValue, isGlobalKey, parseQuery } from './query.ts';
import { defaultStudyQuery, matchLegacy } from './legacy.ts';

export interface ParseContext { memory?: Pick<Memory, 'game' | 'lastByFamily'> | null }

export interface ParsedLocationEx extends ParsedLocation {
  /** Repairs made while parsing (malformed params, unsupported game in a family): toast reasons. */
  fixes: SnapChange[];
  /** Set when a bare area hash (`#/review`, `#/lab`, `#/reports`, `#/hand`, `#/study`) was expanded. */
  bare?: string;
}

const STUDY_TABS: readonly StudyTab[] = ['strategy', 'ranges', 'breakdown', 'reports', 'snow', 'summary'];
const VIEWS: readonly ViewMode[] = ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'eq', 'eqr', 'imp', 'all', 'rng', 'diff'];
const GROUPINGS: readonly Grouping[] = ['all', 'grouped', 'simple', 'graph'];
const DETAILS: readonly DetailTab[] = ['hand', 'filters', 'blockers', 'node'];
export const REPORT_KINDS: readonly ReportKind[] = ['depth', 'game', 'oppdraw', 'pots', 'positions', 'streets', 'cardremoval', 'avr', 'classx', 'compare', 'quality'];
const STUDY_REPORT_KINDS: readonly ReportKind[] = ['depth', 'game', 'oppdraw', 'pots', 'positions', 'streets', 'cardremoval', 'avr', 'classx'];
const LAB_PAGES = ['equity', 'classeq', 'outcomes', 'library'] as const;
const LIBRARY_PAGES = ['about', 'quality', 'grading'] as const;
const HAND_RE = /^([2-9TJQKA][cdhs]){4,5}$/;

const inList = <T extends string>(list: readonly T[], v: string | undefined): v is T => v != null && (list as readonly string[]).includes(v);

/** `7S5d4c3h2s` → `7s5d4c3h2s` (rank upper, suit lower); null when not 4–5 cards. */
export function normalizeCards(raw: string): string | null {
  const s = raw.replace(/(.)(.)/g, (_m, r: string, su: string) => r.toUpperCase() + su.toLowerCase());
  return HAND_RE.test(s) ? s : null;
}

function parseGlobals(pairs: [string, string][], keepSeed: boolean): { global: Global; rest: [string, string][] } {
  const global: Global = {};
  const rest: [string, string][] = [];
  for (const [k, v] of pairs) {
    if (!isGlobalKey(k)) { rest.push([k, v]); continue; }
    switch (k) {
      case 'seed': {
        const s = parseSeed(v);
        if (s != null) global.seed = s;
        if (keepSeed) rest.push([k, v]);
        break;
      }
      case 'freeze': if (v === '1' || v === 'true' || v === '') global.freeze = true; break;
      case 'gallery': if (v === '1' || v === 'true' || v === '') global.gallery = true; break;
      case 'kit': if (/^[a-z0-9-]+$/i.test(v)) global.kit = v; break;
      case 'fixture': if (v === 'history') global.fixture = 'history'; break;
    }
  }
  return { global, rest };
}

/** Default report kind for a solution (§1.1 bare `#/reports`). */
export function defaultReportKind(sol: SolutionId): ReportKind {
  if (sol.family === 'hu') return sol.src === 'pre' ? 'depth' : 'pots';
  if (sol.family === 'rc') return 'depth';
  if (sol.family === 'mw') return 'positions';
  return 'streets';
}

/** The last Study solution for the current game (memory), or null. Never used for legacy mapping (D7). */
function lastStudy(ctx: ParseContext | undefined): { sol: SolutionId; q: StudyQuery } | null {
  const mem = ctx?.memory;
  if (!mem) return null;
  for (const f of ['hu', 'mw', 'rc', 'td'] as Family[]) {
    const h = mem.lastByFamily?.[f];
    if (!h) continue;
    const p = parseCanonical(h, undefined);
    if (p.route.area === 'study' && p.route.sol.game === mem.game && p.fixes.length === 0) return { sol: p.route.sol, q: p.route.q };
  }
  return null;
}

function parseStudy(segs: string[], pairs: [string, string][], fixes: SnapChange[]): Route {
  const [famRaw, gameRaw, fdRaw, seatsRaw] = segs;
  const d = DEFAULT_SOLUTION;
  let family: Family = d.family;
  if (isFamily(famRaw)) family = famRaw;
  else fixes.push({ field: 'family', from: famRaw ?? null, to: family, reason: `Unknown solution family "${famRaw ?? ''}"; opened ${FAMILY_LABEL[family]}` });
  let game: GameSlug = d.game;
  if (isGameSlug(gameRaw)) game = gameRaw;
  else fixes.push({ field: 'game', from: gameRaw ?? null, to: game, reason: `Unknown game "${gameRaw ?? ''}"; opened ${gameLabel(game)}` });
  if (!familySupports(family, game)) {
    const reason = game === 'badugi' ? 'Badugi is solved only for Triple Draw' : `${gameLabel(game)} has no ${FAMILY_LABEL[family]} solution`;
    fixes.push({ field: 'game', from: game, to: 'deuce', reason });
    game = 'deuce';
  }
  const fd = /^(cash|mtt)-(\d+(?:\.\d+)?)$/.exec(fdRaw ?? '');
  let fmt = d.fmt;
  let depth = d.depth;
  if (fd && isFmt(fd[1]) && Number(fd[2]) > 0) { fmt = fd[1]; depth = Number(fd[2]); }
  else fixes.push({ field: 'depth', from: fdRaw ?? null, to: `${fmt}-${depth}`, reason: `Unrecognized format/depth "${fdRaw ?? ''}"; opened Cash 100bb` });
  const sol: SolutionId = { family, game, fmt, depth };
  if (family === 'mw') {
    const m = /^(\d)max$/.exec(seatsRaw ?? '');
    const n = m ? Number(m[1]) : NaN;
    if (n >= 3 && n <= 8) sol.seats = n;
    else {
      sol.seats = 6;
      fixes.push({ field: 'seats', from: seatsRaw ?? null, to: 6, reason: seatsRaw ? `Unrecognized table size "${seatsRaw}"; opened 6-max` : 'No table size in the link; opened 6-max' });
    }
  }
  const q = defaultStudyQuery();
  let src: string | undefined;
  for (const [k, v] of pairs) {
    switch (k) {
      case 'src': src = v; break;
      case 'n': q.line = splitLine(v); break;
      case 'tab': if (inList(STUDY_TABS, v)) q.tab = v; else fixes.push({ field: 'line', from: `tab=${v}`, to: 'tab=strategy', reason: `Unknown tab "${v}"; opened Strategy` }); break;
      case 'v': if (inList(VIEWS, v)) q.view = v; else fixes.push({ field: 'line', from: v, to: 's', reason: `Unknown view "${v}"; showing Strategy` }); break;
      case 'tgt': if (/^m\d+$/.test(v)) q.target = v; break;
      case 'w': if (v === 'm' || v === 't' || v === 'c') q.mode = v; break;
      case 'sc': if (v === 'rh' || v === 'fh' || v === 'nm') q.scale = v; break;
      case 'c': if (/^[a-z0-9_]+$/i.test(v)) q.pinnedRow = v; break;
      case 'h': { const c = normalizeCards(v); if (c) q.pinnedHand = c; break; }
      case 'a': { const a = v.split(',').filter(Boolean); if (a.length) q.actionFilter = a; break; }
      case 'cmp': { const i = v.indexOf('~'); if (i > 0 && i < v.length - 1) q.cmp = [v.slice(0, i), v.slice(i + 1)]; break; }
      case 'base': q.base = splitLine(v); break;
      case 'g': if (inList(GROUPINGS, v)) q.grouping = v; break;
      case 'u': if (v === 'bb' || v === 'pot' || v === 'sb') q.unit = v; break;
      case 'r': if (inList(STUDY_REPORT_KINDS, v)) q.report = v; break;
      case 'f': if (v) q.filter = v; break;
      case 'seat': if (/^\d$/.test(v)) q.seat = Number(v); break;
      case 'dt': if (inList(DETAILS, v)) q.detail = v; break;
      case 'from': if (v === 'practice') q.from = v; break;
      case 'ps': { const m = /^(\d+)\.(.+)$/.exec(v); const seed = m ? parseSeed(m[1]) : null; if (m && seed != null) q.session = { seed, drill: m[2] }; break; }
      default: break; // unknown keys are dropped by canonicalization
    }
  }
  // tab 5 is family-specific (§2.11, §2.14): `snow` only for rc, `summary` only for td. (SnapChange.field is the
  // frozen `keyof SolutionId | 'line'`, so tab repairs are reported under 'line', the URL-state bucket.)
  if ((q.tab === 'snow' && family !== 'rc') || (q.tab === 'summary' && family !== 'td')) {
    const reason = q.tab === 'snow' ? 'The Snow report exists only for Real-card HU; opened Strategy' : 'The Summary tab exists only for Triple Draw; opened Strategy';
    fixes.push({ field: 'line', from: `tab=${q.tab}`, to: 'tab=strategy', reason });
    q.tab = 'strategy';
  }
  if (family === 'hu') {
    if (src === 'pre' || src === 'full') sol.src = src;
    else sol.src = defaultHuSrc(game, fmt, depth);
  }
  return { area: 'study', sol, q };
}

function emptyFixes(): SnapChange[] { return []; }

/** Canonical grammar only (no legacy matching). */
function parseCanonical(rawHash: string, ctx: ParseContext | undefined): ParsedLocationEx {
  const hash = rawHash.startsWith('#') ? rawHash : `#${rawHash}`;
  const qi = hash.indexOf('?');
  const pathPart = (qi < 0 ? hash : hash.slice(0, qi)).replace(/^#\/?/, '').replace(/\/+$/, '');
  const pairs = qi < 0 ? [] : parseQuery(hash.slice(qi + 1));
  const segs = pathPart ? pathPart.split('/').map(decodeValue) : [];
  const area = segs[0] ?? '';
  const fixes = emptyFixes();
  const keepSeed = area === 'practice' || area === 'lab';
  const { global, rest } = parseGlobals(pairs, keepSeed);
  const params = (): Record<string, string> => Object.fromEntries(rest);
  const done = (route: Route, extra: Partial<ParsedLocationEx> = {}): ParsedLocationEx => ({ route, global, fixes, ...extra });

  switch (area) {
    case '':
      return done({ area: 'home' });
    case 'settings':
      return done({ area: 'settings' });
    case 'study': {
      if (segs.length === 1) {
        const last = lastStudy(ctx);
        const route: Route = last ? { area: 'study', sol: last.sol, q: defaultStudyQuery() } : { area: 'study', sol: { ...DEFAULT_SOLUTION }, q: defaultStudyQuery() };
        return done(route, { bare: '#/study' });
      }
      return done(parseStudy(segs.slice(1), rest, fixes));
    }
    case 'reports': {
      const kind = segs[1];
      if (inList(REPORT_KINDS, kind)) return done({ area: 'reports', kind, params: params() });
      const last = lastStudy(ctx);
      const sol = last?.sol ?? DEFAULT_SOLUTION;
      const route: Route = { area: 'reports', kind: defaultReportKind(sol), params: { a: solutionKey(sol) } };
      if (kind == null) return done(route, { bare: '#/reports' });
      fixes.push({ field: 'line', from: kind, to: route.kind, reason: `Unknown report "${kind}"; opened ${route.kind}` });
      return done(route);
    }
    case 'practice': {
      const sub = segs.slice(1);
      let page: Extract<Route, { area: 'practice' }>['page'] = 'home';
      let drillId: string | undefined;
      if (sub.length === 0) page = 'home';
      else if (sub[0] === 'drills' && sub.length === 1) page = 'drills';
      else if (sub[0] === 'drills' && sub[1] === 'new' && sub.length === 2) page = 'drill-new';
      else if (sub[0] === 'drills' && sub.length === 2) { page = 'drill'; drillId = sub[1]; }
      else if (sub[0] === 'drills' && sub.length === 3 && sub[2] === 'edit') { page = 'drill-edit'; drillId = sub[1]; }
      else if (sub.length === 1 && (sub[0] === 'play' || sub[0] === 'sessions' || sub[0] === 'stats')) page = sub[0];
      else fixes.push({ field: 'line', from: sub.join('/'), to: 'home', reason: `Unknown Practice page "${sub.join('/')}"; opened Practice home` });
      const route: Extract<Route, { area: 'practice' }> = { area: 'practice', page };
      if (drillId) route.drillId = drillId;
      for (const [k, v] of rest) {
        if (k === 'd' && v) route.drill = v;
        if (k === 'seed') { const s = parseSeed(v); if (s != null) route.seed = s; }
      }
      return done(route);
    }
    case 'review': {
      const sub = segs.slice(1);
      const p = params();
      if (sub.length === 0) return done({ area: 'review', page: 'hands', params: p }, { bare: '#/review' });
      if (sub[0] === 'hands' && sub.length === 2) return done({ area: 'review', page: 'hand', handId: sub[1], params: p });
      if (sub.length === 1 && (sub[0] === 'hands' || sub[0] === 'leaks' || sub[0] === 'new')) return done({ area: 'review', page: sub[0], params: p });
      fixes.push({ field: 'line', from: sub.join('/'), to: 'hands', reason: `Unknown Review page "${sub.join('/')}"; opened Hands` });
      return done({ area: 'review', page: 'hands', params: p });
    }
    case 'lab': {
      const sub = segs[1];
      const p = params();
      if (sub == null) return done({ area: 'lab', page: 'equity', params: p }, { bare: '#/lab' });
      if (inList(LAB_PAGES, sub) && segs.length === 2) return done({ area: 'lab', page: sub, params: p });
      fixes.push({ field: 'line', from: sub, to: 'equity', reason: `Unknown Lab page "${sub}"; opened the equity calculator` });
      return done({ area: 'lab', page: 'equity', params: p });
    }
    case 'hand': {
      const [, g, c] = segs;
      const game = isGameSlug(g) ? g : null;
      const cards = c ? normalizeCards(c) : null;
      if (!game || !cards) {
        const route: Route = { area: 'lab', page: 'equity', params: game ? { g: game } : {} };
        if (segs.length === 1) return done(route, { bare: '#/hand' });
        fixes.push({ field: 'line', from: segs.slice(1).join('/'), to: 'lab', reason: 'Not a valid hand link; opened the equity calculator' });
        return done(route);
      }
      const route: Extract<Route, { area: 'hand' }> = { area: 'hand', game, cards };
      for (const [k, v] of rest) if (k === 'sol' && parseSolutionKey(v)) route.sol = v;
      return done(route);
    }
    case 'library': {
      const sub = segs[1];
      if (sub == null) return done({ area: 'library', page: 'catalog' });
      if (inList(LIBRARY_PAGES, sub) && segs.length === 2) {
        const file = sub === 'quality' ? rest.find(([k]) => k === 'file')?.[1] : undefined;
        return done(file ? { area: 'library', page: sub, params: { file } } : { area: 'library', page: sub });
      }
      fixes.push({ field: 'line', from: sub, to: 'catalog', reason: `Unknown Library page "${sub}"; opened the catalog` });
      return done({ area: 'library', page: 'catalog' });
    }
    default: {
      // D8: anything else → Study at the canonical default + toast
      return { route: { area: 'study', sol: { ...DEFAULT_SOLUTION }, q: defaultStudyQuery() }, global, fixes, unknown: rawHash };
    }
  }
}

/**
 * Parses `location.hash` ('' / '#' / '#/…'). Legacy hashes (§1.3.5) are matched first on the query-stripped hash;
 * their global params (`seed`, `freeze`, `gallery`, `kit`, `fixture`) are carried over, other legacy params dropped.
 */
export function parseLocation(rawHash: string, ctx?: ParseContext): ParsedLocationEx {
  const hash = rawHash === '' || rawHash === '#' ? '#/' : rawHash.startsWith('#') ? rawHash : `#${rawHash}`;
  const qi = hash.indexOf('?');
  const pathHash = qi < 0 ? hash : hash.slice(0, qi);
  const legacy = matchLegacy(pathHash);
  if (legacy) {
    const pairs = qi < 0 ? [] : parseQuery(hash.slice(qi + 1));
    const { global } = parseGlobals(pairs, false);
    return { route: legacy, global, legacy: rawHash, fixes: [] };
  }
  return parseCanonical(hash, ctx);
}
