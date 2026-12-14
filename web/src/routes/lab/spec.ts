// Lab situation ⇄ URL params (SPEC §1.3.1 lab query, §2.8): player specs, policies, history, Require-that clauses,
// resolved policy text, the readable query text and the EquityRequest. Owner: WP8.
// Pure (relative imports, type-only contracts) so `node --test` runs it.
import type { GameSlug, SolutionKey } from '../../contracts/ids.ts';
import type { Clause, DrawPolicy, EquityRequest, PlayerSpec, Question } from '../../contracts/lab.ts';
import { gameLabel, isGameSlug, parseSolutionKey, solutionKeyArity, solutionTitle, isFamily } from '../../domain/games.ts';
import { handSize } from '../../domain/cards.ts';
import { expandUserMacros } from '../../domain/handDsl.ts';
import { validateEquityRequest } from '../../domain/equity.ts';

// ───────────── cards ─────────────
const RANKS = '23456789TJQKA';
const SUIT_MAP: Record<string, string> = { c: 'c', d: 'd', h: 'h', s: 's', '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

/** Parses "7s5d4c3h", "7♠ 5♦", "10s9d", "7s,5d" into canonical cards ("Ts"); null when anything is invalid. */
export function parseCardList(text: string): string[] | null {
  const s = text.replace(/[\s,]+/g, '');
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    let r: string;
    if (s.startsWith('10', i)) { r = 'T'; i += 2; } else { r = s[i].toUpperCase(); i++; }
    if (!RANKS.includes(r)) return null;
    const su = SUIT_MAP[s[i]?.toLowerCase() ?? ''] ?? SUIT_MAP[s[i] ?? ''];
    if (!su) return null;
    i++;
    out.push(r + su);
  }
  return out;
}
export const cardsText = (cards: readonly string[]): string => cards.join('');
export function duplicateCards(cards: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const c of cards) { if (seen.has(c)) dup.add(c); seen.add(c); }
  return [...dup];
}
export const rankValue = (c: string): number => RANKS.indexOf(c[0]) + 2;
const ACE_LOW_GAMES: readonly GameSlug[] = ['a5', 'badacey', 'archie', 'badugi'];
/** "7-5-4-3" in the game's reading order (lowball high→low with ace low where the ace plays low; High: high→low). */
export function rankString(game: GameSlug, cards: readonly string[]): string {
  const aceLow = ACE_LOW_GAMES.includes(game);
  const v = cards.map((c) => { const r = rankValue(c); return aceLow && r === 14 ? 1 : r; }).sort((a, b) => b - a);
  return v.map((r) => (r === 1 || r === 14 ? 'A' : r === 10 ? 'T' : RANKS[r - 2])).join('-');
}

// ───────────── types ─────────────
export type Method = 'auto' | 'exact' | 'mc';
export type Budget = 50000 | 200000 | 1000000;
export const BUDGETS: { value: Budget; token: string; label: string }[] = [
  { value: 50000, token: '50k', label: '50k' }, { value: 200000, token: '200k', label: '200k' }, { value: 1000000, token: '1m', label: '1M' },
];
export const QUESTIONS: { id: Question; label: string; needs?: 'p1hand' | 'draw' }[] = [
  { id: 'equity', label: 'Equity' },
  { id: 'tiers', label: 'Final-tier histogram' },
  { id: 'eqDist', label: 'Equity distribution' },
  { id: 'bestDiscard', label: 'Best discard (P1)', needs: 'p1hand' },
  { id: 'nextDraw', label: 'Next-draw map (P1)', needs: 'p1hand' },
  { id: 'classTable', label: 'Class table' },
  { id: 'howOften', label: 'How often…' },
  { id: 'research', label: 'Research' },
];
const QUESTION_IDS = new Set<string>(QUESTIONS.map((q) => q.id));
export const DEFAULT_QUESTIONS: Question[] = ['equity', 'tiers'];

