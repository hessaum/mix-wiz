// Live label of a picked hand for the current game (SPEC §2.6: "7-5-4-3-2 · number one", "wheel (A-5)",
// "badugi 5-4-3-2 + 7-low"). Self-contained rules (no evaluator gate needed: it only names the hand, it never
// compares hands). Rules follow crates/deuce-eval: 2-7 (ace high, straights and flushes count), A-5 (ace low,
// straights and flushes ignored), high, badugi (ace low), Archie 66 (high needs a pair of sixes or better; low is a
// six-or-better A-5 low). Pure. Owner: WP1.
import type { GameSlug } from '@contracts';
import { cardParts } from '../PlayingCard/card.ts';

interface C { v: number; s: string }

const HI_CHAR: Record<number, string> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: 'T', 1: 'A' };
const ch = (v: number) => HI_CHAR[v] ?? String(v);
const PLURAL: Record<number, string> = { 6: '6s', 14: 'aces', 13: 'kings', 12: 'queens', 11: 'jacks', 10: 'tens', 1: 'aces' };
const plural = (v: number) => PLURAL[v] ?? `${v}s`;

function toCards(cards: readonly string[], aceLow: boolean): C[] | null {
  const out: C[] = [];
  for (const c of cards) {
    const p = cardParts(c);
    if (!p) return null;
    let v = '23456789TJQKA'.indexOf(p.rank) + 2;
    if (aceLow && v === 14) v = 1;
    out.push({ v, s: p.suit });
  }
  return out;
}

function groups(vals: number[]): { v: number; n: number }[] {
  const m = new Map<number, number>();
  for (const v of vals) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].map(([v, n]) => ({ v, n })).sort((a, b) => b.n - a.n || b.v - a.v);
}

const desc = (vals: number[]) => [...vals].sort((a, b) => b - a);
const isFlush = (cs: C[]) => cs.length === 5 && cs.every((c) => c.s === cs[0].s);

/** Straight with ace high only (2-7 rules), or also the wheel (high rules). Returns the top card or 0. */
function straightTop(vals: number[], wheel: boolean): number {
  const d = desc(vals);
  if (new Set(d).size !== 5) return 0;
  if (d[0] - d[4] === 4) return d[0];
  if (wheel && d.join() === '14,5,4,3,2') return 5;
  return 0;
}

/** Standard 5-card high hand name. */
export function describeHigh(cards: readonly string[]): string | null {
  const cs = toCards(cards, false);
  if (!cs || cs.length !== 5) return null;
  const vals = cs.map((c) => c.v);
  const g = groups(vals);
  const st = straightTop(vals, true);
  const fl = isFlush(cs);
  if (st && fl) return st === 14 ? 'royal flush' : `straight flush, ${ch(st)} high`;
  if (g[0].n === 4) return `four ${plural(g[0].v)}`;
  if (g[0].n === 3 && g[1].n === 2) return `full house, ${plural(g[0].v)} full of ${plural(g[1].v)}`;
  if (fl) return `flush, ${ch(desc(vals)[0])} high`;
  if (st) return `straight, ${ch(st)} high`;
  if (g[0].n === 3) return `three ${plural(g[0].v)}`;
  if (g[0].n === 2 && g[1].n === 2) return `two pair, ${plural(g[0].v)} and ${plural(g[1].v)}`;
  if (g[0].n === 2) return `pair of ${plural(g[0].v)}`;
  return `${ch(desc(vals)[0])} high`;
}

function pairName(g: { v: number; n: number }[]): string {
  if (g[0].n === 4) return `four ${plural(g[0].v)}`;
  if (g[0].n === 3 && g[1]?.n === 2) return 'full house';
  if (g[0].n === 3) return `three ${plural(g[0].v)}`;
  if (g[0].n === 2 && g[1]?.n === 2) return 'two pair';
  return `pair of ${plural(g[0].v)}`;
}

