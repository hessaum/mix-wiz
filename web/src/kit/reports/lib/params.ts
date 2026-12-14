// Report query parameters (SPEC §1.3.1 "reports query", §2.7). Pure module: relative `.ts` imports only, so
// `node --test` runs it. Owner: WP7.
//
//   a=<solutionKey> [b=<solutionKey>] [n=<line>] [c=<row>] [axis=depth|fmt|game|src] [fmtset=cash|mtt|both]
//   [metric=s|ev|eq] [players=hero|opp|both] [ag=all|grouped|simple] [by=<group key>] [hl=none|bg|text]
//   [sort=<col>[.asc|.desc]] [w=c|t]   plus the WP7 extensions  [act=<action key>] (depth/avr focus action)
//   [f=<filter string>] (report filter chips) and [x=<expanded row key>] (pots matchup grid).
import type { Fmt, SolutionId } from '../../../contracts/ids.ts';
import type { Grouping, ReportKind } from '../../../contracts/route.ts';
import { parseSolutionKey, solutionKey } from '../../../domain/games.ts';
import { joinLine, splitLine } from '../../../domain/units.ts';

export type Metric = 's' | 'ev' | 'eq';
export type Players = 'hero' | 'opp' | 'both';
export type Highlight = 'none' | 'bg' | 'text';
export type ReportView = 'chart' | 'table';
export type FmtSet = 'cash' | 'mtt' | 'both';
export type ReportGrouping = Exclude<Grouping, 'graph'>;
export interface SortSpec { key: string; dir: 'asc' | 'desc' }

export interface ReportParams {
  a: SolutionId | null;
  b: SolutionId | null;
  line: string[];
  row: string | null;
  axis: 'depth' | 'fmt' | 'game' | 'src' | null;
  fmtset: FmtSet | null;
  metric: Metric;
  players: Players;
  ag: ReportGrouping;
  by: string | null;
  hl: Highlight;
  sort: SortSpec | null;
  view: ReportView;
  act: string | null;
  filter: Record<string, string[]>;
  expanded: string | null;
}

/** Canonical key order of the written query (unknown keys keep their order after these). */
export const PARAM_ORDER = ['a', 'b', 'n', 'c', 'axis', 'fmtset', 'metric', 'players', 'ag', 'by', 'hl', 'sort', 'w', 'act', 'f', 'x'] as const;

const one = <T extends string>(v: string | undefined, list: readonly T[], dflt: T): T => (v != null && (list as readonly string[]).includes(v) ? (v as T) : dflt);

export function parseSort(s: string | undefined): SortSpec | null {
  if (!s) return null;
  const m = /^([A-Za-z0-9_:.~-]+?)(?:\.(asc|desc))?$/.exec(s);
  if (!m) return null;
  return { key: m[1], dir: (m[2] as 'asc' | 'desc' | undefined) ?? 'asc' };
}
export function serializeSort(s: SortSpec | null): string | null { return s ? `${s.key}.${s.dir}` : null; }

/** `pot:srp,l3b;kind:made` → { pot: ['srp','l3b'], kind: ['made'] }. */
export function parseFilter(s: string | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!s) return out;
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    const vals = part.slice(i + 1).split(',').filter(Boolean);
    if (vals.length) out[part.slice(0, i)] = vals;
  }
  return out;
}
export function serializeFilter(f: Record<string, string[]>): string | null {
  const parts = Object.entries(f).filter(([, v]) => v.length > 0).map(([k, v]) => `${k}:${v.join(',')}`);
  return parts.length ? parts.join(';') : null;
}

export function parseReportParams(p: Record<string, string>): ReportParams {
  const fmtset = p.fmtset === 'cash' || p.fmtset === 'mtt' || p.fmtset === 'both' ? p.fmtset : null;
  const axis = p.axis === 'depth' || p.axis === 'fmt' || p.axis === 'game' || p.axis === 'src' ? p.axis : null;
  return {
    a: p.a ? parseSolutionKey(p.a) : null,
    b: p.b ? parseSolutionKey(p.b) : null,
    line: splitLine(p.n),
    row: p.c || null,
    axis,
    fmtset,
    metric: one(p.metric, ['s', 'ev', 'eq'] as const, 's'),
    players: one(p.players, ['hero', 'opp', 'both'] as const, 'hero'),
    ag: one(p.ag, ['all', 'grouped', 'simple'] as const, 'all'),
    by: p.by || null,
    hl: one(p.hl, ['none', 'bg', 'text'] as const, 'none'),
    sort: parseSort(p.sort),
    view: p.w === 'c' ? 'chart' : 'table',
    act: p.act || null,
    filter: parseFilter(p.f),
    expanded: p.x || null,
  };
}

