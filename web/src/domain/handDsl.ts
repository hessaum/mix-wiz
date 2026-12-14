// Range DSL v1 (SPEC §2.8 "Range syntax v1"): parser, compiler and combo counter. Owner: WP8.
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2). Self-contained on
// purpose: comparisons (`86-`, `<=86`, `>=TT`) check no-pair / straight / flush and rank order directly, so ranges never
// depend on the D12 evaluator gate (§0.4). Class terms (`#pat8`) need the game's `.bin` pre table (or class counts for
// pure class unions); everything else is computed from the five cards.
//
//   range   := term (',' term)*                       union (a hand's weight is the max over terms)
//   term    := item (('&' | ':') item)* ('!' item)*    intersection (min), then subtraction
//   item    := (exact | pattern | class | percent | cmp | macro | '(' range ')') ['@' weight]
//   exact   := 7s5d4c3h2s                              (4 cards for badugi; suit glyphs and `10` accepted)
//   pattern := (rank | 'x' | '[' ranks ']'){5} ['f' | 'nf']
//   cmp     := ('<=' | '≤') lowSpec | lowSpec '-'  ·  High: '>=' spec | spec '+'
//   class   := '#' slug | '#' SHORT
//   percent := N '%' | A '%-' B '%'
//   macro   := '$' name   ($wheel $low8 $nopair $rainbow $pat8+ $snowable $smooth8, plus user library macros)
import type { GameSlug } from '../contracts/ids.ts';
import { SHORT } from './classes.ts';
import { handSize } from './cards.ts';

// ───────────── cards ─────────────
const RANKS = '23456789TJQKA';
const SUIT_OF: Record<string, number> = { c: 0, d: 1, h: 2, s: 3, '♣': 0, '♦': 1, '♥': 2, '♠': 3, '♧': 0, '♢': 1, '♡': 2, '♤': 3 };
const SUIT_RE = 'cdhs♣♦♥♠♧♢♡♤';

/** Rank value 2..14 (ace high) of a rank character, or null. */
function rankVal(ch: string): number | null {
  const i = RANKS.indexOf(ch.toUpperCase());
  return i < 0 ? null : i + 2;
}
const rankChar = (r: number): string => (r === 1 ? 'A' : RANKS[r - 2]);
/** Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3), as in the `.bin` index (§0.3). */
const idOf = (rank: number, suit: number): number => (rank - 2) * 4 + suit;


// binomials C(n, k) for n ≤ 52, k ≤ 5
const BIN: number[][] = (() => {
  const t: number[][] = [];
  for (let n = 0; n <= 52; n++) {
    t.push([]);
    for (let k = 0; k <= 5; k++) t[n].push(k === 0 ? 1 : n === 0 ? 0 : t[n - 1][k - 1] + (k <= n - 1 ? t[n - 1][k] : 0));
  }
  return t;
})();
function nck(n: number, k: number): number { return n < 0 || k < 0 || k > n ? 0 : k <= 5 && n <= 52 ? BIN[n][k] : NaN; }
/** Colex index Σ C(a_i, i+1) of sorted card ids (works for 4 and 5 cards). */
function colexOf(sorted: readonly number[]): number { let x = 0; for (let i = 0; i < sorted.length; i++) x += BIN[sorted[i]][i + 1]; return x; }

// ───────────── games ─────────────
type LowRule = 'deuce' | 'a5' | 'badugi' | null;
/** Low ordering of the game's low half (§2.8): deuce and badeucy play 2-7 (straights and flushes count against),
 *  a5 / badacey / archie play ace-to-five (ace low, straights and flushes ignored), badugi plays 4-card badugi low. */
export function dslLowRule(game: GameSlug): LowRule {
  if (game === 'deuce' || game === 'badeucy') return 'deuce';
  if (game === 'a5' || game === 'badacey' || game === 'archie') return 'a5';
  if (game === 'badugi') return 'badugi';
  return null;
}
const hasHighHalf = (game: GameSlug): boolean => game === 'high' || game === 'archie';

// ───────────── AST ─────────────
export type DslSlot = { k: 'r'; r: number } | { k: 'set'; mask: number } | { k: 'x' };
export type DslItem =
  | { t: 'exact'; ids: number[]; colex: number }
  | { t: 'pattern'; slots: DslSlot[]; suit: 'f' | 'nf' | null }
  | { t: 'class'; idx: number; slug: string }
  | { t: 'percent'; from: number; to: number }
  | { t: 'low'; ranks: number[]; rule: Exclude<LowRule, null> }
  | { t: 'high'; cat: number; ranks: number[] }
  | { t: 'nopair' } | { t: 'rainbow' }
  | { t: 'group'; body: DslRange; macro?: string };
export type DslNode = DslItem & { w: number; at: number; end: number };
export interface DslTerm { inc: DslNode[]; exc: DslNode[] }
export interface DslRange { terms: DslTerm[] }

export type HandDslResult = { ok: true; ast: DslRange; text: string } | { ok: false; error: string; at: number };

export interface DslClass { slug: string; label?: string; short?: string }
export interface DslEnv {
  /** Pre classes in class order (strongest first). Needed to resolve `#slug` / `#SHORT` and `N%`. When absent, any
   *  syntactically valid slug is accepted and resolved later (index −1). */
  classes?: readonly DslClass[];
  /** User library macros (`$name` → range text). Built-ins take precedence. */
  macros?: Readonly<Record<string, string>>;
}

class DslError extends Error {
  at: number;
  constructor(msg: string, at: number) { super(msg); this.at = at; }
}