export interface LabState {
  game: GameSlug;
  players: PlayerSpec[];
  dr: 0 | 1 | 2 | 3;
  dead: string[];
  questions: Question[];
  require: Clause[];
  howOften: Clause[];
  compare: DrawPolicy | null;
  seed: number;
  method: Method;
  budget: Budget;
  /** null = default (on when Exact is predicted). */
  auto: boolean | null;
}
export interface ParseIssue { key: string; message: string; at?: number }

export const MAX_PLAYERS = 6;
/** Games with three draws in the solved set (Triple Draw); others are single draw. */
export const TD_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'badugi'];
export const maxDraws = (g: GameSlug): 1 | 3 => (TD_GAMES.includes(g) ? 3 : 1);

// ───────────── policies ─────────────
export const HEURISTICS: { id: 'break9' | 'neverBreak8' | 'pat10'; label: string }[] = [
  { id: 'break9', label: 'Break 9-low or worse' },
  { id: 'neverBreak8', label: 'Never break 8s' },
  { id: 'pat10', label: 'Pat 10-low or better' },
];

/** Splits `<solutionKey>:<line>:<seat>` by family arity (hu / mw 5 fields, rc / td 4). */
export function parseNodeRef(s: string): { sol: SolutionKey; tokens: string[]; seat: number } | null {
  const parts = s.split(':');
  if (!isFamily(parts[0])) return null;
  const n = solutionKeyArity(parts[0]);
  if (parts.length !== n + 2) return null;
  const sol = parts.slice(0, n).join(':');
  if (!parseSolutionKey(sol)) return null;
  const line = parts[n];
  const seat = Number(parts[n + 1]);
  if (!Number.isInteger(seat) || seat < 0 || seat > 7) return null;
  return { sol, tokens: line ? line.split('-').filter(Boolean) : [], seat };
}
const nodeRefText = (r: { sol: SolutionKey; tokens: string[]; seat: number }): string => `${r.sol}:${r.tokens.join('-')}:${r.seat}`;

export function parsePolicy(s: string): DrawPolicy | null | 'invalid' {
  if (s === '' || s === 'nat') return s === 'nat' ? { kind: 'natural' } : null;
  if (s === 'pat') return { kind: 'pat' };
  if (s === 'max') return { kind: 'maxEquity' };
  const f = /^f([0-3])$/.exec(s);
  if (f) return { kind: 'fixed', k: Number(f[1]) as 0 | 1 | 2 | 3 };
  if (s.startsWith('k:')) {
    const keep = parseCardList(s.slice(2));
    return keep && keep.length <= 5 ? { kind: 'keep', keep } : 'invalid';
  }
  if (s.startsWith('s:')) {
    const r = parseNodeRef(s.slice(2));
    return r ? { kind: 'solver', ...r } : 'invalid';
  }
  if (s.startsWith('h:')) {
    const h = HEURISTICS.find((x) => x.id === s.slice(2));
    return h ? { kind: 'heuristic', id: h.id } : 'invalid';
  }
  return 'invalid';
}

export function formatPolicy(p: DrawPolicy): string {
  switch (p.kind) {
    case 'pat': return 'pat';
    case 'fixed': return `f${p.k}`;
    case 'keep': return `k:${cardsText(p.keep)}`;
    case 'solver': return `s:${nodeRefText(p)}`;
    case 'maxEquity': return 'max';
    case 'natural': return 'nat';
    case 'heuristic': return `h:${p.id}`;
  }
}

// ───────────── player specs ─────────────
export type PlayerParse = { ok: true; spec: PlayerSpec } | { ok: false; error: string; at: number };