export interface ParamPatch {
  a?: SolutionId | null; b?: SolutionId | null; line?: string[]; row?: string | null; axis?: ReportParams['axis']; fmtset?: FmtSet | null;
  metric?: Metric; players?: Players; ag?: ReportGrouping; by?: string | null; hl?: Highlight; sort?: SortSpec | null; view?: ReportView;
  act?: string | null; filter?: Record<string, string[]>; expanded?: string | null;
}

/**
 * Applies a patch to the raw params and returns a new record in canonical key order. Only keys whose value is not
 * `undefined` change (a frame `onChange` that forwards every control passes `undefined` for the ones that did not
 * change, and those must keep their URL value); `null`, empty lists and the documented defaults remove the key, so a
 * fresh report keeps a short URL.
 */
export function patchParams(raw: Record<string, string>, patch: ParamPatch): Record<string, string> {
  const next: Record<string, string | null> = { ...raw };
  const set = (k: string, v: string | null) => { next[k] = v; };
  if (patch.a !== undefined) set('a', patch.a ? solutionKey(patch.a) : null);
  if (patch.b !== undefined) set('b', patch.b ? solutionKey(patch.b) : null);
  if (patch.line) set('n', patch.line.length ? joinLine(patch.line) : null);
  if (patch.row !== undefined) set('c', patch.row);
  if (patch.axis !== undefined) set('axis', patch.axis);
  if (patch.fmtset !== undefined) set('fmtset', patch.fmtset);
  if (patch.metric) set('metric', patch.metric === 's' ? null : patch.metric);
  if (patch.players) set('players', patch.players === 'hero' ? null : patch.players);
  if (patch.ag) set('ag', patch.ag === 'all' ? null : patch.ag);
  if (patch.by !== undefined) set('by', patch.by);
  if (patch.hl) set('hl', patch.hl === 'none' ? null : patch.hl);
  if (patch.sort !== undefined) set('sort', serializeSort(patch.sort));
  if (patch.view) set('w', patch.view === 'chart' ? 'c' : null);
  if (patch.act !== undefined) set('act', patch.act);
  if (patch.filter) set('f', serializeFilter(patch.filter));
  if (patch.expanded !== undefined) set('x', patch.expanded);
  const out: Record<string, string> = {};
  for (const k of PARAM_ORDER) { const v = next[k]; if (v != null && v !== '') out[k] = v; }
  for (const [k, v] of Object.entries(next)) if (!(PARAM_ORDER as readonly string[]).includes(k) && v != null && v !== '') out[k] = v;
  return out;
}

/** The formats a depth sweep covers: explicit `fmtset`, else both. */
export function fmtsOf(set: FmtSet | null): Fmt[] {
  if (set === 'cash') return ['cash'];
  if (set === 'mtt') return ['mtt'];
  return ['cash', 'mtt'];
}