// Built-in macros (§2.8). `null` = not defined for the game (reported as an error with the reason).
export interface DslMacroDef { name: string; describe: string; text(game: GameSlug, classes: readonly DslClass[] | undefined): string | null; why?: string }
export const DSL_MACROS: readonly DslMacroDef[] = [
  { name: 'wheel', describe: 'the nuts low: A-5-4-3-2 (A-5 family) or 7-5-4-3-2 not suited (2-7 family)',
    text: (g) => (dslLowRule(g) === 'deuce' ? '75432 nf' : g === 'badugi' ? '(A432&$rainbow)' : 'A5432') },
  { name: 'low8', describe: 'any made 8-low or better under the game\'s low ordering',
    text: (g) => (dslLowRule(g) ? '8-' : null), why: 'High has no low half' },
  { name: 'nopair', describe: 'no two cards of the same rank', text: () => '' },
  { name: 'rainbow', describe: 'four different suits (badugi family)', text: () => '' },
  { name: 'pat8+', describe: 'every pat class of 8-low or better',
    text: (_g, cls) => {
      const pats = (cls ?? []).filter((c) => { const m = /^pat(\d+)$/.exec(c.slug); return m != null && Number(m[1]) <= 8; });
      return pats.length ? pats.map((c) => `#${c.slug}`).join(',') : null;
    }, why: 'this game has no pat-N classes' },
  { name: 'snowable', describe: 'snow candidates: the weakest class (3+ card draws / trash)',
    text: (_g, cls) => {
      if (!cls || cls.length === 0) return null;
      const d3 = cls.find((c) => c.slug === 'draw3_plus');
      return `#${(d3 ?? cls[cls.length - 1]).slug}`;
    }, why: 'class list not loaded' },
  { name: 'smooth8', describe: 'smooth 8-lows: 8-6 or better, excluding 7-lows',
    text: (g) => (dslLowRule(g) && g !== 'badugi' ? '(86-!7-)' : null), why: 'no 5-card low in this game' },
];
const BUILTIN = new Map(DSL_MACROS.map((m) => [m.name, m]));

/** Example ranges per game for the `?` popover. */
export function dslExamples(game: GameSlug): { text: string; means: string }[] {
  const low = dslLowRule(game);
  const out: { text: string; means: string }[] = [];
  if (game === 'badugi') {
    out.push({ text: 'As2d3h4c', means: 'one exact 4-card hand' }, { text: 'A432', means: 'A-4-3-2 any suits' },
      { text: '7-', means: '7-high badugi or better' }, { text: '$rainbow', means: 'four different suits' });
    return out;
  }
  if (game === 'deuce' || game === 'a5') out.push({ text: '#pat8,#pat9', means: 'Pat 8 or Pat 9 classes' }, { text: '#draw1_7@0.5', means: 'half of the 1-card draws to a 7' });
  else out.push({ text: '#pre0,#pre1', means: 'the two strongest classes' });
  out.push({ text: '7s5d4c3h2s', means: 'one exact hand' }, { text: '7543x', means: '7-5-4-3 plus any other unpaired rank' },
    { text: '[2-5]xxxx nf', means: 'one card from 2–5 and four unpaired others, not a flush' });
  if (low) out.push({ text: '86-', means: '8-6 low or better (made, under this game\'s low rules)' }, { text: '<=86', means: 'same as 86-' });
  if (hasHighHalf(game)) out.push({ text: '>=TT', means: 'a pair of tens or any better high hand' }, { text: 'TT+', means: 'same as >=TT' });
  out.push({ text: '10%', means: 'top 10% of dealt hands by class order' }, { text: '10%-25%', means: 'a band of the class ladder' },
    { text: '(#pat8,#pat9)!$wheel', means: 'groups and subtraction' });
  return out;
}

// ───────────── parser ─────────────
interface PState { s: string; i: number; game: GameSlug; env: DslEnv; n: 4 | 5; depth: number }

function ws(p: PState): void { while (p.i < p.s.length && /\s/.test(p.s[p.i])) p.i++; }
function peek(p: PState): string { return p.s[p.i] ?? ''; }

function parseRange(p: PState, closing: string | null): DslRange {
  const terms: DslTerm[] = [];
  for (;;) {
    ws(p);
    terms.push(parseTerm(p));
    ws(p);
    const c = peek(p);
    if (c === ',') { p.i++; continue; }
    if (closing != null && c === closing) return { terms };
    if (c === '') {
      if (closing != null) throw new DslError(`Missing "${closing}"`, p.i);
      return { terms };
    }
    throw new DslError(`Unexpected "${c}"`, p.i);
  }
}

function parseTerm(p: PState): DslTerm {
  const inc: DslNode[] = [parseItem(p)];
  for (;;) {
    ws(p);
    const c = peek(p);
    if (c === '&' || c === ':') { p.i++; ws(p); inc.push(parseItem(p)); continue; }
    break;
  }
  const exc: DslNode[] = [];
  for (;;) {
    ws(p);
    if (peek(p) === '!') { p.i++; ws(p); exc.push(parseItem(p)); continue; }
    break;
  }
  return { inc, exc };
}

function parseItem(p: PState): DslNode {
  const at = p.i;
  const item = parsePrimary(p);
  let w = 1;
  ws(p);
  if (peek(p) === '@') {
    p.i++;
    const m = /^(\d*\.?\d+)/.exec(p.s.slice(p.i));
    if (!m) throw new DslError('Expected a weight after "@" (0–1, e.g. @0.5)', p.i);
    w = Number(m[1]);
    if (!(w > 0 && w <= 1)) throw new DslError('Weights must be in (0, 1]', p.i);
    p.i += m[1].length;
  }
  return { ...item, w, at, end: p.i } as DslNode;
}

const EXACT_CARD = new RegExp(`^(10|[2-9tjqka])([${SUIT_RE}])`, 'i');

