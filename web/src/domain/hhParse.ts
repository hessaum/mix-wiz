// Hand text: the Mix Wiz text format that "Copy as text" emits (formatHandText) and the Paste-hand parser
// (parseHandHistory) that reads it back (SPEC §2.10.3). Round trip: parse(format(h)) yields the same solution, seat, cards,
// line, draws and the recorded grades; re-analysis against the tree (routes/review/analyze.ts) reproduces the decisions.
// A site hand-history adapter ships only with real sample texts as fixtures (§0.4); none exist, so this module parses the
// Mix Wiz format only and reports any other text as unsupported (without naming a site).
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2). Owner: WP6.
import type { Family, GameSlug, SolutionId } from '../contracts/ids.ts';
import type { Street } from '../contracts/node.ts';
import type { DecisionRecord, Grade, HandRecord, Unscored } from '../contracts/practice.ts';
import { familySupports, FAMILY_SHORT, FMT_LABEL, gameLabel, GAMES, isGameSlug, parseSolutionKey, solutionKey } from './games.ts';
import { STREET_LABEL } from './units.ts';
import { decisionToken, handLine, isAggressiveToken, isDrawToken, normalizeToken, splitStreets } from './lineFilter.ts';

// ───────────── types ─────────────

export interface StepAnnotation { grade: Grade | null; score: number | null; lossBb: number | null; lossPct: number | null; freqDiff: number | null; unscored?: Unscored; gradedAs?: string; matchedSize?: string }

/** One action of the parsed line. */
export interface ParsedStep {
  /** Tokens of the line before this action. */
  prefix: string[];
  token: string;
  label: string;
  seatLabel: string;
  isHero: boolean;
  street: Street;
  /** 1-based source line. */
  lineNo: number;
  annotation?: StepAnnotation;
  /** Hero draw details (cards known). */
  discarded?: string[];
  drawn?: string[];
  kept?: string[];
  /** Hero's post-draw tier at this decision (`· tier m3`), written for class-level hands. */
  tier?: string;
}

export interface ParsedMeta { blinds?: string; ante?: string; stacks?: Record<string, number>; seatLabels: string[] }

export interface ParsedHandText {
  ok: boolean;
  status: 'analyzed' | 'partial' | 'unsupported';
  hand: Partial<HandRecord> | null;
  reason?: string;
  /** Full line tokens as written (sizes as the text states them). */
  line?: string[];
  steps?: ParsedStep[];
  meta?: ParsedMeta;
  /** 1-based first line of this hand inside the pasted text. */
  firstLine?: number;
  /** Non-fatal notes (e.g. the `Line:` row disagrees with the action rows). */
  warnings?: string[];
}

// ───────────── seats ─────────────