/** `spec ["~" policy] [";hist=" k ("." k)*]` (§1.3.1). */
export function parsePlayer(text: string, game: GameSlug): PlayerParse {
  let body = text;
  let history: (0 | 1 | 2 | 3)[] | undefined;
  const hi = body.lastIndexOf(';hist=');
  if (hi >= 0) {
    const h = body.slice(hi + 6);
    if (!/^[0-3](\.[0-3])*$/.test(h)) return { ok: false, error: 'History is draw counts 0–3 joined by "." (e.g. hist=2.1)', at: hi };
    history = h.split('.').map(Number) as (0 | 1 | 2 | 3)[];
    body = body.slice(0, hi);
  }
  let policy: DrawPolicy | null = null;
  const ti = body.indexOf('~');
  if (ti >= 0) {
    const p = parsePolicy(body.slice(ti + 1));
    if (p === 'invalid') return { ok: false, error: `Unknown policy "${body.slice(ti + 1)}"`, at: ti + 1 };
    policy = p;
    body = body.slice(0, ti);
  }
  const base = { policy, ...(history ? { history } : {}) };
  const n = handSize(game);
  if (body.startsWith('h:')) {
    const raw = body.slice(2);
    const slash = raw.indexOf('/');
    if (slash >= 0) {
      const kept = parseCardList(raw.slice(0, slash));
      const disc = parseCardList(raw.slice(slash + 1));
      if (!kept || !disc) return { ok: false, error: 'Cards look like 7s5d4c3h/9s', at: 2 };
      const all = [...kept, ...disc];
      if (all.length !== n) return { ok: false, error: `Kept + discards must make ${n} cards`, at: 2 };
      if (duplicateCards(all).length) return { ok: false, error: `Duplicate card ${duplicateCards(all)[0]}`, at: 2 };
      return { ok: true, spec: { kind: 'hand', cards: all, discards: disc, ...base, policy: policy ?? { kind: 'keep', keep: kept } } };
    }
    const cards = parseCardList(raw);
    if (!cards) return { ok: false, error: 'Cards look like 7s5d4c3h2s', at: 2 };
    if (cards.length > n) return { ok: false, error: `A hand has ${n} cards`, at: 2 };
    if (duplicateCards(cards).length) return { ok: false, error: `Duplicate card ${duplicateCards(cards)[0]}`, at: 2 };
    return { ok: true, spec: { kind: 'hand', cards, ...base } };
  }
  if (body.startsWith('c:')) {
    const classes: { key: string; weight: number }[] = [];
    let at = 2;
    for (const part of body.slice(2) ? body.slice(2).split(',') : []) {
      const m = /^([A-Za-z0-9_]+)(?:@(\d*\.?\d+))?$/.exec(part);
      if (!m) return { ok: false, error: `Bad class "${part}" (write pat8 or draw1_7@0.5)`, at };
      const w = m[2] != null ? Number(m[2]) : 1;
      if (!(w > 0 && w <= 1)) return { ok: false, error: 'Weights must be in (0, 1]', at };
      classes.push({ key: m[1], weight: w });
      at += part.length + 1;
    }
    return { ok: true, spec: { kind: 'classes', classes, ...base } };
  }
  if (body.startsWith('r:')) return { ok: true, spec: { kind: 'range', text: body.slice(2), ...base } };
  if (body.startsWith('n:')) {
    const r = parseNodeRef(body.slice(2));
    if (!r) return { ok: false, error: 'Write n:<solution key>:<line>:<seat>, e.g. n:hu:deuce:cash:100:full:r-c:1', at: 2 };
    return { ok: true, spec: { kind: 'node', ...r, ...base } };
  }
  return { ok: false, error: 'A player starts with h: (hand), c: (classes), r: (range) or n: (from Study)', at: 0 };
}

export function formatPlayer(p: PlayerSpec): string {
  let s: string;
  let impliedKeep = false;
  switch (p.kind) {
    case 'hand': {
      if (p.discards) {
        const kept = p.cards.filter((c) => !p.discards?.includes(c));
        s = `h:${cardsText(kept)}/${cardsText(p.discards)}`;
        impliedKeep = p.policy?.kind === 'keep' && sameCards(p.policy.keep, kept);
      } else s = `h:${cardsText(p.cards)}`;
      break;
    }
    case 'classes': s = `c:${p.classes.map((c) => (c.weight === 1 ? c.key : `${c.key}@${Number(c.weight.toFixed(3))}`)).join(',')}`; break;
    case 'range': s = `r:${p.text}`; break;
    case 'node': s = `n:${nodeRefText(p)}`; break;
  }
  if (p.policy && !impliedKeep) s += `~${formatPolicy(p.policy)}`;
  if (p.history && p.history.length) s += `;hist=${p.history.join('.')}`;
  return s;
}
const sameCards = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((c) => b.includes(c));