function parsePrimary(p: PState): DslItem {
  const c = peek(p);
  if (c === '') throw new DslError('Expected a hand, pattern, #class, N%, comparison or $macro', p.i);
  if (c === '(') {
    p.i++;
    const body = parseRange(p, ')');
    p.i++;
    return { t: 'group', body };
  }
  if (c === '#') return parseClass(p);
  if (c === '$') return parseMacro(p);
  if (p.s.startsWith('<=', p.i) || c === '≤') {
    p.i += c === '≤' ? 1 : 2;
    ws(p);
    const at = p.i;
    const ranks = readRankList(p);
    if (ranks.length === 0) throw new DslError('Expected a low like 86 after "<="', at);
    return lowItem(p, ranks, at);
  }
  if (p.s.startsWith('>=', p.i) || c === '≥') {
    p.i += c === '≥' ? 1 : 2;
    ws(p);
    const at = p.i;
    const ranks = readRankList(p);
    if (ranks.length === 0) throw new DslError('Expected a hand like TT after ">="', at);
    return highItem(p, ranks, at);
  }
  // exact hand?
  if (EXACT_CARD.test(p.s.slice(p.i))) return parseExact(p);
  // percent?
  const pm = /^(\d+(?:\.\d+)?)%(?:\s*-\s*(\d+(?:\.\d+)?)%)?/.exec(p.s.slice(p.i));
  if (pm) {
    const at = p.i;
    const a = Number(pm[1]);
    const b = pm[2] != null ? Number(pm[2]) : null;
    p.i += pm[0].length;
    const from = b == null ? 0 : a;
    const to = b == null ? a : b;
    if (!(to > from) || to > 100) throw new DslError(b == null ? 'Percent must be in (0, 100]' : 'Write a band low to high, within 0–100% (e.g. 10%-25%)', at);
    return { t: 'percent', from: from / 100, to: to / 100 };
  }
  if (/[2-9tjqkax[1]/i.test(c)) return parsePatternish(p);
  throw new DslError(`Unexpected "${c}"`, p.i);
}

function parseClass(p: PState): DslItem {
  const at = p.i;
  p.i++;
  const m = /^[A-Za-z0-9_]+/.exec(p.s.slice(p.i));
  if (!m) throw new DslError('Expected a class after "#" (e.g. #pat8)', at);
  const name = m[0];
  p.i += name.length;
  const classes = p.env.classes;
  if (!classes) {
    if (!/^[a-z0-9_]+$/i.test(name)) throw new DslError(`Unknown class "#${name}"`, at);
    return { t: 'class', idx: -1, slug: name };
  }
  let idx = classes.findIndex((c) => c.slug === name);
  if (idx < 0) idx = classes.findIndex((c) => c.slug.toLowerCase() === name.toLowerCase());
  if (idx < 0) {
    const shorts = classes.map((c, i) => c.short ?? SHORT[p.game]?.[i] ?? null);
    idx = shorts.findIndex((sh) => sh != null && sh.toLowerCase() === name.toLowerCase());
  }
  if (idx < 0) {
    const near = classes.filter((c) => c.slug.startsWith(name.replace(/\d+$/, ''))).slice(0, 4).map((c) => `#${c.slug}`);
    throw new DslError(`Unknown class "#${name}"${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}`, at);
  }
  return { t: 'class', idx, slug: classes[idx].slug };
}

function parseMacro(p: PState): DslItem {
  const at = p.i;
  p.i++;
  const m = /^[A-Za-z0-9_+.-]+/.exec(p.s.slice(p.i));
  if (!m) throw new DslError('Expected a macro name after "$"', at);
  // a trailing '+' belongs to the name only for built-ins like pat8+
  let name = m[0];
  if (!BUILTIN.has(name) && !(p.env.macros && name in p.env.macros)) {
    const trimmed = name.replace(/[.+-]+$/, '');
    if (BUILTIN.has(trimmed) || (p.env.macros && trimmed in p.env.macros)) name = trimmed;
  }
  p.i += name.length;
  if (name === 'nopair') return { t: 'nopair' };
  if (name === 'rainbow') return { t: 'rainbow' };
  let text: string | null;
  const def = BUILTIN.get(name);
  if (def) {
    text = def.text(p.game, p.env.classes);
    if (text == null) throw new DslError(`$${name} is not defined here: ${def.why ?? 'not available for this game'}`, at);
  } else if (p.env.macros && name in p.env.macros) {
    text = p.env.macros[name];
  } else {
    throw new DslError(`Unknown macro "$${name}"`, at);
  }
  if (p.depth >= 8) throw new DslError(`Macro $${name} nests too deeply`, at);
  const sub: PState = { s: text, i: 0, game: p.game, env: p.env, n: p.n, depth: p.depth + 1 };
  try {
    const body = parseRange(sub, null);
    return { t: 'group', body, macro: name };
  } catch (e) {
    if (e instanceof DslError) throw new DslError(`In $${name}: ${e.message}`, at);
    throw e;
  }
}

function parseExact(p: PState): DslItem {
  const at = p.i;
  const ids: number[] = [];
  for (;;) {
    if (ids.length > 0 && ids.length < p.n) {
      const sp = /^\s+/.exec(p.s.slice(p.i));
      if (sp && EXACT_CARD.test(p.s.slice(p.i + sp[0].length))) p.i += sp[0].length;
    }
    const m = EXACT_CARD.exec(p.s.slice(p.i));
    if (!m) break;
    const r = m[1] === '10' ? 10 : rankVal(m[1]);
    const suit = SUIT_OF[m[2].toLowerCase()] ?? SUIT_OF[m[2]];
    const id = idOf(r as number, suit);
    if (ids.includes(id)) throw new DslError(`Duplicate card ${rankChar(r as number)}${'cdhs'[suit]}`, p.i);
    ids.push(id);
    p.i += m[0].length;
  }
  if (ids.length !== p.n) throw new DslError(`An exact hand has ${p.n} cards (found ${ids.length})`, at);
  const sorted = [...ids].sort((a, b) => a - b);
  return { t: 'exact', ids: sorted, colex: colexOf(sorted) };
}

/** Reads ranks (no x, no sets): "86", "T9", "1098" ("10" counts as T). */
function readRankList(p: PState): number[] {
  const out: number[] = [];
  for (;;) {
    if (p.s.startsWith('10', p.i)) { out.push(10); p.i += 2; continue; }
    const r = rankVal(peek(p));
    if (r == null || peek(p) === '') break;
    out.push(r);
    p.i++;
  }
  return out;
}

function parsePatternish(p: PState): DslItem {
  const at = p.i;
  const slots: DslSlot[] = [];
  for (;;) {
    const c = peek(p);
    if (c === '') break;
    if (p.s.startsWith('10', p.i)) { slots.push({ k: 'r', r: 10 }); p.i += 2; continue; }
    if (c === 'x' || c === 'X') { slots.push({ k: 'x' }); p.i++; continue; }
    if (c === '[') { slots.push(parseSet(p)); continue; }
    const r = rankVal(c);
    if (r == null) break;
    slots.push({ k: 'r', r });
    p.i++;
  }
  if (slots.length === 0) throw new DslError(`Unexpected "${peek(p)}"`, at);
  const onlyRanks = slots.every((s) => s.k === 'r');
  const ranks = slots.map((s) => (s.k === 'r' ? s.r : 0));
  if (onlyRanks && peek(p) === '-' && !/^-\s*\d+(\.\d+)?%/.test(p.s.slice(p.i))) { p.i++; return lowItem(p, ranks, at); }
  if (onlyRanks && peek(p) === '+') { p.i++; return highItem(p, ranks, at); }
  if (slots.length !== p.n) {
    if (onlyRanks && slots.length < p.n) throw new DslError(`A pattern needs ${p.n} ranks (use x for any other rank), or add "-" for a low comparison (e.g. ${ranks.map(rankChar).join('')}-)`, at);
    throw new DslError(`A pattern has exactly ${p.n} slots (found ${slots.length})`, at);
  }
  // optional suit suffix: f | nf (whitespace allowed before it)
  const save = p.i;
  ws(p);
  const sm = /^(nf|f)(?![A-Za-z0-9_])/i.exec(p.s.slice(p.i));
  let suit: 'f' | 'nf' | null = null;
  if (sm) { suit = sm[1].toLowerCase() as 'f' | 'nf'; p.i += sm[0].length; } else p.i = save;
  if (suit === 'f' && p.n === 5 && new Set(ranks.filter(Boolean)).size < ranks.filter(Boolean).length) throw new DslError('A flush cannot contain a pair', at);
  return { t: 'pattern', slots, suit };
}

function parseSet(p: PState): DslSlot {
  const at = p.i;
  p.i++;
  let mask = 0;
  let prev: number | null = null;
  let span = false;
  for (;;) {
    ws(p);
    const c = peek(p);
    if (c === ']') { p.i++; break; }
    if (c === '') throw new DslError('Missing "]"', at);
    if (c === ',') { p.i++; continue; }
    if (c === '-') { if (prev == null) throw new DslError('A span needs a start rank ([2-5])', p.i); span = true; p.i++; continue; }
    let r: number | null;
    if (p.s.startsWith('10', p.i)) { r = 10; p.i += 2; } else { r = rankVal(c); p.i++; }
    if (r == null) throw new DslError(`Not a rank: "${c}"`, p.i - 1);
    if (span && prev != null) {
      let lo = Math.min(prev, r);
      let hi = Math.max(prev, r);
      // [A-5] (or [5-A]) is the ace-low span A,2,3,4,5
      if (hi === 14 && lo <= 5) { mask |= 1 << 14; hi = lo; lo = 2; }
      for (let x = lo; x <= hi; x++) mask |= 1 << x;
      span = false;
    } else {
      mask |= 1 << r;
    }
    prev = r;
  }
  if (span) throw new DslError('Unfinished span', at);
  if (mask === 0) throw new DslError('Empty rank set', at);
  return { k: 'set', mask };
}

function lowItem(p: PState, ranks: number[], at: number): DslItem {
  const rule = dslLowRule(p.game);
  if (!rule) throw new DslError('Low comparisons are not defined for High (try >=TT or TT+)', at);
  const vals = rule === 'deuce' ? ranks : ranks.map((r) => (r === 14 ? 1 : r));
  if (vals.length > p.n) throw new DslError(`A low has at most ${p.n} ranks`, at);
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] >= vals[i - 1]) throw new DslError(`Write a low high card first, without pairs (e.g. 86, not ${ranks.map(rankChar).join('')})`, at);
  }
  return { t: 'low', ranks: vals, rule };
}