/** 2-7 low: the full name and the short form used inside split-game labels. */
function deuceLow(cards: readonly string[]): { full: string; short: string } | null {
  const cs = toCards(cards, false);
  if (!cs || cs.length !== 5) return null;
  const vals = cs.map((c) => c.v);
  const g = groups(vals);
  if (g[0].n > 1) { const p = pairName(g); return { full: `${p} (no 2-7 low)`, short: `no low (${p})` }; }
  if (straightTop(vals, false)) return { full: 'straight (counts against the low)', short: 'no low (straight)' };
  if (isFlush(cs)) return { full: 'flush (counts against the low)', short: 'no low (flush)' };
  const d = desc(vals);
  const seq = d.map(ch).join('-');
  const nick = seq === '7-5-4-3-2' ? 'number one' : seq === '7-6-4-3-2' ? 'number two' : `${ch(d[0])}-low`;
  return { full: `${seq} · ${nick}`, short: `${ch(d[0])}-low` };
}

/** A-5 low (ace low; straights and flushes ignored). */
function a5Low(cards: readonly string[]): { full: string; short: string; top: number } | null {
  const cs = toCards(cards, true);
  if (!cs || cs.length !== 5) return null;
  const vals = cs.map((c) => c.v);
  const g = groups(vals);
  if (g[0].n > 1) { const p = pairName(g); return { full: `${p} (no A-5 low)`, short: `no low (${p})`, top: 99 }; }
  const d = desc(vals);
  const seq = d.map(ch).join('-');
  if (seq === '5-4-3-2-A') return { full: 'wheel (A-5)', short: 'wheel', top: 5 };
  return { full: `${seq} · ${ch(d[0])}-low`, short: `${ch(d[0])}-low`, top: d[0] };
}

/** Best badugi (ace low): the largest set of distinct ranks and suits, lowest cards among equal sizes. */
export function bestBadugi(cards: readonly string[]): number[] {
  const cs = toCards(cards, true);
  if (!cs) return [];
  let best: number[] = [];
  const n = cs.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const pick: C[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) pick.push(cs[i]);
    if (pick.length > 4) continue;
    if (new Set(pick.map((c) => c.v)).size !== pick.length || new Set(pick.map((c) => c.s)).size !== pick.length) continue;
    const vals = desc(pick.map((c) => c.v));
    if (vals.length > best.length || (vals.length === best.length && lexLess(vals, best))) best = vals;
  }
  return best;
}

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

function badugiName(cards: readonly string[]): string {
  const b = bestBadugi(cards);
  const seq = b.map(ch).join('-');
  return b.length === 4 ? `badugi ${seq}` : `${b.length}-card ${seq}`;
}

/** The live label of a complete hand for the game, or null while the hand is incomplete or invalid. */
export function describeHand(game: GameSlug | undefined, cards: readonly string[]): string | null {
  const g = game ?? 'deuce';
  if (g === 'badugi') return cards.length === 4 && toCards(cards, true) ? badugiName(cards) : null;
  if (cards.length !== 5) return null;
  switch (g) {
    case 'deuce': return deuceLow(cards)?.full ?? null;
    case 'a5': return a5Low(cards)?.full ?? null;
    case 'high': return describeHigh(cards);
    case 'badeucy': { const lo = deuceLow(cards); return lo ? `${badugiName(cards)} + ${lo.short}` : null; }
    case 'badacey': { const lo = a5Low(cards); return lo ? `${badugiName(cards)} + ${lo.short}` : null; }
    case 'archie': {
      const hi = describeHigh(cards);
      const lo = a5Low(cards);
      if (!hi || !lo) return null;
      const highOk = archieHighQualifies(cards);
      const lowOk = lo.top <= 6;
      return `${hi}${highOk ? '' : ' (no high: needs 66+)'} · ${lowOk ? lo.short : 'no 6-low'}`;
    }
    default: return null;
  }
}

/** Archie 66 high qualifier: a pair of sixes or better (any two pair, trips, straight, … qualify). */
export function archieHighQualifies(cards: readonly string[]): boolean {
  const cs = toCards(cards, false);
  if (!cs || cs.length !== 5) return false;
  const vals = cs.map((c) => c.v);
  const g = groups(vals);
  if (straightTop(vals, true) || isFlush(cs)) return true;
  if (g[0].n >= 3) return true;
  if (g[0].n === 2 && g[1].n === 2) return true;
  return g[0].n === 2 && g[0].v >= 6;
}