// ───────────── clauses ─────────────
const RANK_ARG = (s: string): number | null => {
  const t = s.toUpperCase() === '10' ? 'T' : s.toUpperCase();
  const i = RANKS.indexOf(t);
  return t.length === 1 && i >= 0 ? i + 2 : null;
};
const rankArgText = (r: number): string => RANKS[r - 2] ?? String(r);

/** `pred(p,args)+pred(…)` with 1-based players in the URL and 0-based `Clause.p` (index into `players`). */
export function parseClauses(text: string): { ok: true; clauses: Clause[] } | { ok: false; error: string; at: number } {
  if (!text.trim()) return { ok: true, clauses: [] };
  const out: Clause[] = [];
  let at = 0;
  for (const part of text.split('+')) {
    const m = /^\s*(classAt|tierAfter|contains|drew)\(([^)]*)\)\s*$/.exec(part);
    if (!m) return { ok: false, error: `Bad clause "${part}" (classAt, tierAfter, contains, drew)`, at };
    const args = m[2].split(',').map((x) => x.trim());
    const p = Number(args[0]) - 1;
    if (!Number.isInteger(p) || p < 0 || p >= MAX_PLAYERS) return { ok: false, error: 'Clauses start with the player number 1–6', at };
    const bad = (msg: string) => ({ ok: false as const, error: msg, at });
    switch (m[1]) {
      case 'classAt': {
        if (args.length !== 2 || !args[1]) return bad('classAt(p, class|class…)');
        out.push({ p, pred: 'classAt', classes: args[1].split('|').filter(Boolean) });
        break;
      }
      case 'tierAfter': {
        const round = Number(args[1]);
        const t = /^m?(\d+)$/.exec(args[2] ?? '');
        if (args.length !== 3 || !Number.isInteger(round) || round < 1 || round > 3 || !t) return bad('tierAfter(p, round 1–3, m<k>)');
        out.push({ p, pred: 'tierAfter', round, tierAtMost: Number(t[1]) });
        break;
      }
      case 'contains': {
        const r = RANK_ARG(args[1] ?? '');
        if (args.length !== 2 || r == null) return bad('contains(p, rank)');
        out.push({ p, pred: 'contains', rank: r });
        break;
      }
      case 'drew': {
        const round = Number(args[1]);
        const k = Number(args[2]);
        if (args.length !== 3 || !Number.isInteger(round) || round < 1 || round > 3 || !(k >= 0 && k <= 3 && Number.isInteger(k))) return bad('drew(p, round 1–3, k 0–3)');
        out.push({ p, pred: 'drew', round, k: k as 0 | 1 | 2 | 3 });
        break;
      }
    }
    at += part.length + 1;
  }
  return { ok: true, clauses: out };
}

export function formatClause(c: Clause): string {
  const p = c.p + 1;
  switch (c.pred) {
    case 'classAt': return `classAt(${p},${c.classes.join('|')})`;
    case 'tierAfter': return `tierAfter(${p},${c.round},m${c.tierAtMost})`;
    case 'contains': return `contains(${p},${rankArgText(c.rank)})`;
    case 'drew': return `drew(${p},${c.round},${c.k})`;
  }
}
export const formatClauses = (cs: readonly Clause[]): string => cs.map(formatClause).join('+');