/** High categories: 0 high card · 1 pair · 2 two pair · 3 trips · 4 straight · 5 flush · 6 full house · 7 quads · 8 straight flush. */
function highItem(p: PState, ranks: number[], at: number): DslItem {
  if (!hasHighHalf(p.game)) throw new DslError('High-hand comparisons (>=TT, TT+) apply to High and Archie 66', at);
  if (ranks.length === 0 || ranks.length > 5) throw new DslError('Expected a hand like TT, TTT or AK', at);
  const allSame = ranks.every((r) => r === ranks[0]);
  if (allSame && ranks.length >= 2) {
    const cat = ranks.length === 2 ? 1 : ranks.length === 3 ? 3 : 7;
    if (ranks.length === 5) throw new DslError('Five of a kind does not exist', at);
    return { t: 'high', cat, ranks: [ranks[0]] };
  }
  if (new Set(ranks).size !== ranks.length) throw new DslError('Write a pair as TT, trips as TTT, or a high card like AK', at);
  for (let i = 1; i < ranks.length; i++) if (ranks[i] >= ranks[i - 1]) throw new DslError('Write high cards high to low (AK, not KA)', at);
  return { t: 'high', cat: 0, ranks };
}

/** Range DSL parser (§2.8 grammar). `env.classes` resolves `#slug` / `#SHORT`; unknown names fail with a caret. */
export function parseHandDsl(text: string, game: GameSlug, env: DslEnv = {}): HandDslResult {
  const p: PState = { s: text, i: 0, game, env, n: handSize(game), depth: 0 };
  ws(p);
  if (p.i >= text.length) return { ok: false, error: 'Empty range', at: 0 };
  try {
    const ast = parseRange(p, null);
    return { ok: true, ast, text };
  } catch (e) {
    if (e instanceof DslError) return { ok: false, error: e.message, at: Math.min(e.at, text.length) };
    throw e;
  }
}

