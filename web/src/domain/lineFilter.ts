// Review line filter (SPEC §2.10.1) and the line helpers shared by Review (hands table, leaks, paste parser).
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2). Owner: WP6.
//
// Grammar: tokens as in §1.3.2, separated by spaces or `-`; `|` separates streets; `*` alone in a token position
// matches any single token, and a street that is only `*` matches the whole street (any number of tokens, also none).
// A token may end in `*` as a prefix glob (`b*` any bet, `r*` any raise, `d*` any draw count ≥ 1).
// A filter with k streets constrains the first k streets of a hand; later streets are free.
// Sizes: an unsized filter token matches every size. A hand token is unsized (`r`) when its node had only one size; its
// implied size comes from the record (`handLineSizes`: the hero's "Open to 2.5", or the "Call 2.5" the hero faced next),
// and a sized filter token (`r2.5`) is compared with it. Only when no size can be implied does a sized filter token match
// an unsized hand token.
import type { DecisionRecord, Grade, HandRecord } from '../contracts/practice.ts';

export type TokenPattern =
  | { kind: 'any' }                                   // `*`
  | { kind: 'prefix'; prefix: string }                // `b*`, `r*`, `d*`, `@*`
  | { kind: 'exact'; token: string };                 // normalized token

export type StreetPattern = { kind: 'street-any' } | { kind: 'seq'; tokens: TokenPattern[] };

export interface LineFilter {
  source: string;
  /** Per street, the token texts of the pattern (kept for the stub signature; `['*']` for a whole-street wildcard). */
  alternatives: string[][];
  streets: StreetPattern[];
}

export interface LineFilterError { error: string; at: number }

const BARE = new Set(['f', 'x', 'c', 'l', 'a', 'p']);
const PREFIXES = new Set(['r', 'b', 'd', '@']);

/** Normalizes one written token (`R2.50` → `r2.5`, `@co` → `@CO`, `B` → `b`); null when it is not a line token. */
export function normalizeToken(tok: string): string | null {
  const t = tok.trim();
  if (!t) return null;
  if (t.startsWith('@')) {
    const pos = t.slice(1).toUpperCase();
    return /^[A-Z][A-Z0-9]*$/.test(pos) ? `@${pos}` : null;
  }
  const s = t.toLowerCase();
  if (BARE.has(s)) return s;
  let m = /^([rb])(\d+(?:\.\d+)?)?$/.exec(s);
  if (m) return m[2] != null ? `${m[1]}${trimNum(Number(m[2]))}` : m[1];
  m = /^d([123])$/.exec(s);
  if (m) return s;
  m = /^~(\d+)$/.exec(s);
  if (m) return s;
  return null;
}

function trimNum(x: number): string {
  return String(Math.round(x * 1000) / 1000);
}

/** Splits a hand's tokens into streets: maximal runs of draw tokens (`p`, `d1..d3`) alternate with betting runs. */
export function splitStreets(tokens: readonly string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let curDraw: boolean | null = null;
  for (const tok of tokens) {
    const draw = isDrawToken(tok);
    if (curDraw !== null && draw !== curDraw) { out.push(cur); cur = []; }
    cur.push(tok);
    curDraw = draw;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

export function isDrawToken(tok: string): boolean {
  return tok === 'p' || /^d[123]$/.test(tok);
}

export function isAggressiveToken(tok: string): boolean {
  return /^[rba]/.test(tok) && !tok.startsWith('@');
}

/** Parses the filter text. Errors carry the character offset of the offending token. */
export function parseLineFilter(text: string): LineFilter | LineFilterError {
  const source = text;
  const streets: StreetPattern[] = [];
  const alternatives: string[][] = [];
  if (!text.trim()) return { source, alternatives, streets };
  let offset = 0;
  const parts = text.split('|');
  for (let si = 0; si < parts.length; si++) {
    const part = parts[si];
    const toks: { text: string; at: number }[] = [];
    const re = /[^\s-]+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(part)) !== null) toks.push({ text: m[0], at: offset + m.index });
    if (toks.length === 0) {
      // An empty street between pipes is an error, except a trailing `|` (treated as nothing).
      if (si === parts.length - 1 && si > 0) break;
      return { error: si === 0 ? 'Empty first street: write tokens or `*` before `|`' : 'Empty street between `|`', at: offset };
    }
    if (toks.length === 1 && toks[0].text === '*') {
      streets.push({ kind: 'street-any' });
      alternatives.push(['*']);
    } else {
      const pats: TokenPattern[] = [];
      for (const t of toks) {
        const p = parseTokenPattern(t.text);
        if (p == null) return { error: `Unknown token "${t.text}": use f x c l r b a p d1–d3 @POS, * or a prefix glob like b*`, at: t.at };
        pats.push(p);
      }
      streets.push({ kind: 'seq', tokens: pats });
      alternatives.push(toks.map((t) => t.text));
    }
    offset += part.length + 1;
  }
  return { source, alternatives, streets };
}