/** Human text of a clause ("P2 drew 2 at D1"). */
export function clauseText(c: Clause, labelOf?: (slug: string) => string, tierLabel?: (i: number) => string): string {
  const p = `P${c.p + 1}`;
  switch (c.pred) {
    case 'classAt': return `${p} class ∈ {${c.classes.map((x) => labelOf?.(x) ?? x).join(', ')}}`;
    case 'tierAfter': return `${p} after D${c.round} ≤ ${tierLabel?.(c.tierAtMost) ?? `m${c.tierAtMost}`}`;
    case 'contains': return `${p} holds a ${rankArgText(c.rank)}`;
    case 'drew': return `${p} drew ${c.k === 0 ? 'pat' : c.k} at D${c.round}`;
  }
}

// ───────────── state ⇄ params ─────────────
export function defaultLabState(game: GameSlug): LabState {
  return { game, players: [], dr: 1, dead: [], questions: [...DEFAULT_QUESTIONS], require: [], howOften: [], compare: null, seed: 1, method: 'auto', budget: 200000, auto: null };
}

export function parseLabParams(params: Readonly<Record<string, string>>, fallbackGame: GameSlug): { state: LabState; issues: ParseIssue[] } {
  const issues: ParseIssue[] = [];
  const game = isGameSlug(params.g) ? params.g : fallbackGame;
  if (params.g != null && !isGameSlug(params.g)) issues.push({ key: 'g', message: `Unknown game "${params.g}"` });
  const st = defaultLabState(game);
  for (let i = 1; i <= MAX_PLAYERS; i++) {
    const raw = params[`p${i}`];
    if (raw == null) continue;
    const r = parsePlayer(raw, game);
    if (r.ok) st.players.push(r.spec);
    else issues.push({ key: `p${i}`, message: `P${i}: ${r.error}`, at: r.at });
  }
  if (params.dr != null) {
    const d = Number(params.dr);
    if (Number.isInteger(d) && d >= 0 && d <= maxDraws(game)) st.dr = d as 0 | 1 | 2 | 3;
    else issues.push({ key: 'dr', message: `Draws remaining must be 0–${maxDraws(game)} in ${gameLabel(game)}` });
  }
  if (params.dead) {
    const d = parseCardList(params.dead);
    if (d) st.dead = d; else issues.push({ key: 'dead', message: 'Dead cards look like KdQs' });
  }
  if (params.q != null) {
    const qs = params.q.split(',').filter(Boolean);
    const ok = qs.filter((q) => QUESTION_IDS.has(q)) as Question[];
    if (ok.length !== qs.length) issues.push({ key: 'q', message: `Unknown question(s): ${qs.filter((q) => !QUESTION_IDS.has(q)).join(', ')}` });
    st.questions = ok.length ? ok : [...DEFAULT_QUESTIONS];
  }
  for (const [key, field] of [['req', 'require'], ['ho', 'howOften']] as const) {
    if (!params[key]) continue;
    const r = parseClauses(params[key]);
    if (r.ok) st[field] = r.clauses; else issues.push({ key, message: r.error, at: r.at });
  }
  if (params.cmp) {
    const p = parsePolicy(params.cmp);
    if (p && p !== 'invalid') st.compare = p; else issues.push({ key: 'cmp', message: `Unknown compare policy "${params.cmp}"` });
  }
  if (params.seed != null) {
    const s = Number(params.seed);
    if (Number.isInteger(s) && s >= 0 && s <= 0xffffffff) st.seed = s;
  }
  if (params.m === 'auto' || params.m === 'exact' || params.m === 'mc') st.method = params.m;
  const b = BUDGETS.find((x) => x.token === params.ns);
  if (b) st.budget = b.value;
  if (params.auto === '0' || params.auto === '1') st.auto = params.auto === '1';
  return { state: st, issues };
}