// ───────────── hand features ─────────────
/** Mutable per-hand features shared by compiled predicates (one object per evaluation loop). */
export interface DslHandFeat {
  n: number; ids: number[]; ranks: number[]; /* sorted desc, ace = 14 */ suits: number[];
  cnt: Int8Array; /* by rank 2..14 */ distinct: number; flush: boolean; suitCount: number;
  rankKey: number; /* sorted-desc ranks base 15 */ colex: number; cls: number; /* display class or −1 */
}
export function newDslHandFeat(): DslHandFeat {
  return { n: 0, ids: [], ranks: [], suits: [], cnt: new Int8Array(15), distinct: 0, flush: false, suitCount: 0, rankKey: 0, colex: 0, cls: -1 };
}
/** Fills `h` from sorted-ascending card ids. */
export function setDslHandFeat(h: DslHandFeat, sortedIds: readonly number[], cls = -1, colex?: number): void {
  const n = sortedIds.length;
  h.n = n;
  h.cnt.fill(0);
  let suitMask = 0;
  let firstSuit = -1;
  let flush = true;
  h.ids = sortedIds as number[];
  h.ranks.length = n;
  h.suits.length = n;
  for (let i = 0; i < n; i++) {
    const id = sortedIds[i];
    const r = (id >> 2) + 2;
    const s = id & 3;
    h.ranks[n - 1 - i] = r; // ids ascending ⇒ ranks ascending; store desc
    h.suits[i] = s;
    h.cnt[r]++;
    suitMask |= 1 << s;
    if (firstSuit < 0) firstSuit = s; else if (s !== firstSuit) flush = false;
  }
  let distinct = 0;
  for (let r = 2; r <= 14; r++) if (h.cnt[r]) distinct++;
  h.distinct = distinct;
  h.flush = n >= 5 && flush;
  h.suitCount = (suitMask & 1) + ((suitMask >> 1) & 1) + ((suitMask >> 2) & 1) + ((suitMask >> 3) & 1);
  let key = 0;
  for (let i = 0; i < n; i++) key = key * 15 + h.ranks[i];
  h.rankKey = key;
  h.colex = colex ?? colexOf(sortedIds);
  h.cls = cls;
}

function isStraightDesc(r: readonly number[], aceLowToo: boolean): boolean {
  if (r.length !== 5) return false;
  for (let i = 1; i < 5; i++) if (r[i] !== r[i - 1] - 1) {
    if (aceLowToo && r[0] === 14 && r[1] === 5 && r[2] === 4 && r[3] === 3 && r[4] === 2) return true;
    return false;
  }
  return true;
}

function lowMatch(h: DslHandFeat, spec: readonly number[], rule: 'deuce' | 'a5' | 'badugi'): boolean {
  if (h.distinct !== h.n) return false;
  let vals: number[];
  if (rule === 'deuce') {
    if (h.flush || isStraightDesc(h.ranks, false)) return false;
    vals = h.ranks;
  } else {
    if (rule === 'badugi' && h.suitCount !== h.n) return false;
    vals = h.ranks.map((r) => (r === 14 ? 1 : r)).sort((a, b) => b - a);
  }
  for (let i = 0; i < spec.length; i++) {
    if (vals[i] < spec[i]) return true;
    if (vals[i] > spec[i]) return false;
  }
  return true;
}

/** Standard high-hand category and tiebreak ranks (wheel counts as a 5-high straight). */
export function dslHighCategory(h: DslHandFeat): { cat: number; tb: number[] } {
  const groups: [number, number][] = [];
  for (let r = 14; r >= 2; r--) if (h.cnt[r]) groups.push([h.cnt[r], r]);
  groups.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const straight = h.n === 5 && h.distinct === 5 && isStraightDesc(h.ranks, true);
  const sTop = straight ? (h.ranks[0] === 14 && h.ranks[1] === 5 ? 5 : h.ranks[0]) : 0;
  if (straight && h.flush) return { cat: 8, tb: [sTop] };
  if (groups[0][0] === 4) return { cat: 7, tb: groups.map((g) => g[1]) };
  if (groups[0][0] === 3 && groups[1]?.[0] === 2) return { cat: 6, tb: groups.map((g) => g[1]) };
  if (h.flush) return { cat: 5, tb: h.ranks.slice() };
  if (straight) return { cat: 4, tb: [sTop] };
  if (groups[0][0] === 3) return { cat: 3, tb: groups.map((g) => g[1]) };
  if (groups[0][0] === 2 && groups[1]?.[0] === 2) return { cat: 2, tb: groups.map((g) => g[1]) };
  if (groups[0][0] === 2) return { cat: 1, tb: groups.map((g) => g[1]) };
  return { cat: 0, tb: h.ranks.slice() };
}

function highMatch(h: DslHandFeat, cat: number, ranks: readonly number[]): boolean {
  const hc = dslHighCategory(h);
  if (hc.cat !== cat) return hc.cat > cat;
  for (let i = 0; i < ranks.length; i++) {
    const v = hc.tb[i] ?? 0;
    if (v > ranks[i]) return true;
    if (v < ranks[i]) return false;
  }
  return true;
}

function patternMatch(h: DslHandFeat, slots: readonly DslSlot[]): boolean {
  if (slots.length !== h.n) return false;
  let fixedMask = 0;
  for (const s of slots) if (s.k === 'r') fixedMask |= 1 << s.r;
  const used = new Array<boolean>(slots.length).fill(false);
  const ranks = h.ranks;
  const fits = (r: number, s: DslSlot): boolean => (s.k === 'r' ? s.r === r : s.k === 'set' ? ((s.mask >> r) & 1) === 1 : h.cnt[r] === 1 && ((fixedMask >> r) & 1) === 0);
  const go = (i: number): boolean => {
    if (i === ranks.length) return true;
    for (let j = 0; j < slots.length; j++) {
      if (used[j] || !fits(ranks[i], slots[j])) continue;
      used[j] = true;
      if (go(i + 1)) { used[j] = false; return true; }
      used[j] = false;
    }
    return false;
  };
  return go(0);
}

// ───────────── compiler ─────────────
export interface DslCompileEnv {
  /** Fraction of dealt hands per pre class (class order). Needed for `N%` terms. */
  classShares?: readonly number[] | null;
}
export type DslWeightFn = (h: DslHandFeat) => number;

