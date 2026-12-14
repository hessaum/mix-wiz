// Review › Hands filter string (`f=`, SPEC §2.10.1) and the per-hand metrics shown in the table.
// Grammar: space-separated terms `key:value` (values with spaces in double quotes) plus the bare term `starred`:
//   source:practice|manual|paste  session:<id>  starred  game:<slug>  family:hu|mw|rc|td  seat:<LP|BB|SB|CO…>
//   round:pre|draw1|bet1|draw2|bet2|draw3|bet3  decision:draw|bet  class:<row key>  opp:0..3 (opponent's first draw)
//   grade:<best|good|slip|miss|blunder|off> (worst grade at least this bad)  loss:<bb> (EV loss ≥)  from:/to:YYYY-MM-DD
//   line:"r2.5 c | d2 *"  stat:<leak stat>[/<scope>]  status:analyzed|partial|unsupported
// Pure module (relative imports), tested with node --test.
import type { GameSlug, Family } from '../../contracts/ids.ts';
import type { Street } from '../../contracts/node.ts';
import type { Grade, HandRecord } from '../../contracts/practice.ts';
import { isFamily, isGameSlug } from '../../domain/games.ts';
import { GRADE_SEVERITY, handLine, handLineSizes, type SizeIndex, handLoss, handScore, handFreqDiff, isLineFilterError, matchLineFilter, parseLineFilter, worstGrade } from '../../domain/lineFilter.ts';
export { sizeIndex } from '../../domain/lineFilter.ts';
export { GRADE_SEVERITY, worstGrade, handLoss, handScore, handFreqDiff, gradedCount } from '../../domain/lineFilter.ts';
import { handInStat } from '../../domain/leaks.ts';
import { seatLabelOf } from '../../domain/hhParse.ts';

export interface HandFilter {
  source?: HandRecord['source'];
  session?: string;
  starred?: boolean;
  game?: GameSlug;
  family?: Family;
  seat?: string;
  round?: Street;
  decision?: 'draw' | 'bet';
  cls?: string;
  opp?: 0 | 1 | 2 | 3;
  grade?: Grade;
  loss?: number;
  from?: string;
  to?: string;
  line?: string;
  stat?: string;
  status?: 'analyzed' | 'partial' | 'unsupported';
}

/** `badLine`: the text of a `line:` term that did not parse (kept so the Line field can show it with its error). */
export interface FilterParse { filter: HandFilter; errors: string[]; badLine?: string }

const STREETS: readonly Street[] = ['pre', 'draw1', 'bet1', 'draw2', 'bet2', 'draw3', 'bet3'];
const GRADES: readonly Grade[] = ['best', 'good', 'slip', 'miss', 'blunder', 'off'];


function tokenize(s: string): string[] {
  const out: string[] = [];
  const re = /(\w+):"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) out.push(m[1] != null ? `${m[1]}:${m[2]}` : m[3]);
  return out;
}

export function parseHandFilter(s: string | undefined | null): FilterParse {
  const filter: HandFilter = {};
  const errors: string[] = [];
  let badLine: string | undefined;
  if (!s) return { filter, errors };
  for (const term of tokenize(s)) {
    if (term === 'starred') { filter.starred = true; continue; }
    const i = term.indexOf(':');
    if (i <= 0) { errors.push(`Unknown filter "${term}"`); continue; }
    const k = term.slice(0, i);
    const v = term.slice(i + 1);
    switch (k) {
      case 'source': if (v === 'practice' || v === 'manual' || v === 'paste') filter.source = v; else errors.push(`Unknown source "${v}"`); break;
      case 'session': filter.session = v; break;
      case 'game': if (isGameSlug(v)) filter.game = v; else errors.push(`Unknown game "${v}"`); break;
      case 'family': if (isFamily(v)) filter.family = v; else errors.push(`Unknown family "${v}"`); break;
      case 'seat': filter.seat = v.toUpperCase(); break;
      case 'round': if ((STREETS as readonly string[]).includes(v)) filter.round = v as Street; else errors.push(`Unknown round "${v}"`); break;
      case 'decision': if (v === 'draw' || v === 'bet') filter.decision = v; else errors.push(`Unknown decision type "${v}"`); break;
      case 'class': filter.cls = v; break;
      case 'opp': { const n = Number(v); if (n === 0 || n === 1 || n === 2 || n === 3) filter.opp = n; else errors.push(`Opponent draw must be 0–3, got "${v}"`); break; }
      case 'grade': if ((GRADES as readonly string[]).includes(v)) filter.grade = v as Grade; else errors.push(`Unknown grade "${v}"`); break;
      case 'loss': { const n = Number(v); if (Number.isFinite(n) && n >= 0) filter.loss = n; else errors.push(`EV loss must be a number, got "${v}"`); break; }
      case 'from': case 'to': if (/^\d{4}-\d{2}-\d{2}$/.test(v)) filter[k] = v; else errors.push(`Dates are YYYY-MM-DD, got "${v}"`); break;
      case 'line': {
        const p = parseLineFilter(v);
        if (isLineFilterError(p)) { errors.push(`Line: ${p.error}`); badLine = v; } else filter.line = v;
        break;
      }
      case 'stat': filter.stat = v; break;
      case 'status': if (v === 'analyzed' || v === 'partial' || v === 'unsupported') filter.status = v; else errors.push(`Unknown status "${v}"`); break;
      default: errors.push(`Unknown filter "${k}"`);
    }
  }
  return { filter, errors, ...(badLine != null ? { badLine } : {}) };
}