/** Canonical param order: g, p1…p6, dr, dead, q, req, ho, cmp, seed, m, ns, auto (defaults omitted except g). */
export function labParams(st: LabState): Record<string, string> {
  const out: Record<string, string> = { g: st.game };
  st.players.forEach((p, i) => { out[`p${i + 1}`] = formatPlayer(p); });
  out.dr = String(st.dr);
  if (st.dead.length) out.dead = cardsText(st.dead);
  if (!(st.questions.length === DEFAULT_QUESTIONS.length && st.questions.every((q, i) => q === DEFAULT_QUESTIONS[i]))) out.q = st.questions.join(',');
  if (st.require.length) out.req = formatClauses(st.require);
  if (st.howOften.length) out.ho = formatClauses(st.howOften);
  if (st.compare) out.cmp = formatPolicy(st.compare);
  out.seed = String(st.seed);
  if (st.method !== 'auto') out.m = st.method;
  if (st.budget !== 200000) out.ns = BUDGETS.find((b) => b.value === st.budget)?.token ?? '200k';
  if (st.auto != null) out.auto = st.auto ? '1' : '0';
  return out;
}

// ───────────── policy resolution and text ─────────────
const LOWBALL_NATURAL: readonly GameSlug[] = ['deuce', 'a5'];
/** Natural draw of a deuce / a5 class from its slug prefix (§2.8); null for other games. */
export function naturalDraw(game: GameSlug, slug: string): 0 | 1 | 2 | 3 | null {
  if (!LOWBALL_NATURAL.includes(game)) return null;
  if (slug.startsWith('pat')) return 0;
  if (slug.startsWith('draw1')) return 1;
  if (slug.startsWith('draw2')) return 2;
  if (slug.startsWith('draw3')) return 3;
  return null;
}

/** The policy a player actually plays (explicit, else the §2.8 default); null when no draws remain. */
export function effectivePolicy(st: Pick<LabState, 'players' | 'dr'>, i: number): DrawPolicy | null {
  const p = st.players[i];
  if (!p || st.dr === 0) return null;
  if (p.policy) return p.policy;
  if (p.kind === 'hand') {
    const exactCount = st.players.filter((x) => x.kind === 'hand').length;
    return exactCount === 1 ? { kind: 'maxEquity' } : { kind: 'pat' };
  }
  return { kind: 'natural' };
}

function classKeysOf(p: PlayerSpec): string[] | null {
  if (p.kind === 'classes') return p.classes.map((c) => c.key);
  if (p.kind === 'range') {
    const keys: string[] = [];
    // only a plain union of #class items (optionally weighted) is read here
    for (const part of p.text.split(',')) {
      const m = /^\s*#([A-Za-z0-9_]+)(@[\d.]+)?\s*$/.exec(part);
      if (!m) return null;
      keys.push(m[1]);
    }
    return keys;
  }
  return null;
}

const drawWord = (k: number): string => (k === 0 ? 'pat' : `D${k}`);

/** Short text of a policy as printed in the result header ("fixed D1", "pat", "keep 7-5-4-3", "natural (pat)"). */
export function policyText(game: GameSlug, p: PlayerSpec, policy: DrawPolicy | null): string {
  if (!policy) return 'no draw';
  switch (policy.kind) {
    case 'pat': return 'pat';
    case 'fixed': return policy.k === 0 ? 'pat' : `fixed D${policy.k}`;
    case 'keep': return policy.keep.length >= handSize(game) ? 'pat' : `keep ${rankString(game, policy.keep)}`;
    case 'maxEquity': return 'max equity';
    case 'heuristic': return `heuristic: ${HEURISTICS.find((h) => h.id === policy.id)?.label ?? policy.id}`;
    case 'solver': {
      const sol = parseSolutionKey(policy.sol);
      return `solver σ (${sol ? solutionTitle(sol) : policy.sol}${policy.tokens.length ? ` · ${policy.tokens.join('-')}` : ''})`;
    }
    case 'natural': {
      if (!LOWBALL_NATURAL.includes(game)) return 'natural (solver σ, borrowed)';
      const keys = classKeysOf(p);
      if (!keys) return 'natural (by class)';
      const ks = [...new Set(keys.map((k) => naturalDraw(game, k)).filter((x): x is 0 | 1 | 2 | 3 => x != null))].sort();
      return ks.length ? `natural (${ks.map(drawWord).join(' / ')})` : 'natural';
    }
  }
}