/** What a range needs to be evaluated hand by hand. */
export interface DslNeeds { classes: boolean; percent: boolean; exact: boolean; suits: boolean }
export function dslNeeds(ast: DslRange): DslNeeds {
  const need: DslNeeds = { classes: false, percent: false, exact: false, suits: false };
  const walk = (r: DslRange): void => {
    for (const t of r.terms) for (const n of [...t.inc, ...t.exc]) {
      if (n.t === 'class') need.classes = true;
      else if (n.t === 'percent') { need.percent = true; need.classes = true; }
      else if (n.t === 'exact') need.exact = true;
      else if (n.t === 'rainbow') need.suits = true;
      else if (n.t === 'group') walk(n.body);
    }
  };
  walk(ast);
  return need;
}

/** Per-class weight of a percent band over the class ladder (top N% by class order). */
export function dslPercentWeights(from: number, to: number, shares: readonly number[]): number[] {
  const out: number[] = [];
  let cum = 0;
  for (const sh of shares) {
    const lo = cum;
    const hi = cum + sh;
    const ov = Math.max(0, Math.min(hi, to) - Math.max(lo, from));
    out.push(sh > 0 ? Math.min(1, ov / sh) : 0);
    cum = hi;
  }
  return out;
}

function compileNode(n: DslNode, env: DslCompileEnv): DslWeightFn {
  const w = n.w;
  switch (n.t) {
    case 'exact': { const c = n.colex; return (h) => (h.colex === c ? w : 0); }
    case 'class': {
      const idx = n.idx;
      // an unresolved class (parsed without env.classes) matches nothing rather than every unclassified hand
      if (idx < 0) return () => 0;
      return (h) => (h.cls === idx ? w : 0);
    }
    case 'percent': {
      const shares = env.classShares;
      if (!shares) return () => 0;
      const pw = dslPercentWeights(n.from, n.to, shares);
      return (h) => (h.cls >= 0 ? (pw[h.cls] ?? 0) * w : 0);
    }
    case 'nopair': return (h) => (h.distinct === h.n ? w : 0);
    case 'rainbow': return (h) => (h.suitCount === Math.min(4, h.n) ? w : 0);
    case 'group': { const f = compileRange(n.body, env); return (h) => f(h) * w; }
    case 'pattern': {
      const slots = n.slots; const suit = n.suit;
      const memo = new Map<number, boolean>();
      return (h) => {
        let ok = memo.get(h.rankKey);
        if (ok === undefined) { ok = patternMatch(h, slots); memo.set(h.rankKey, ok); }
        if (!ok) return 0;
        if (suit === 'f' && !h.flush) return 0;
        if (suit === 'nf' && h.flush) return 0;
        return w;
      };
    }
    case 'low': {
      const ranks = n.ranks; const rule = n.rule;
      if (rule === 'badugi') return (h) => (lowMatch(h, ranks, rule) ? w : 0);
      const memo = new Map<number, boolean>();
      return (h) => {
        const k = h.rankKey * 2 + (h.flush ? 1 : 0);
        let ok = memo.get(k);
        if (ok === undefined) { ok = lowMatch(h, ranks, rule); memo.set(k, ok); }
        return ok ? w : 0;
      };
    }
    case 'high': {
      const cat = n.cat; const ranks = n.ranks;
      const memo = new Map<number, boolean>();
      return (h) => {
        const k = h.rankKey * 2 + (h.flush ? 1 : 0);
        let ok = memo.get(k);
        if (ok === undefined) { ok = highMatch(h, cat, ranks); memo.set(k, ok); }
        return ok ? w : 0;
      };
    }
  }
}

function compileRange(r: DslRange, env: DslCompileEnv): DslWeightFn {
  const terms = r.terms.map((t) => ({ inc: t.inc.map((n) => compileNode(n, env)), exc: t.exc.map((n) => compileNode(n, env)) }));
  return (h) => {
    let best = 0;
    for (const t of terms) {
      let v = 1;
      for (const f of t.inc) { const x = f(h); if (x < v) v = x; if (v === 0) break; }
      if (v <= best) continue;
      for (const f of t.exc) if (f(h) > 0) { v = 0; break; }
      if (v > best) best = v;
      if (best === 1) break;
    }
    return best;
  };
}

/** Compiles a parsed range to a per-hand weight in [0, 1] (used by the Lab counter and the equity engine). */
export function compileHandDsl(ast: DslRange, env: DslCompileEnv = {}): DslWeightFn { return compileRange(ast, env); }

/** Convenience: weight of one hand (cards as strings or sorted ids), with its display class when known. */
export function dslHandWeight(fn: DslWeightFn, cards: readonly (string | number)[], cls = -1): number {
  const ids = cards.map((c) => (typeof c === 'number' ? c : cardIdLoose(c))).sort((a, b) => a - b);
  if (ids.some((x) => x < 0)) return 0;
  const h = newDslHandFeat();
  setDslHandFeat(h, ids, cls);
  return fn(h);
}

function cardIdLoose(c: string): number {
  const m = EXACT_CARD.exec(c.trim());
  if (!m) return -1;
  const r = m[1] === '10' ? 10 : rankVal(m[1]);
  return r == null ? -1 : idOf(r, SUIT_OF[m[2].toLowerCase()] ?? SUIT_OF[m[2]]);
}

// ───────────── counting ─────────────
export interface DslCountEnv extends DslCompileEnv {
  /** Raw `.bin` pre table (2,598,960 bytes, colex-indexed); with `bucketMap` maps a hand to its display class. */
  classTable?: Uint8Array | null;
  /** Byte → display class (deuce: 13 refined buckets → 11 classes); identity when absent. */
  bucketMap?: readonly number[] | null;
  /** Number of display classes (for the per-class breakdown). */
  nClasses?: number;
  /** Combos per display class (from the table); enough for pure class unions without the table. */
  classCounts?: readonly number[] | null;
  /** Optional grouping for the breakdown (e.g. the post table at draws remaining 0): byte per hand → group index. */
  groupTable?: Uint8Array | null;
  groupMap?: readonly number[] | null;
  nGroups?: number;
  /** Dead card ids: hands containing them are not dealt. */
  dead?: readonly number[];
}
export interface DslCount {
  combos: number; total: number; share: number;
  /** Weighted combos per display class (or per group when a group table is given); null when unknown. */
  byGroup: number[] | null;
  /** True when every hand was counted exactly; false when a pure class union used class counts without dead-card removal. */
  exact: boolean;
  /** Set when the range needs the class table and it is not loaded yet. */
  needsTable: boolean;
}