export function isLineFilterError(x: LineFilter | LineFilterError): x is LineFilterError {
  return (x as LineFilterError).error !== undefined;
}

function parseTokenPattern(text: string): TokenPattern | null {
  if (text === '*') return { kind: 'any' };
  if (text.endsWith('*')) {
    const head = text.slice(0, -1);
    const pre = head.startsWith('@') ? '@' : head.toLowerCase();
    if (PREFIXES.has(pre)) return { kind: 'prefix', prefix: pre };
    return null;
  }
  const n = normalizeToken(text);
  return n == null ? null : { kind: 'exact', token: n };
}

/** True when a hand token satisfies one pattern token (size rules in the header; `implied` = the size of an unsized hand token). */
export function tokenMatches(p: TokenPattern, handTok: string, implied?: number | null): boolean {
  let h = normalizeToken(handTok) ?? handTok;
  if (implied != null && (h === 'r' || h === 'b')) h = `${h}${trimNum(implied)}`;
  switch (p.kind) {
    case 'any': return true;
    case 'prefix':
      if (p.prefix === 'd') return /^d[123]$/.test(h);
      return h.startsWith(p.prefix);
    case 'exact': return sameToken(p.token, h);
  }
}

/** Token equivalence with the size rules: unsized ↔ any size of the same kind, sized ↔ sized within 0.051. */
export function sameToken(a: string, b: string): boolean {
  if (a === b) return true;
  const ma = /^([rb])(\d+(?:\.\d+)?)?$/.exec(a);
  const mb = /^([rb])(\d+(?:\.\d+)?)?$/.exec(b);
  if (!ma || !mb || ma[1] !== mb[1]) return false;
  if (ma[2] == null || mb[2] == null) return true;
  return Math.abs(Number(ma[2]) - Number(mb[2])) < 0.051;
}

/** `sizes` (aligned with `tokens`, from `handLineSizes`) carries the implied size of unsized raise tokens. */
export function matchLineFilter(filter: LineFilter, tokens: readonly string[], sizes?: readonly (number | null)[]): boolean {
  if (filter.streets.length === 0) return true;
  const streets = splitStreets(tokens);
  let base = 0;
  for (let i = 0; i < filter.streets.length; i++) {
    const pat = filter.streets[i];
    const st = streets[i] ?? [];
    if (pat.kind !== 'street-any') {
      if (st.length !== pat.tokens.length) return false;
      for (let j = 0; j < st.length; j++) if (!tokenMatches(pat.tokens[j], st[j], sizes?.[base + j])) return false;
    }
    base += st.length;
  }
  return true;
}

// ───────────── hand lines (shared by the hands table, leaks and the paste parser) ─────────────