/** "P1 fixed D1 · P2 pat" (S14). */
export function policyHeader(st: Pick<LabState, 'game' | 'players' | 'dr'>): string {
  return st.players.map((p, i) => `P${i + 1} ${policyText(st.game, p, effectivePolicy(st, i))}`).join(' · ');
}

// ───────────── engine prediction and request ─────────────
const binom = (n: number, k: number): number => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return Math.round(r); };

/** Cards every player is known to hold (exact hands) plus dead cards. */
export function knownCards(st: Pick<LabState, 'players' | 'dead'>): string[] {
  return [...st.dead, ...st.players.flatMap((p) => (p.kind === 'hand' ? p.cards : []))];
}

/** Exact is predicted when every player is an exact hand with a deterministic policy, no history or clause rejects,
 *  and Π C(unseen, k_i) ≤ 2,000,000 (§2.8 Engine). */
export function predictExact(st: LabState): { exact: boolean; outcomes: number | null; reason: string } {
  if (st.players.length < 2) return { exact: false, outcomes: null, reason: 'needs two players' };
  if (st.require.length) return { exact: false, outcomes: null, reason: 'Require-that clauses reject trials' };
  if (st.players.some((p) => p.history && p.history.length)) return { exact: false, outcomes: null, reason: 'history rejects trials' };
  let unseen = 52 - knownCards(st).length;
  let outcomes = 1;
  for (let i = 0; i < st.players.length; i++) {
    const p = st.players[i];
    if (p.kind !== 'hand' || p.cards.length !== handSize(st.game)) return { exact: false, outcomes: null, reason: `P${i + 1} is not an exact hand` };
    const pol = effectivePolicy(st, i);
    let k = 0;
    if (pol) {
      if (pol.kind === 'pat') k = 0;
      else if (pol.kind === 'fixed') k = pol.k;
      else if (pol.kind === 'keep') k = handSize(st.game) - pol.keep.length;
      else return { exact: false, outcomes: null, reason: `P${i + 1} policy is not deterministic` };
    }
    for (let r = 0; r < st.dr; r++) { outcomes *= binom(unseen, k); unseen -= k; }
  }
  return outcomes <= 2_000_000 ? { exact: true, outcomes, reason: '' } : { exact: false, outcomes, reason: `${outcomes.toLocaleString('en-US')} outcomes (> 2,000,000)` };
}

export function autoRunOn(st: LabState): boolean { return st.auto ?? (st.method !== 'mc' && predictExact(st).exact); }

/** The engine request of a situation. `macros` (the Range library's `$name` definitions) are inlined into range text,
 *  because the engine only knows the built-in macros. */
export function buildRequest(st: LabState, macros?: Readonly<Record<string, string>>): EquityRequest {
  const players = st.players.map((p, i) => ({
    ...p, ...(p.kind === 'range' ? { text: expandUserMacros(p.text, macros) } : {}), policy: effectivePolicy(st, i),
  } as PlayerSpec));
  const discards = st.players.flatMap((p) => (p.kind === 'hand' && p.discards ? p.discards : []));
  const req: EquityRequest = {
    game: st.game, players, drawsRemaining: st.dr, dead: [...st.dead, ...discards.filter((d) => !st.dead.includes(d))],
    method: st.method, questions: st.questions, budget: st.budget,
  };
  if (st.require.length) req.require = st.require;
  if (st.howOften.length) req.howOften = { player: 0, clauses: st.howOften };
  if (st.compare) req.comparePolicy = { player: 0, policy: st.compare };
  return req;
}