/** Combos per display class from a raw table. */
export function dslClassCounts(table: Uint8Array, bucketMap: readonly number[] | null | undefined, nClasses: number): number[] {
  const raw = new Array<number>(256).fill(0);
  for (let i = 0; i < table.length; i++) raw[table[i]]++;
  const out = new Array<number>(nClasses).fill(0);
  for (let b = 0; b < 256; b++) {
    if (!raw[b]) continue;
    const c = bucketMap ? bucketMap[b] : b;
    if (c != null && c >= 0 && c < nClasses) out[c] += raw[b];
  }
  return out;
}

/** Pure union of class / percent items (no intersections, exclusions or other items) → per-class weights. */
function classUnionWeights(ast: DslRange, nClasses: number, shares: readonly number[] | null | undefined): number[] | null {
  const w = new Array<number>(nClasses).fill(0);
  const visit = (r: DslRange, scale: number): boolean => {
    for (const t of r.terms) {
      if (t.inc.length !== 1 || t.exc.length !== 0) return false;
      const n = t.inc[0];
      if (n.t === 'class') { if (n.idx < 0 || n.idx >= nClasses) return false; w[n.idx] = Math.max(w[n.idx], n.w * scale); }
      else if (n.t === 'percent') {
        if (!shares) return false;
        dslPercentWeights(n.from, n.to, shares).forEach((x, i) => { if (i < nClasses) w[i] = Math.max(w[i], x * n.w * scale); });
      } else if (n.t === 'group') { if (!visit(n.body, scale * n.w)) return false; }
      else return false;
    }
    return true;
  };
  return visit(ast, 1) ? w : null;
}

/** Pure union of exact hands (possibly grouped / weighted) → colex → {ids, weight}; null otherwise. */
function exactUnion(ast: DslRange): Map<number, { ids: number[]; w: number }> | null {
  const out = new Map<number, { ids: number[]; w: number }>();
  const visit = (r: DslRange, scale: number): boolean => {
    for (const t of r.terms) {
      if (t.inc.length !== 1 || t.exc.length !== 0) return false;
      const n = t.inc[0];
      if (n.t === 'exact') {
        const prev = out.get(n.colex);
        const w = n.w * scale;
        if (!prev || prev.w < w) out.set(n.colex, { ids: n.ids, w });
      } else if (n.t === 'group') { if (!visit(n.body, scale * n.w)) return false; }
      else return false;
    }
    return true;
  };
  return visit(ast, 1) && out.size > 0 ? out : null;
}

/** Total hands dealt with `dead` removed. */
export function dslTotalHands(n: number, deadCount: number): number { return nck(52 - deadCount, n); }

/**
 * Counts the combos of a range (weights included) and breaks them down per class (or group).
 * Fast paths: pure class unions use class counts; rank-only ranges (patterns, comparisons, $nopair, $wheel…)
 * enumerate rank multisets; anything else enumerates all C(52, n) hands (≈ 2.6M for 5 cards).
 */