/** Line token of an action key (§1.3.2). `sized` writes the raise size (several raise sizes at the node, or multiway). */
export function keyToToken(key: string, opts: { sized?: boolean; fixedLimit?: boolean; sizeBb?: number } = {}): string {
  const k = key.toLowerCase();
  if (k === 'fold') return 'f';
  if (k === 'check') return 'x';
  if (k === 'call' || k === 'complete') return 'c';
  if (k === 'limp') return 'l';
  if (k === 'pat' || k === 'd0') return 'p';
  if (/^d[123]$/.test(k)) return k;
  if (k === 'allin' || k === 'jam' || k.startsWith('allin:') || k.startsWith('jam:')) return 'a';
  const [head, arg] = k.split(':');
  if (head === 'bet' || head === 'b') {
    if (opts.fixedLimit || arg == null) return 'b';
    return `b${trimNum(Number(arg))}`;
  }
  if (RAISE_HEAD.test(head)) {
    const n = arg != null ? Number(arg) : opts.sizeBb ?? NaN;
    if (opts.fixedLimit || !opts.sized || !Number.isFinite(n)) return 'r';
    return `r${trimNum(n)}`;
  }
  return k;
}

/** Raise action keys (HU `iso_big` / `3bet_small` / `4bet_small`: the second size at a node). */
const RAISE_HEAD = /^(raise|open|iso|iso_big|3bet|3bet_small|4bet|4bet_small|5bet|cap|r)$/;

/** "3-bet to 6.9" / "Raise to 3.5" / "Open to 2.75" → the "to" amount (keys without a size carry it only in the label). */
function sizeFromLabel(label: string | undefined): number | undefined {
  const m = label ? /\bto (\d+(?:\.\d+)?)/.exec(label) : null;
  return m ? Number(m[1]) : undefined;
}

/** Whether the token of this decision's chosen action carries its size (several raise sizes at the node, or multiway). */
function sizedAt(d: DecisionRecord): boolean {
  if (d.solKey.startsWith('mw:')) return true;
  const raises = d.options.filter((o) => RAISE_HEAD.test(o.key.split(':')[0]));
  return raises.length > 1;
}

/** Line token of the action a hero decision chose. */
export function decisionToken(d: DecisionRecord): string {
  return keyToToken(d.chosen, { sized: sizedAt(d), fixedLimit: d.solKey.startsWith('td:'), sizeBb: sizeFromLabel(d.options.find((o) => o.key === d.chosen)?.label) });
}

/**
 * Best reconstruction of a hand's full line: the last decision's line plus its chosen token, then the opponent's actions
 * that are implied by the record (a draw after the hero's draw, a fold that ended the hand, a call of the hero's last bet
 * at showdown). HandRecord stores no explicit full line, so actions after the hero's last decision are inferred.
 */
export function handLine(hand: HandRecord): string[] {
  const ds = hand.decisions;
  if (ds.length === 0) return [];
  const last = ds[ds.length - 1];
  const out = [...last.tokens, decisionToken(last)];
  const lastTok = out[out.length - 1];
  if (isDrawToken(lastTok)) {
    const prev = out[out.length - 2];
    const heroFirstInRound = prev == null || !isDrawToken(prev);
    if (heroFirstInRound && !last.solKey.startsWith('mw:')) {
      const round = splitStreets(out).filter((s) => isDrawToken(s[0])).length;
      const k = hand.villains[0]?.drawCounts?.[round - 1];
      if (k != null && k >= 0 && k <= 3) out.push(k === 0 ? 'p' : `d${k}`);
    }
  } else if (hand.end.kind === 'fold' && lastTok !== 'f') {
    out.push('f');
  } else if (hand.end.kind === 'showdown' && isAggressiveToken(lastTok)) {
    out.push('c');
  } else if (hand.end.kind === 'showdown' && lastTok === 'x' && !last.solKey.startsWith('mw:')) {
    // heads-up: the hero checked first on the street (the street starts with it) and the opponent checked behind
    const prev = out[out.length - 2];
    if (prev != null && isDrawToken(prev)) out.push('x');
  }
  return out;
}