// ───────────── readable query (Show query / Copy as text) ─────────────
function playerText(game: GameSlug, p: PlayerSpec, pol: DrawPolicy | null): string {
  let s: string;
  switch (p.kind) {
    case 'hand': {
      if (p.discards && p.discards.length) {
        const kept = p.cards.filter((c) => !p.discards?.includes(c));
        return `${cardsText(kept)} keep, discard ${p.discards.join(' ')}`;
      }
      s = cardsText(p.cards) || '(no cards)';
      break;
    }
    case 'classes': s = p.classes.map((c) => `#${c.key}${c.weight !== 1 ? `@${c.weight}` : ''}`).join(','); break;
    case 'range': s = p.text || '(empty range)'; break;
    case 'node': { const sol = parseSolutionKey(p.sol); s = `range at ${sol ? solutionTitle(sol) : p.sol} ${p.tokens.join('-') || 'root'} seat ${p.seat}`; break; }
  }
  return pol ? `${s} ${policyText(game, p, pol)}` : s;
}

/** "2-7 · 1 draw · P1 7s5d4c3h keep, discard 9s · P2 #pat8,#pat9 pat · dead Kd Qs" */
export function queryText(st: LabState): string {
  const parts = [gameLabel(st.game), st.dr === 0 ? 'no draws' : `${st.dr} draw${st.dr > 1 ? 's' : ''}`];
  st.players.forEach((p, i) => {
    let t = `P${i + 1} ${playerText(st.game, p, effectivePolicy(st, i))}`;
    if (p.history?.length) t += ` (history ${p.history.map((k, r) => `D${r + 1}:${drawWord(k)}`).join(' ')})`;
    parts.push(t);
  });
  if (st.dead.length) parts.push(`dead ${st.dead.join(' ')}`);
  if (st.require.length) parts.push(`require ${st.require.map((c) => clauseText(c)).join(' AND ')}`);
  return parts.join(' · ');
}

/** Validation for Run (§2.8 invalid state: Run disabled with a reason). */
export function runBlocker(st: LabState, rangeErrors: Record<number, string | undefined>, evalOk = true): string | null {
  if (st.players.length < 2) return 'Add at least two players';
  const n = handSize(st.game);
  for (let i = 0; i < st.players.length; i++) {
    const p = st.players[i];
    if (p.kind === 'hand' && p.cards.length !== n) return `P${i + 1}: pick ${n} cards`;
    if (p.kind === 'classes' && p.classes.length === 0) return `P${i + 1}: choose at least one class`;
    if (p.kind === 'range' && !p.text.trim()) return `P${i + 1}: type a range`;
    if (rangeErrors[i]) return `P${i + 1}: ${rangeErrors[i]}`;
  }
  const known = knownCards(st);
  const dup = duplicateCards(known);
  if (dup.length) return `${dup.join(', ')} used twice`;
  for (const c of st.require) if (c.p >= st.players.length) return `Clause refers to P${c.p + 1}, who is not in the situation`;
  if (st.game === 'badugi' && !evalOk) return 'Badugi (4-card) equity is unsupported until its evaluator vectors pass';
  return null;
}

/**
 * Run blocker plus the engine's own pre-run check (`validateEquityRequest`, WP9 R11) on the request the situation
 * builds, so an input the worker would reject ("Invalid input: …") disables Run with the same reason instead.
 */
export function labBlocker(st: LabState, rangeErrors: Record<number, string | undefined>, evalOk = true, macros?: Readonly<Record<string, string>>): string | null {
  return runBlocker(st, rangeErrors, evalOk) ?? validateEquityRequest(buildRequest(st, macros), macros);
}

/** Worker errors that are input errors: retrying the same request cannot help. */
export const isInputError = (msg: string): boolean => msg.startsWith('Invalid input:');

/**
 * The keep the engine resolved for an exact hand's fixed-k or max-equity policy, from its policy text
 * ("P1 fixed D1 (keep 9-5-4-3)" → "keep 9-5-4-3", "P1 max equity (pat)" → "pat"); null for any other policy.
 */
export function engineResolvedKeep(p: PlayerSpec | undefined, policy: DrawPolicy | null, engineText: string | undefined): string | null {
  if (p?.kind !== 'hand' || (policy?.kind !== 'fixed' && policy?.kind !== 'maxEquity') || !engineText) return null;
  return /\((keep [^()]+|pat)\)\s*$/.exec(engineText)?.[1] ?? null;
}