const MW_POSITIONS: Record<number, string[]> = {
  3: ['BTN', 'SB', 'BB'],
  4: ['CO', 'BTN', 'SB', 'BB'],
  5: ['HJ', 'CO', 'BTN', 'SB', 'BB'],
  6: ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  7: ['UTG1', 'UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  8: ['UTG', 'UTG1', 'UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
};

/** Seat labels of a solution: HU / RC `LP, BB`; TD `SB, BB`; multiway positions (§0.3). */
export function seatLabels(sol: Pick<SolutionId, 'family' | 'seats'>): string[] {
  if (sol.family === 'mw') return MW_POSITIONS[sol.seats ?? 6] ?? MW_POSITIONS[6];
  if (sol.family === 'td') return ['SB', 'BB'];
  return ['LP', 'BB'];
}

export function seatLabelOf(sol: Pick<SolutionId, 'family' | 'seats'>, seat: number): string {
  return seatLabels(sol)[seat] ?? `Seat ${seat + 1}`;
}

/**
 * Actor seat of every token of a line. Heads-up families: seat 0 opens the pre-draw street, seat 1 (BB, out of position)
 * opens every later street, and actors alternate inside a street. Multiway (preflop only): positions act in order; a raise
 * reopens the action for every other live seat; `@POS` stands for the folds before POS.
 */
export function lineActors(sol: Pick<SolutionId, 'family' | 'seats'>, tokens: readonly string[]): number[] {
  const out: number[] = [];
  if (sol.family !== 'mw') {
    let street = -1;
    let prevDraw: boolean | null = null;
    let next = 0;
    for (const tok of tokens) {
      const d = isDrawToken(tok);
      if (prevDraw === null || d !== prevDraw) { street++; next = street === 0 ? 0 : 1; }
      out.push(next);
      next = 1 - next;
      prevDraw = d;
    }
    return out;
  }
  const n = seatLabels(sol).length;
  const folded = new Set<number>();
  let queue: number[] = Array.from({ length: n }, (_, i) => i);
  const advance = () => { while (queue.length > 0 && folded.has(queue[0])) queue.shift(); };
  for (const tok of tokens) {
    advance();
    if (tok.startsWith('@')) {
      const pos = seatLabels(sol).indexOf(tok.slice(1));
      // folds until POS: they are not separate tokens; record the actor of the token as POS's predecessor fold run
      while (queue.length > 0 && queue[0] !== pos) { folded.add(queue[0]); queue.shift(); }
      out.push(-1);
      continue;
    }
    const actor = queue.shift() ?? -1;
    out.push(actor);
    if (tok === 'f') folded.add(actor);
    else if (isAggressiveToken(tok)) {
      const others: number[] = [];
      for (let k = 1; k < n; k++) { const s = (actor + k) % n; if (!folded.has(s)) others.push(s); }
      queue = others;
    }
  }
  return out;
}

// ───────────── labels ─────────────

const GRADE_LABEL: Record<Grade, string> = { best: 'Best', good: 'Good', slip: 'Slip', miss: 'Miss', blunder: 'Blunder', off: 'Off-strategy' };
const GRADE_GLYPH: Record<Grade, string> = { best: '◆', good: '✓', slip: '≈', miss: '✕', blunder: '⊘', off: '✕' };
const UNSCORED_LABEL: Record<Unscored, string> = {
  revealed: 'revealed', skipped: 'skipped', offpath: 'off-path', retried: 'retried', autopat: 'auto-pat', pruned: 'pruned', fallback: 'fallback', hinted: 'hinted', timeout: 'timeout',
};

/**
 * Human label of a line token, for opponent actions (hero actions use the option label). `first`: the token is the first
 * action of the hand — a Triple Draw SB `c` there is the complete (its limp), not a call.
 */
export function tokenLabel(tok: string, family: Family, first = false): string {
  if (tok === 'f') return 'Fold';
  if (tok === 'x') return 'Check';
  if (tok === 'c') return family === 'td' && first ? 'Complete' : 'Call';
  if (tok === 'l') return 'Limp';
  if (tok === 'a') return 'All-in';
  if (tok === 'p') return 'Pat';
  if (/^d[123]$/.test(tok)) return `Draw ${tok.slice(1)}`;
  if (tok.startsWith('@')) return `Folds to ${tok.slice(1)}`;
  let m = /^r(\d+(?:\.\d+)?)?$/.exec(tok);
  if (m) return m[1] != null ? `Raise to ${m[1]}` : 'Raise';
  m = /^b(\d+(?:\.\d+)?)?$/.exec(tok);
  if (m) return m[1] != null && family !== 'td' ? `Bet ${m[1]}% pot` : 'Bet';
  return tok;
}

/** Line token of a written action label; null when the label is not an action. */
export function labelToToken(label: string, family: Family): string | null {
  const s = label.trim().toLowerCase();
  if (!s) return null;
  if (/^folds? to [a-z0-9]+$/.test(s)) return `@${s.split(' ').pop()!.toUpperCase()}`;
  if (/^folds?\b/.test(s)) return 'f';
  if (/^checks?\b/.test(s)) return 'x';
  if (/^(calls?|completes?)\b/.test(s)) return 'c';
  if (/^limps?\b/.test(s)) return 'l';
  if (/^(all-in|all in|allin|jams?|shoves?)\b/.test(s)) return 'a';
  if (/^(pat|stands? pat|stand pat)\b/.test(s)) return 'p';
  let m = /^draws? ([0-3])\b/.exec(s);
  if (m) return m[1] === '0' ? 'p' : `d${m[1]}`;
  m = /^(open|opens|raise|raises|iso|isolate|3-bet|4-bet|5-bet|re-raise|cap|caps)(?:\s+to)?\s*(\d+(?:\.\d+)?)?/.exec(s);
  if (m) {
    if (family === 'td' || m[2] == null) return 'r';
    return `r${Number(m[2])}`;
  }
  if (/^bets?\b/.test(s)) {
    if (family === 'td') return 'b';
    const pct = /(\d+(?:\.\d+)?)%\s*pot/.exec(s);
    return pct ? `b${Number(pct[1])}` : 'b';
  }
  return null;
}

function signed(x: number, dp = 2): string {
  const v = Math.abs(x) < 0.5 * 10 ** -dp ? 0 : x;
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)}`;
}

function parseSigned(s: string): number {
  return Number(s.replace('−', '-').replace('+', ''));
}

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

function parseDate(s: string): number | null {
  const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
}

function solDescription(sol: SolutionId): string {
  const parts = [gameLabel(sol.game), sol.family === 'mw' ? `${sol.seats ?? 6}-max` : FAMILY_SHORT[sol.family], `${FMT_LABEL[sol.fmt]} ${sol.depth}bb`];
  if (sol.family === 'hu') parts.push(sol.src === 'pre' ? 'RangeFile' : 'Full tree');
  return parts.join(' · ');
}

function cardsText(cards: readonly string[]): string {
  return cards.join(' ');
}

function annotationText(d: DecisionRecord): string {
  const bits: string[] = [];
  if (d.grade == null) bits.push(`unscored: ${d.unscored ? UNSCORED_LABEL[d.unscored] : 'not graded'}`);
  else {
    bits.push(`${GRADE_GLYPH[d.grade]} ${GRADE_LABEL[d.grade]}`);
    if (d.score != null) bits.push(`score ${d.score > 0 ? '+' : d.score < 0 ? '−' : ''}${Number(Math.abs(d.score).toFixed(2))}`);
    if (d.lossBb != null) bits.push(`loss ${d.lossBb.toFixed(3)}bb${d.lossPct != null ? ` (${d.lossPct.toFixed(1)}% pot)` : ''}`);
    if (d.freqDiff != null) bits.push(`freq diff ${(d.freqDiff * 100).toFixed(1)}%`);
  }
  if (d.gradedAs && d.gradedAs !== optionLabel(d, d.chosen)) bits.push(`graded as ${d.gradedAs}`);
  if (d.matchedSize) bits.push(`matched size: ${d.matchedSize}`);
  return `[${bits.join(' · ')}]`;
}

function optionLabel(d: DecisionRecord, key: string): string {
  return d.options.find((o) => o.key === key)?.label ?? key;
}

// ───────────── writer ─────────────

/** "Copy as text" in the Mix Wiz format (round-trips through parseHandHistory). */
export function formatHandText(hand: HandRecord): string {
  const sol = hand.sol;
  const labels = seatLabels(sol);
  const heroLabel = labels[hand.heroSeat] ?? `Seat ${hand.heroSeat + 1}`;
  const out: string[] = [];
  out.push(`Mix Wiz hand ${hand.id} · ${fmtDate(hand.at)}`);
  out.push(`Solution: ${solutionKey(sol)} · ${solDescription(sol)}`);
  const src: string[] = [hand.source];
  if (hand.sessionId) src.push(`session ${hand.sessionId}`);
  src.push(`hand ${hand.idx}`);
  if (hand.seed != null) src.push(`seed ${hand.seed}`);
  out.push(`Source: ${src.join(' · ')}`);
  const ante = sol.fmt === 'mtt' ? 'ante 1.5 (BB, dead)' : 'no ante';
  out.push(`Blinds: ${sol.family === 'mw' || sol.family === 'td' ? 'SB 0.5 · BB 1' : 'LP 0.5 · BB 1'} · ${ante}`);
  out.push(`Stacks: ${labels.map((l) => `${l} ${sol.depth}`).join(' · ')}`);
  const heroCards = hand.heroCards && hand.heroCards.length > 0 ? cardsText(dealtCards(hand.heroCards, hand.draws)) : 'class-level';
  out.push(`Hero: ${heroLabel} · ${heroCards}${hand.heroClassStart ? ` · class ${hand.heroClassStart}` : ''}`);

  const line = handLine(hand);
  const actors = lineActors(sol, line);
  const heroAt = new Map<number, DecisionRecord>();
  for (const d of hand.decisions) heroAt.set(d.tokens.length, d);
  const streets = splitStreets(line);
  let j = 0;
  let drawRound = 0;
  let betRound = 0;
  for (let si = 0; si < streets.length; si++) {
    const st = streets[si];
    const isDraw = isDrawToken(st[0]);
    const street: Street = si === 0 ? 'pre' : isDraw ? (`draw${++drawRound}` as Street) : (`bet${++betRound}` as Street);
    out.push(`--- ${STREET_LABEL[sol.family][street] ?? street} ---`);
    for (const tok of st) {
      const d = heroAt.get(j);
      const actor = d ? hand.heroSeat : actors[j];
      const who = tok.startsWith('@') ? 'Table' : (labels[actor] ?? `Seat ${actor + 1}`);
      if (d) {
        let text = `${heroLabel} (hero): ${optionLabel(d, d.chosen)}`;
        if (isDraw) {
          const dr = hand.draws.find((x) => x.round === drawRound);
          if (dr && hand.heroCards) {
            if (dr.discarded.length === 0) text += ' · keeps all';
            else text += ` · discards ${cardsText(dr.discarded)} · draws ${cardsText(dr.drawn)}`;
          }
        }
        if (/^m\d+$/.test(d.rowKey)) text += ` · tier ${d.rowKey}`;
        out.push(`${text}  ${annotationText(d)}`);
      } else {
        out.push(`${who}: ${tokenLabel(tok, sol.family, j === 0)}`);
      }
      j++;
    }
  }
  out.push('--- Result ---');
  const net = hand.end.heroNetBb;
  out.push(`${hand.end.kind}${net != null ? ` · hero net ${signed(net)}bb` : ''}${hand.end.text ? ` · ${hand.end.text.replace(/\n/g, ' ')}` : ''}`);
  out.push(`Line: ${line.join('-')}`);
  return out.join('\n');
}

// ───────────── hero cards (HandRecord.heroCards is the final hand, as Practice records it) ─────────────

/** The hand after applying `draws` (rounds ≤ `upToRound`) to the dealt cards. */
export function afterDraws(dealt: readonly string[], draws: HandRecord['draws'], upToRound = Infinity): string[] {
  let cards = [...dealt];
  for (const d of [...draws].sort((a, b) => a.round - b.round)) {
    if (d.round > upToRound) break;
    cards = [...cards.filter((c) => !d.discarded.includes(c)), ...d.drawn];
  }
  return cards;
}

/** The dealt hand of a record: its final `heroCards` with the recorded draws undone (newest first). */
export function dealtCards(final: readonly string[], draws: HandRecord['draws']): string[] {
  let cards = [...final];
  for (const d of [...draws].sort((a, b) => b.round - a.round)) {
    if (!d.drawn.every((c) => cards.includes(c))) continue;
    cards = [...cards.filter((c) => !d.drawn.includes(c)), ...d.discarded];
  }
  return cards;
}

// ───────────── parser ─────────────

const HEADER_RE = /^\s*Mix ?Wiz hand\b/i; // also accepts the pre-rename 'MixWiz hand' header

/** Splits a paste into hand chunks: each `Mix Wiz hand` header starts one; other text separated by blank lines is its own chunk. */
function chunks(text: string): { lines: string[]; first: number }[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: { lines: string[]; first: number }[] = [];
  let cur: string[] = [];
  let first = 1;
  const flush = () => {
    while (cur.length > 0 && !cur[cur.length - 1].trim()) cur.pop();
    if (cur.some((l) => l.trim())) out.push({ lines: cur, first });
    cur = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const header = HEADER_RE.test(l);
    const blankBreak = !l.trim() && cur.length > 0 && !cur.some((x) => HEADER_RE.test(x));
    if (header || blankBreak) { flush(); first = i + 1; }
    if (!l.trim() && cur.length === 0) { first = i + 2; continue; }
    if (!blankBreak) cur.push(l);
  }
  flush();
  return out;
}

const GAME_BY_LABEL = new Map<string, GameSlug>(GAMES.map((g) => [g.label.toLowerCase(), g.slug]));

/** Parses a free-form solution description: "2-7 · HU · Cash 100bb · Full tree", "A-5 · 6-max · MTT 30bb", "Badugi · TD · Cash 100bb". */
function parseSolutionDescription(s: string): SolutionId | null {
  const parts = s.split(/[·,|]/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  let game: GameSlug | null = null;
  let family: Family | null = null;
  let fmt: 'cash' | 'mtt' | null = null;
  let depth: number | null = null;
  let seats: number | undefined;
  let src: 'pre' | 'full' | undefined;
  for (const p of parts) {
    const g = GAME_BY_LABEL.get(p) ?? (isGameSlug(p) ? p : null);
    if (g) { game = g; continue; }
    if (p === 'hu' || p === 'heads-up' || p === 'heads-up nl') { family = 'hu'; continue; }
    if (p === 'rc' || p === 'real-card hu') { family = 'rc'; continue; }
    if (p === 'td' || p === 'triple draw' || p === 'fixed limit') { family = 'td'; continue; }
    let m = /^(\d)-max$/.exec(p);
    if (m) { family = 'mw'; seats = Number(m[1]); continue; }
    m = /^(cash|mtt)\s+(\d+(?:\.\d+)?)\s*bb$/.exec(p);
    if (m) { fmt = m[1] as 'cash' | 'mtt'; depth = Number(m[2]); continue; }
    if (p === 'full tree' || p === 'full') { src = 'full'; continue; }
    if (p === 'rangefile' || p === 'pre') { src = 'pre'; continue; }
  }
  if (!game || !family || !fmt || depth == null) return null;
  const sol: SolutionId = { family, game, fmt, depth };
  if (family === 'mw') sol.seats = seats ?? 6;
  if (family === 'hu') sol.src = src ?? 'full';
  return sol;
}

function parseAnnotation(s: string): StepAnnotation | undefined {
  const m = /\[([^\]]*)\]\s*$/.exec(s);
  if (!m) return undefined;
  const parts = m[1].split('·').map((p) => p.trim());
  const a: StepAnnotation = { grade: null, score: null, lossBb: null, lossPct: null, freqDiff: null };
  for (const p of parts) {
    let mm = /^unscored:\s*(.+)$/i.exec(p);
    if (mm) {
      const u = (Object.entries(UNSCORED_LABEL) as [Unscored, string][]).find(([, l]) => l === mm![1].trim().toLowerCase());
      if (u) a.unscored = u[0];
      continue;
    }
    const g = (Object.entries(GRADE_LABEL) as [Grade, string][]).find(([, l]) => p.endsWith(l) && p.length <= l.length + 3);
    if (g) { a.grade = g[0]; continue; }
    mm = /^score ([+−-]?\d+(?:\.\d+)?)$/.exec(p);
    if (mm) { a.score = parseSigned(mm[1]); continue; }
    mm = /^loss ([\d.]+)bb(?: \(([\d.]+)% pot\))?$/.exec(p);
    if (mm) { a.lossBb = Number(mm[1]); a.lossPct = mm[2] != null ? Number(mm[2]) : null; continue; }
    mm = /^freq diff ([\d.]+)%$/.exec(p);
    if (mm) { a.freqDiff = Number(mm[1]) / 100; continue; }
    mm = /^graded as (.+)$/.exec(p);
    if (mm) { a.gradedAs = mm[1]; continue; }
    mm = /^matched size: (.+)$/.exec(p);
    if (mm) { a.matchedSize = mm[1]; continue; }
  }
  return a;
}

const CARD_RE = /^(10|[2-9TJQKA])([cdhs♣♦♥♠])$/i;
const SUIT_MAP: Record<string, string> = { '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

/** Parses "9s 7d 5c 4h 2c", "9s7d5c4h2c", "9♠ 7♦ …", "10s …"; null when invalid or duplicated. */
export function parseCardList(text: string): string[] | null {
  const s = text.trim();
  if (!s) return [];
  const raw = s.includes(' ') || s.includes(',') ? s.split(/[\s,]+/).filter(Boolean) : (s.match(/(10|[2-9TJQKA])[cdhs♣♦♥♠]/gi) ?? []);
  if (raw.join('').length !== s.replace(/[\s,]+/g, '').length) return null;
  const out: string[] = [];
  for (const r of raw) {
    const m = CARD_RE.exec(r);
    if (!m) return null;
    const rank = m[1] === '10' ? 'T' : m[1].toUpperCase();
    const suit = SUIT_MAP[m[2]] ?? m[2].toLowerCase();
    const c = `${rank}${suit}`;
    if (out.includes(c)) return null;
    out.push(c);
  }
  return out;
}

function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

function unsupported(reason: string, first: number, extra: Partial<ParsedHandText> = {}): ParsedHandText {
  return { ok: false, status: 'unsupported', hand: null, reason, firstLine: first, ...extra };
}

function parseOne(lines: string[], first: number): ParsedHandText {
  if (!HEADER_RE.test(lines[0] ?? '')) {
    return unsupported('Unrecognized hand format: only the Mix Wiz text format ("Copy as text" in the replayer) is supported', first);
  }
  const header = lines[0];
  const idMatch = /Mix ?Wiz hand\s+([A-Za-z0-9_.:-]+)/i.exec(header);
  const at = parseDate(header) ?? 0;
  let sol: SolutionId | null = null;
  let source: HandRecord['source'] = 'paste';
  let sessionId: string | null = null;
  let idx = 0;
  let seed: number | null = null;
  let heroLabel: string | null = null;
  let heroCards: string[] | null = null;
  let heroClass = '';
  const meta: ParsedMeta = { seatLabels: [] };
  const steps: ParsedStep[] = [];
  const line: string[] = [];
  let endKind: HandRecord['end']['kind'] = 'partial';
  let heroNet: number | null = null;
  let endText = '';
  let lineRow: string[] | null = null;
  let inResult = false;
  let street: Street = 'pre';
  let drawRound = 0;
  let betRound = 0;
  const warnings: string[] = [];
  const draws: HandRecord['draws'] = [];
  const villainDraws = new Map<string, number[]>();

  for (let i = 1; i < lines.length; i++) {
    const lineNo = first + i;
    const raw = lines[i];
    const l = raw.trim();
    if (!l) continue;
    const err = (msg: string) => unsupported(`Parse error at line ${lineNo}: ${msg}`, first);
    let m: RegExpExecArray | null;
    if ((m = /^Solution:\s*(.+)$/i.exec(l))) {
      const [keyPart, ...desc] = m[1].split('·');
      sol = parseSolutionKey(keyPart.trim()) ?? parseSolutionDescription(desc.join('·')) ?? parseSolutionDescription(m[1]);
      if (!sol) {
        const fam = /^(hu|mw|rc|td):([a-z0-9]+):/.exec(keyPart.trim());
        if (fam && isGameSlug(fam[2]) && !familySupports(fam[1] as Family, fam[2])) {
          return unsupported(`Unsupported: game not solved for this family (${gameLabel(fam[2])} has no ${FAMILY_SHORT[fam[1] as Family]} solution)`, first);
        }
        return err(`unknown solution "${m[1].trim()}"`);
      }
      meta.seatLabels = seatLabels(sol);
      continue;
    }
    if ((m = /^Game:\s*(.+)$/i.exec(l))) {
      if (!sol) {
        sol = parseSolutionDescription(m[1]);
        if (!sol) return err(`unknown game description "${m[1]}"`);
        meta.seatLabels = seatLabels(sol);
      }
      continue;
    }
    if ((m = /^Source:\s*(.+)$/i.exec(l))) {
      for (const p of m[1].split('·').map((x) => x.trim())) {
        if (p === 'practice' || p === 'manual' || p === 'paste') source = p;
        let mm = /^session\s+(\S+)$/.exec(p);
        if (mm) sessionId = mm[1];
        mm = /^hand\s+(\d+)$/.exec(p);
        if (mm) idx = Number(mm[1]);
        mm = /^seed\s+(\d+)$/.exec(p);
        if (mm) seed = Number(mm[1]);
      }
      continue;
    }
    if ((m = /^Blinds:\s*(.+)$/i.exec(l))) {
      const [b, ...rest] = m[1].split('·').map((x) => x.trim());
      meta.blinds = [b, rest.find((x) => /BB/.test(x) && !/ante/i.test(x))].filter(Boolean).join(' · ');
      meta.ante = rest.find((x) => /ante/i.test(x));
      continue;
    }
    if ((m = /^Stacks:\s*(.+)$/i.exec(l))) {
      meta.stacks = {};
      for (const p of m[1].split('·').map((x) => x.trim())) {
        const mm = /^([A-Z][A-Z0-9]*)\s+(\d+(?:\.\d+)?)/.exec(p);
        if (mm) meta.stacks[mm[1]] = Number(mm[2]);
      }
      continue;
    }
    if ((m = /^Hero:\s*(.+)$/i.exec(l))) {
      if (!sol) return err('the Solution line must come before the Hero line');
      const parts = m[1].split('·').map((x) => x.trim());
      heroLabel = parts[0].toUpperCase();
      if (!meta.seatLabels.includes(heroLabel)) return err(`unknown hero seat "${parts[0]}" (seats: ${meta.seatLabels.join(', ')})`);
      for (const p of parts.slice(1)) {
        const cm = /^class\s+(\S+)$/.exec(p);
        if (cm) { heroClass = cm[1]; continue; }
        if (p === 'class-level') { heroCards = null; continue; }
        const cards = parseCardList(p);
        if (cards == null) return err(`invalid cards "${p}"`);
        const need = sol.game === 'badugi' ? 4 : 5;
        if (cards.length !== need) return err(`hero needs ${need} cards, got ${cards.length}`);
        heroCards = cards;
      }
      continue;
    }
    if ((m = /^-{2,}\s*(.+?)\s*-{2,}$/.exec(l)) || (m = /^\*{2,}\s*(.+?)\s*\*{2,}$/.exec(l))) {
      const name = m[1].toLowerCase();
      inResult = name === 'result' || name === 'summary';
      continue;
    }
    if ((m = /^Line:\s*(.*)$/i.exec(l))) {
      lineRow = m[1].split(/[-\s]+/).filter(Boolean);
      continue;
    }
    if (inResult) {
      const parts = l.split('·').map((x) => x.trim());
      const k = parts[0].toLowerCase();
      if (['fold', 'showdown', 'leaf', 'pruned', 'offtree', 'skipped', 'partial'].includes(k)) endKind = k as HandRecord['end']['kind'];
      for (const p of parts.slice(1)) {
        const nm = /^hero net ([+−-]?[\d.]+)bb$/.exec(p);
        if (nm) heroNet = parseSigned(nm[1]);
        else endText = endText ? `${endText} · ${p}` : p;
      }
      continue;
    }
    // action row: "<SEAT>[ (hero)]: <label>[ · keeps …| · discards … · draws …][  [annotation]]"
    m = /^([A-Za-z][A-Za-z0-9]*)(\s*\(hero\))?\s*:\s*(.+)$/.exec(l);
    if (!m) return err(`unreadable row "${l.length > 48 ? `${l.slice(0, 48)}…` : l}"`);
    if (!sol) return err('the Solution line must come before the actions');
    const who = m[1].toUpperCase();
    const isHero = !!m[2];
    const body = m[3].replace(/\s*\[[^\]]*\]\s*$/, '');
    const [label, ...details] = body.split('·').map((x) => x.trim());
    if (who === 'TABLE') {
      const tok = labelToToken(label, sol.family);
      if (!tok || !tok.startsWith('@')) return err(`unknown table action "${label}"`);
      steps.push({ prefix: [...line], token: tok, label, seatLabel: 'Table', isHero: false, street, lineNo });
      line.push(tok);
      continue;
    }
    if (!meta.seatLabels.includes(who)) return err(`unknown seat "${m[1]}"`);
    const tok = labelToToken(label, sol.family);
    if (!tok) return err(`unknown action "${label}"`);
    // street bookkeeping from the token stream (the section headers are informative only)
    const prev = line[line.length - 1];
    const draw = isDrawToken(tok);
    if (line.length > 0 && isDrawToken(prev) !== draw) {
      street = draw ? (`draw${++drawRound}` as Street) : (`bet${++betRound}` as Street);
    } else if (line.length === 0) street = 'pre';
    if (draw && line.length === 0) return err('a draw cannot open the hand');
    const step: ParsedStep = { prefix: [...line], token: tok, label, seatLabel: who, isHero, street, lineNo };
    if (isHero) {
      if (heroLabel && who !== heroLabel) return err(`row marked (hero) for ${who}, but the hero is ${heroLabel}`);
      step.annotation = parseAnnotation(m[3]);
      for (const d of details) { const tm = /^tier\s+(m\d+)$/.exec(d); if (tm) step.tier = tm[1]; }
      if (draw) {
        for (const d of details) {
          let dm = /^discards\s+(.+)$/.exec(d);
          if (dm) { const c = parseCardList(dm[1]); if (c == null) return err(`invalid cards "${dm[1]}"`); step.discarded = c; continue; }
          dm = /^draws\s+(.+)$/.exec(d);
          if (dm) { const c = parseCardList(dm[1]); if (c == null) return err(`invalid cards "${dm[1]}"`); step.drawn = c; continue; }
          if (/^keeps all$/.test(d)) { step.discarded = []; step.drawn = []; continue; }
        }
        const n = tok === 'p' ? 0 : Number(tok.slice(1));
        if (step.discarded && step.discarded.length !== n) return err(`${label} needs ${n} discarded card${n === 1 ? '' : 's'}, got ${step.discarded.length}`);
        if (step.drawn && step.drawn.length !== (step.discarded?.length ?? n)) return err('drawn and discarded card counts differ');
        if (step.discarded) draws.push({ round: drawRound, discarded: step.discarded, drawn: step.drawn ?? [] });
      }
    } else if (draw) {
      const n = tok === 'p' ? 0 : Number(tok.slice(1));
      const arr = villainDraws.get(who) ?? [];
      arr[drawRound - 1] = n;
      villainDraws.set(who, arr);
    }
    steps.push(step);
    line.push(tok);
  }

  if (!sol) return unsupported(`Parse error at line ${first + 1}: missing "Solution:" line`, first);
  if (!familySupports(sol.family, sol.game)) {
    return unsupported(`Unsupported: game not solved for this family (${gameLabel(sol.game)} has no ${FAMILY_SHORT[sol.family]} solution)`, first, { line, steps, meta });
  }
  if (!heroLabel) return unsupported(`Parse error at line ${first + 1}: missing "Hero:" line`, first);
  const heroSeat = meta.seatLabels.indexOf(heroLabel);
  if (steps.length === 0) return unsupported(`Parse error at line ${first}: the hand has no actions`, first);
  if (!steps.some((s) => s.isHero)) return unsupported(`Parse error at line ${first}: no hero action (mark hero rows with "(hero)")`, first);
  if (sol.family === 'mw' && line.some((t) => isDrawToken(t))) {
    return unsupported('Unsupported: multiway post-draw not solved (multiway solutions stop at the draw)', first, { line, steps, meta });
  }
  if (lineRow) {
    const norm = (ts: string[]) => ts.map((t) => normalizeToken(t) ?? t);
    const a = norm(lineRow);
    const b = norm(line);
    if (a.length !== b.length || a.some((t, k) => !sameKind(t, b[k]))) warnings.push(`The "Line:" row (${lineRow.join('-')}) differs from the action rows; the action rows were used`);
  }
  // heads-up seat check: actors must alternate as the line implies
  if (sol.family !== 'mw') {
    const actors = lineActors(sol, line);
    for (let k = 0; k < steps.length; k++) {
      if (meta.seatLabels[actors[k]] !== steps[k].seatLabel) {
        return unsupported(`Parse error at line ${steps[k].lineNo}: ${steps[k].seatLabel} acts out of turn (expected ${meta.seatLabels[actors[k]]})`, first);
      }
    }
  }
  const villains: HandRecord['villains'] = [];
  meta.seatLabels.forEach((lab, s) => {
    if (s === heroSeat) return;
    const dc = villainDraws.get(lab);
    if (sol!.family === 'mw' && !steps.some((st) => st.seatLabel === lab)) return;
    villains.push({ seat: s, classLabel: '', drawCounts: dc ? Array.from(dc, (x) => x ?? 0) : [] });
  });
  const id = idMatch?.[1] ?? `paste_${hashText(lines.join('\n'))}`;
  const hand: Partial<HandRecord> = {
    id, source: source === 'practice' ? 'paste' : source, sessionId: source === 'practice' ? null : sessionId, idx, sol, seed, heroSeat, heroCards: heroCards ? afterDraws(heroCards, draws) : null,
    heroClassStart: heroClass, draws, villains, decisions: [],
    end: { kind: endKind, heroNetBb: heroNet, text: endText }, at, rawText: lines.join('\n'),
  };
  return { ok: true, status: 'analyzed', hand, line, steps, meta, firstLine: first, warnings: warnings.length ? warnings : undefined };
}

function sameKind(a: string, b: string): boolean {
  if (a === b) return true;
  const ka = a.replace(/[\d.]+$/, '');
  const kb = b.replace(/[\d.]+$/, '');
  return ka === kb && (ka === 'r' || ka === 'b');
}

/** Parses pasted hand text (one or many hands; Mix Wiz text format). */
export function parseHandHistory(text: string): ParsedHandText[] {
  return chunks(text).map((c) => parseOne(c.lines, c.first));
}

/** The hero's decision steps of a parsed hand, in order. */
export function heroSteps(p: ParsedHandText): ParsedStep[] {
  return (p.steps ?? []).filter((s) => s.isHero);
}

/** Tokens of the hero's decisions of a stored hand (for comparisons with a parsed hand). */
export function decisionTokens(hand: HandRecord): { prefix: string[]; token: string }[] {
  return hand.decisions.map((d) => ({ prefix: d.tokens, token: decisionToken(d) }));
}