const quote = (v: string) => (/[\s"]/.test(v) ? `"${v.replace(/"/g, '')}"` : v);

/** Canonical filter string (stable order). */
export function formatHandFilter(f: HandFilter): string {
  const t: string[] = [];
  if (f.source) t.push(`source:${f.source}`);
  if (f.session) t.push(`session:${quote(f.session)}`);
  if (f.starred) t.push('starred');
  if (f.game) t.push(`game:${f.game}`);
  if (f.family) t.push(`family:${f.family}`);
  if (f.seat) t.push(`seat:${f.seat}`);
  if (f.round) t.push(`round:${f.round}`);
  if (f.decision) t.push(`decision:${f.decision}`);
  if (f.cls) t.push(`class:${quote(f.cls)}`);
  if (f.opp != null) t.push(`opp:${f.opp}`);
  if (f.grade) t.push(`grade:${f.grade}`);
  if (f.loss != null) t.push(`loss:${f.loss}`);
  if (f.from) t.push(`from:${f.from}`);
  if (f.to) t.push(`to:${f.to}`);
  if (f.line) t.push(`line:"${f.line.replace(/"/g, '')}"`);
  if (f.stat) t.push(`stat:${f.stat}`);
  if (f.status) t.push(`status:${f.status}`);
  return t.join(' ');
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** `sizes`: implied raise sizes learnt from the whole history (`sizeIndex`), so `r3` and `r2.5` filters tell sizes apart. */
export function matchHand(h: HandRecord, f: HandFilter, sizes?: SizeIndex): boolean {
  if (f.source && h.source !== f.source) return false;
  if (f.session && h.sessionId !== f.session) return false;
  if (f.starred && !h.starred) return false;
  if (f.game && h.sol.game !== f.game) return false;
  if (f.family && h.sol.family !== f.family) return false;
  if (f.seat && seatLabelOf(h.sol, h.heroSeat) !== f.seat) return false;
  if (f.round && !h.decisions.some((d) => d.street === f.round)) return false;
  if (f.decision && !h.decisions.some((d) => d.decisionType === f.decision)) return false;
  if (f.cls && h.heroClassStart !== f.cls && !h.decisions.some((d) => d.rowKey === f.cls)) return false;
  if (f.opp != null && (h.villains[0]?.drawCounts?.[0] ?? null) !== f.opp) return false;
  if (f.grade) {
    const w = worstGrade(h);
    if (w == null || GRADE_SEVERITY[w] < GRADE_SEVERITY[f.grade]) return false;
  }
  if (f.loss != null && (handLoss(h) ?? 0) < f.loss - 1e-9) return false;
  if (f.from && dayKey(h.at) < f.from) return false;
  if (f.to && dayKey(h.at) > f.to) return false;
  if (f.line) {
    const p = parseLineFilter(f.line);
    if (!isLineFilterError(p)) {
      const line = handLine(h);
      if (!matchLineFilter(p, line, handLineSizes(h, line, sizes))) return false;
    }
  }
  if (f.stat && !handInStat(h, f.stat)) return false;
  if (f.status && (h.status ?? 'analyzed') !== f.status) return false;
  return true;
}

// ───────────── sorting ─────────────

export type SortKey = 'time' | 'solution' | 'seat' | 'result' | 'worst' | 'evloss' | 'score' | 'freqdiff' | 'class';
export const SORT_KEYS: readonly SortKey[] = ['time', 'solution', 'seat', 'result', 'worst', 'evloss', 'score', 'freqdiff', 'class'];
export interface SortSpec { key: SortKey; dir: 'asc' | 'desc' }
export const DEFAULT_SORT: SortSpec = { key: 'evloss', dir: 'desc' };

export function parseSort(s: string | undefined | null): SortSpec {
  if (!s) return DEFAULT_SORT;
  const [k, d] = s.split('.');
  if (!(SORT_KEYS as readonly string[]).includes(k)) return DEFAULT_SORT;
  return { key: k as SortKey, dir: d === 'asc' ? 'asc' : 'desc' };
}

export function formatSort(s: SortSpec): string { return `${s.key}.${s.dir}`; }

function sortValue(h: HandRecord, k: SortKey): number | string | null {
  switch (k) {
    case 'time': return h.at;
    case 'solution': return `${h.sol.family}:${h.sol.game}:${h.sol.fmt}:${String(h.sol.depth).padStart(4, '0')}`;
    case 'seat': return seatLabelOf(h.sol, h.heroSeat);
    case 'result': return h.end.heroNetBb;
    case 'worst': { const w = worstGrade(h); return w == null ? null : GRADE_SEVERITY[w]; }
    case 'evloss': return handLoss(h);
    case 'score': return handScore(h);
    case 'freqdiff': return handFreqDiff(h);
    case 'class': return h.heroClassStart;
  }
}

/** Sorts hands; nulls last in both directions; ties fall back to newest first. */
export function sortHands(hands: readonly HandRecord[], s: SortSpec): HandRecord[] {
  const dir = s.dir === 'asc' ? 1 : -1;
  return [...hands].sort((a, b) => {
    const va = sortValue(a, s.key);
    const vb = sortValue(b, s.key);
    if (va == null && vb == null) return b.at - a.at;
    if (va == null) return 1;
    if (vb == null) return -1;
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
    return c !== 0 ? c * dir : b.at - a.at;
  });
}