/** Report kinds, their titles and the families each one supports (§2.7). */
export interface ReportKindInfo { kind: ReportKind; title: string; short: string; families: SolutionId['family'][]; needsB?: boolean; blurb: string }
export const REPORT_KIND_INFO: readonly ReportKindInfo[] = [
  { kind: 'pots', title: 'Pots (draw report)', short: 'Pots', families: ['hu'], blurb: 'Every pot type: how the big blind draws, snow and break rates, and the draw matchup grid.' },
  { kind: 'depth', title: 'Depth report', short: 'Depth', families: ['hu', 'rc', 'td'], blurb: 'One spot across every stack depth of the solution, class by class.' },
  { kind: 'game', title: 'Game report', short: 'Game', families: ['hu', 'mw', 'rc', 'td'], blurb: 'The same spot in every game: aggregate mix and node EV.' },
  { kind: 'oppdraw', title: 'Opponent-draw report', short: 'Opp draw', families: ['hu'], blurb: 'The in-position draw strategy against each big-blind draw count.' },
  { kind: 'positions', title: 'Positions report', short: 'Positions', families: ['mw'], blurb: 'Open and fold rates and the size mix by position, from the shipped tree.' },
  { kind: 'streets', title: 'Street summary', short: 'Streets', families: ['td'], blurb: 'Triple Draw pooled street summaries.' },
  { kind: 'cardremoval', title: 'Card-removal report', short: 'Blockers', families: ['rc'], blurb: 'Real-card pat rates by blocker tier and bluff rates after a snow.' },
  { kind: 'avr', title: 'Abstract vs real', short: 'Abs vs real', families: ['hu', 'rc'], needsB: true, blurb: 'The abstract preflop + draw solve next to the real-card solve.' },
  { kind: 'classx', title: 'Class across spots', short: 'Class across', families: ['hu', 'mw', 'rc', 'td'], blurb: 'One class or tier through every decision spot of the solution.' },
  { kind: 'compare', title: 'Spot vs spot', short: 'Compare', families: ['hu', 'mw', 'rc', 'td'], needsB: true, blurb: 'Two solutions and lines side by side, with deltas when the classes match.' },
  { kind: 'quality', title: 'Solution quality', short: 'Quality', families: ['hu', 'mw', 'rc', 'td'], blurb: 'Every catalog entry with its source, iterations and certificates.' },
];
const KIND_BY: Map<ReportKind, ReportKindInfo> = new Map(REPORT_KIND_INFO.map((k) => [k.kind, k]));
export function reportKindInfo(kind: ReportKind): ReportKindInfo { return KIND_BY.get(kind) as ReportKindInfo; }

/** Whether a report kind applies to a solution; returns a reason when it does not. */
export function kindSupport(kind: ReportKind, sol: SolutionId | null): true | string {
  const info = reportKindInfo(kind);
  if (kind === 'quality' || kind === 'compare') return true;
  if (!sol) return 'Choose a solution first';
  if (!info.families.includes(sol.family)) {
    const fams = info.families.map((f) => ({ hu: 'Heads-up NL', mw: 'Multiway', rc: 'Real-card', td: 'Triple Draw' })[f]).join(', ');
    return `${info.title} exists for ${fams} solutions`;
  }
  if ((kind === 'pots' || kind === 'oppdraw') && sol.src !== 'full') return `${info.title} needs a full-hand tree (Cash 50–200, MTT 50–100)`;
  if (kind === 'avr' && sol.family === 'hu' && sol.src !== 'pre') return 'Abstract vs real compares the preflop + draw source (src=pre) with the real-card solve';
  return true;
}

/** Default kind per family (§1.1 bare `#/reports`). */
export function defaultKindFor(sol: SolutionId): ReportKind {
  if (sol.family === 'hu') return sol.src === 'pre' ? 'depth' : 'pots';
  if (sol.family === 'rc') return 'depth';
  if (sol.family === 'mw') return 'positions';
  return 'streets';
}

/** The solution a kind opens with when the current one does not fit it. */
export function solutionForKind(kind: ReportKind, cur: SolutionId | null): SolutionId | null {
  if (kind === 'quality' || kind === 'compare') return cur;
  if (cur && kindSupport(kind, cur) === true) return cur;
  const game = cur?.game ?? 'deuce';
  const fmt = cur?.fmt ?? 'cash';
  const depth = cur?.depth ?? 100;
  switch (kind) {
    case 'pots': case 'oppdraw': return { family: 'hu', game, fmt: 'cash', depth: [50, 100, 150, 200].includes(depth) ? depth : 100, src: 'full' };
    case 'depth': return cur && (cur.family === 'rc' || cur.family === 'td') ? cur : { family: 'hu', game, fmt, depth, src: 'pre' };
    case 'positions': return { family: 'mw', game, fmt, depth, seats: 6 };
    case 'streets': return { family: 'td', game, fmt, depth };
    case 'cardremoval': return { family: 'rc', game, fmt, depth };
    case 'avr': return { family: 'hu', game, fmt, depth, src: 'pre' };
    default: return cur ?? { family: 'hu', game, fmt, depth, src: 'full' };
  }
}