export function countHandDsl(ast: DslRange, game: GameSlug, env: DslCountEnv = {}): DslCount {
  const n = handSize(game);
  const dead = env.dead ?? [];
  const total = dslTotalHands(n, dead.length);
  const need = dslNeeds(ast);
  const nClasses = env.nClasses ?? env.classCounts?.length ?? 0;
  const counts = env.classCounts ?? (env.classTable && nClasses ? dslClassCounts(env.classTable, env.bucketMap, nClasses) : null);
  const shares = env.classShares ?? (counts ? counts.map((c) => c / nck(52, n)) : null);
  const cenv: DslCompileEnv = { classShares: shares };

  // 0. pure union of exact hands: count them directly
  const exacts = exactUnion(ast);
  if (exacts && !env.groupTable) {
    const deadSet = new Set(dead);
    let combos = 0;
    const by = nClasses > 0 && env.classTable ? new Array<number>(nClasses).fill(0) : null;
    for (const [colex, e] of exacts) {
      if (e.ids.some((x) => deadSet.has(x))) continue;
      combos += e.w;
      if (by && env.classTable) {
        const b = env.classTable[colex];
        const c = env.bucketMap ? (env.bucketMap[b] ?? -1) : b;
        if (c >= 0 && c < nClasses) by[c] += e.w;
      }
    }
    return { combos, total, share: total ? combos / total : 0, byGroup: by, exact: true, needsTable: false };
  }

  // 1. pure class union
  if (need.classes && nClasses > 0 && !env.groupTable) {
    const w = classUnionWeights(ast, nClasses, shares);
    if (w && counts && (dead.length === 0 || !env.classTable)) {
      const by = w.map((x, i) => x * counts[i]);
      const combos = by.reduce((a, b) => a + b, 0);
      return { combos, total, share: total ? combos / total : 0, byGroup: by, exact: dead.length === 0, needsTable: false };
    }
  }
  if (need.classes && !env.classTable) {
    return { combos: NaN, total, share: NaN, byGroup: null, exact: false, needsTable: true };
  }
  const fn = compileRange(ast, cenv);
  const h = newDslHandFeat();

  // 2. rank-only fast path (no classes, exact hands, suits beyond flush, dead cards or groups)
  if (!need.classes && !need.exact && !need.suits && dead.length === 0 && !env.groupTable && n === 5) {
    let combos = 0;
    const ranks: number[] = [];
    const ids: number[] = [];
    const rec = (start: number, depth: number): void => {
      if (depth === 5) {
        // multiplicities
        const mult = new Map<number, number>();
        for (const r of ranks) mult.set(r, (mult.get(r) ?? 0) + 1);
        let ways = 1;
        for (const m of mult.values()) ways *= nck(4, m);
        const allDistinct = mult.size === 5;
        const flushWays = allDistinct ? 4 : 0;
        const plainWays = ways - flushWays;
        // representative non-flush hand: suits by multiplicity slot, then a mixed suit
        if (plainWays > 0) {
          const seen = new Map<number, number>();
          ids.length = 0;
          for (let i = 0; i < 5; i++) {
            const r = ranks[i];
            const k = seen.get(r) ?? 0;
            seen.set(r, k + 1);
            const suit = allDistinct ? (i === 0 ? 1 : 0) : k;
            ids.push(idOf(r, suit));
          }
          ids.sort((a, b) => a - b);
          setDslHandFeat(h, ids, -1, 0);
          combos += fn(h) * plainWays;
        }
        if (flushWays > 0) {
          ids.length = 0;
          for (const r of ranks) ids.push(idOf(r, 0));
          ids.sort((a, b) => a - b);
          setDslHandFeat(h, ids, -1, 0);
          combos += fn(h) * flushWays;
        }
        return;
      }
      for (let r = start; r <= 14; r++) {
        // at most 4 of a rank
        let c = 0;
        for (const x of ranks) if (x === r) c++;
        if (c >= 4) continue;
        ranks.push(r);
        rec(r, depth + 1);
        ranks.pop();
      }
    };
    rec(2, 0);
    return { combos, total, share: total ? combos / total : 0, byGroup: null, exact: true, needsTable: false };
  }

  // 3. full enumeration
  const deadMask = new Uint8Array(52);
  for (const d of dead) if (d >= 0 && d < 52) deadMask[d] = 1;
  const table = env.classTable ?? null;
  const bmap = env.bucketMap ?? null;
  const gTable = env.groupTable ?? null;
  const gMap = env.groupMap ?? null;
  const nGroups = gTable ? (env.nGroups ?? 0) : nClasses;
  const by = nGroups > 0 ? new Array<number>(nGroups).fill(0) : null;
  let combos = 0;
  const ids = new Array<number>(n).fill(0);
  if (n === 5) {
    for (let e = 4; e < 52; e++) {
      if (deadMask[e]) continue;
      const ce = BIN[e][5];
      for (let d = 3; d < e; d++) {
        if (deadMask[d]) continue;
        const cd = ce + BIN[d][4];
        for (let c = 2; c < d; c++) {
          if (deadMask[c]) continue;
          const cc = cd + BIN[c][3];
          for (let b = 1; b < c; b++) {
            if (deadMask[b]) continue;
            const cb = cc + BIN[b][2];
            for (let a = 0; a < b; a++) {
              if (deadMask[a]) continue;
              const idx = cb + a;
              ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d; ids[4] = e;
              let cls = -1;
              if (table) { const byte = table[idx]; cls = bmap ? (bmap[byte] ?? -1) : byte; }
              setDslHandFeat(h, ids, cls, idx);
              const x = fn(h);
              if (x > 0) {
                combos += x;
                if (by) {
                  if (gTable) { const g = gTable[idx]; const gi = gMap ? (gMap[g] ?? -1) : g; if (gi >= 0 && gi < nGroups) by[gi] += x; }
                  else if (cls >= 0 && cls < nGroups) by[cls] += x;
                }
              }
            }
          }
        }
      }
    }
  } else {
    for (let d = 3; d < 52; d++) {
      if (deadMask[d]) continue;
      for (let c = 2; c < d; c++) {
        if (deadMask[c]) continue;
        for (let b = 1; b < c; b++) {
          if (deadMask[b]) continue;
          for (let a = 0; a < b; a++) {
            if (deadMask[a]) continue;
            ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d;
            setDslHandFeat(h, ids, -1);
            combos += fn(h);
          }
        }
      }
    }
  }
  return { combos, total, share: total ? combos / total : 0, byGroup: by, exact: true, needsTable: false };
}

// ───────────── formatting helpers ─────────────
/** `#pat8@0.42,#pat9@0.88` from per-class weights (the Ranges-tab "Copy as Lab range" string); weights of 1 are omitted. */
export function formatClassRange(classes: readonly { slug: string }[], weights: readonly number[], digits = 2): string {
  const parts: string[] = [];
  classes.forEach((c, i) => {
    const w = weights[i] ?? 0;
    const r = Number(w.toFixed(digits));
    if (r <= 0) return;
    parts.push(r >= 1 ? `#${c.slug}` : `#${c.slug}@${r}`);
  });
  return parts.join(',');
}

/** Appends `#slug` (or `!#slug`) to a range text, as the composition panel does on click / Alt-click. */
export function appendClassTerm(text: string, slug: string, exclude: boolean): string {
  const t = text.trim();
  // `!` binds to the last term only, so a multi-term range is grouped before the class is subtracted
  if (exclude) return t ? `${hasTopLevelComma(t) ? `(${t})` : t}!#${slug}` : '';
  return t ? `${t},#${slug}` : `#${slug}`;
}
function hasTopLevelComma(t: string): boolean {
  let depth = 0;
  for (const ch of t) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
}

/** Inlines user library macros (`$name` → `(text)`, recursively, built-ins left alone) so a range can be sent to an
 *  engine that does not know the library. Unknown names are left in place (the engine reports them). */
export function expandUserMacros(text: string, macros: Readonly<Record<string, string>> | undefined): string {
  if (!macros || !Object.keys(macros).length || !text.includes('$')) return text;
  const own = (k: string): boolean => Object.prototype.hasOwnProperty.call(macros, k);
  let out = text;
  for (let depth = 0; depth < 8 && out.includes('$'); depth++) {
    let changed = false;
    out = out.replace(/\$([A-Za-z0-9_+.-]+)/g, (whole, raw: string) => {
      let name = raw;
      let rest = '';
      if (!BUILTIN.has(name) && !own(name)) {
        const trimmed = name.replace(/[.+-]+$/, '');
        if (BUILTIN.has(trimmed) || own(trimmed)) { rest = name.slice(trimmed.length); name = trimmed; }
      }
      if (BUILTIN.has(name) || !own(name)) return whole;
      changed = true;
      return `(${macros[name]})${rest}`;
    });
    if (!changed) break;
  }
  return out;
}