/** "Open to 2.5" / "3-bet to 8.5" / "Raise to 3bb" → 2.5 / 8.5 / 3; "Call 2.5" → 2.5. */
function amountOf(label: string | undefined, re: RegExp): number | null {
  const m = label ? re.exec(label) : null;
  return m ? Number(m[1]) : null;
}
const TO_RE = /\bto\s+([\d.]+)/i;
const CALL_RE = /^call\s+([\d.]+)/i;

/**
 * Implied raise sizes (bb, "to") of the unsized `r` tokens of `line` (null elsewhere or when unknown): a hero raise
 * from the chosen option's label, an opponent raise from the "Call X" option of the hero decision that faced it next.
 */
export function handLineSizes(hand: HandRecord, line: readonly string[] = handLine(hand), index?: SizeIndex): (number | null)[] {
  const out: (number | null)[] = line.map(() => null);
  const byLen = new Map<number, DecisionRecord>();
  for (const d of hand.decisions) byLen.set(d.tokens.length, d);
  const solKey = hand.decisions[0]?.solKey;
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== 'r') continue;
    const own = byLen.get(i);
    if (own) out[i] = amountOf(own.options.find((o) => o.key === own.chosen)?.label, TO_RE);
    else {
      // the next hero decision, if no other raise came in between
      for (let k = i + 1; k <= line.length; k++) {
        const d = byLen.get(k);
        if (d) { out[i] = amountOf(d.options.find((o) => /^call/i.test(o.key))?.label, CALL_RE); break; }
        if (k < line.length && isAggressiveToken(line[k])) break;
      }
    }
    // the same node in another hand of this solution (one size per node, so one hand's label settles it for all)
    if (out[i] == null && index && solKey) out[i] = index.get(`${solKey}|${line.slice(0, i).join('-')}`) ?? null;
  }
  return out;
}

/** `solKey|prefix` → the size of the unsized `r` played at that node, learnt from every hand that recorded it. */
export type SizeIndex = Map<string, number>;

export function sizeIndex(hands: readonly HandRecord[]): SizeIndex {
  const idx: SizeIndex = new Map();
  for (const h of hands) {
    const solKey = h.decisions[0]?.solKey;
    if (!solKey) continue;
    const line = handLine(h);
    const sizes = handLineSizes(h, line);
    sizes.forEach((v, i) => { if (v != null) idx.set(`${solKey}|${line.slice(0, i).join('-')}`, v); });
  }
  return idx;
}

/** "r c | d2 p | x b75 f" (streets joined by `|`). */
export function formatLine(tokens: readonly string[]): string {
  return splitStreets(tokens).map((s) => s.join(' ')).join(' | ');
}

// ───────────── per-hand metrics (hands table, filters) ─────────────

/** Severity of a grade (higher is worse); Off-strategy is the frequency-graded worst tier, ranked with Miss. */
export const GRADE_SEVERITY: Record<Grade, number> = { best: 0, good: 1, slip: 2, miss: 3, off: 3, blunder: 4 };


export function worstGrade(h: HandRecord): Grade | null {
  let w: Grade | null = null;
  for (const d of h.decisions) if (d.grade && (w == null || GRADE_SEVERITY[d.grade] > GRADE_SEVERITY[w])) w = d.grade;
  return w;
}

/** Σ EV loss (bb) over the hand's EV-graded decisions; null when none is EV-graded. */
export function handLoss(h: HandRecord): number | null {
  let s = 0;
  let any = false;
  for (const d of h.decisions) if (d.grade && d.lossBb != null) { s += d.lossBb; any = true; }
  return any ? s : null;
}

/** Mean score over graded decisions. */
export function handScore(h: HandRecord): number | null {
  const xs = h.decisions.filter((d) => d.grade && d.score != null).map((d) => d.score as number);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** Mean frequency difference (f* − f) over graded decisions. */
export function handFreqDiff(h: HandRecord): number | null {
  const xs = h.decisions.filter((d) => d.grade && d.freqDiff != null).map((d) => d.freqDiff as number);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

export function gradedCount(h: HandRecord): number { return h.decisions.filter((d) => d.grade != null).length; }

