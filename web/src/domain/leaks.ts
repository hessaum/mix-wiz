// Leak report (SPEC §2.10.2): compares the user's trainer decisions with the solver at the same nodes and rows.
// For every stat, each eligible decision contributes an indicator (did the user take the stat's action?) and the solver's
// frequency of that action for the same row at the same node; the row reports both means, the sample size, the
// breakdowns of the drill-down (seat, opponent draw count, class / tier) and the costliest decisions.
// Decisions on class A / B (and C) nodes and unscored decisions that do not reflect a free choice are excluded (D10).
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2). Owner: WP6.
import type { Family, GameSlug, SolutionId } from '../contracts/ids.ts';
import type { Route, StudyQuery } from '../contracts/route.ts';
import type { DecisionRecord, Drill, HandRecord, LeakRow, Unscored } from '../contracts/practice.ts';
import { parseSolutionKey } from './games.ts';
import { classKind as classKindData } from './classes.ts';
import { isAggressiveToken, isDrawToken, splitStreets } from './lineFilter.ts';
import { afterDraws, dealtCards, lineActors, seatLabelOf } from './hhParse.ts';

export interface LeakOptions {
  mode: 'relative' | 'absolute';
  /** Rows (and breakdown cells) with fewer decisions are flagged low-sample (§2.10.2: 30). */
  minSample: number;
  /** Reference time for the generated drill (defaults to the newest hand), so the output is deterministic. */
  now?: number;
}

export type StatGroup = 'Preflop' | 'Draw' | 'Post-draw' | 'Hand';

export interface StatDef {
  id: string;
  scope: string;
  label: string;
  group: StatGroup;
  /** Short definition shown as the row tooltip and in the drill-down header. */
  help: string;
  /** The dimension of the inline heat strip: pre-draw classes or post-draw tiers. */
  rowDim: 'class' | 'tier' | null;
  /** Facing variants (sibling rows of the same stat). */
  facing?: string[];
}

/** Deviation within ±LEAK_TOL (absolute, 0..1) is "in line" (neither too high nor too low). */
export const LEAK_TOL = 0.02;
export const LOW_SAMPLE_N = 30;

export const FACING_LABEL: Record<string, string> = {
  'vs-open': 'vs open', 'vs-3bet': 'vs 3-bet', 'vs-iso': 'vs iso', 'vs-limp': 'vs limp', 'vs-bet': 'vs bet', 'vs-checkraise': 'vs check-raise',
};

/** Facing variants of the pre-draw re-raise / call / fold stats. */
const PRE_FACING = ['vs-open', 'vs-3bet', 'vs-iso'];

/** The stat catalogue in display order. */
export const STAT_DEFS: readonly StatDef[] = [
  { id: 'open', scope: 'all', label: 'Open %', group: 'Preflop', rowDim: 'class', help: 'First in: open-raise (any size, incl. all-in).' },
  { id: 'limp', scope: 'all', label: 'Limp %', group: 'Preflop', rowDim: 'class', help: 'First in: limp or complete (Triple Draw SB complete; multiway SB complete in solves that offer it; heads-up open-limp).' },
  { id: 'iso', scope: 'vs-limp', label: 'Iso % vs limp', group: 'Preflop', rowDim: 'class', help: 'Facing a limp (heads-up BB, or the multiway BB vs the SB complete): raise.' },
  { id: 'pre-reraise', scope: 'vs-open', label: '3-bet % vs open', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing one raise pre-draw (not after your own limp): re-raise.' },
  { id: 'pre-call', scope: 'vs-open', label: 'Call % vs open', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing one raise pre-draw (not after your own limp): call.' },
  { id: 'pre-fold', scope: 'vs-open', label: 'Fold % vs open', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing one raise pre-draw (not after your own limp): fold.' },
  { id: 'pre-reraise', scope: 'vs-3bet', label: '4-bet % vs 3-bet', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing a 3-bet: re-raise.' },
  { id: 'pre-call', scope: 'vs-3bet', label: 'Call % vs 3-bet', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing a 3-bet: call.' },
  { id: 'pre-fold', scope: 'vs-3bet', label: 'Fold % vs 3-bet', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'Facing a 3-bet: fold.' },
  { id: 'pre-reraise', scope: 'vs-iso', label: 'Limp-reraise % vs iso', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'You limped and face the iso raise: re-raise.' },
  { id: 'pre-call', scope: 'vs-iso', label: 'Call % vs iso', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'You limped and face the iso raise: call.' },
  { id: 'pre-fold', scope: 'vs-iso', label: 'Fold % vs iso', group: 'Preflop', rowDim: 'class', facing: PRE_FACING, help: 'You limped and face the iso raise: fold.' },
  { id: 'pat', scope: 'all', label: 'Pat % by class', group: 'Draw', rowDim: 'class', help: 'First draw: stand pat.' },
  { id: 'snow', scope: 'all', label: 'Snow %', group: 'Draw', rowDim: 'class', help: 'First draw with a drawing class: stand pat (made/draw games only).' },
  { id: 'break', scope: 'all', label: 'Break %', group: 'Draw', rowDim: 'class', help: 'First draw with a made class: draw at least one card (made/draw games only).' },
  { id: 'draw1', scope: 'all', label: 'Draw 1 % by class', group: 'Draw', rowDim: 'class', help: 'First draw: draw one card.' },
  { id: 'draw2', scope: 'all', label: 'Draw 2 % by class', group: 'Draw', rowDim: 'class', help: 'First draw: draw two cards.' },
  { id: 'draw3', scope: 'all', label: 'Draw 3 % by class', group: 'Draw', rowDim: 'class', help: 'First draw: draw three cards.' },
  { id: 'pat-late', scope: 'all', label: 'Pat % later draws', group: 'Draw', rowDim: 'tier', help: 'Second and third draws (Triple Draw): stand pat.' },
  { id: 'bet-after-pat', scope: 'all', label: 'Bet after pat %', group: 'Post-draw', rowDim: 'tier', help: 'After standing pat, not facing a bet: bet.' },
  { id: 'lead', scope: 'all', label: 'Post-draw lead %', group: 'Post-draw', rowDim: 'tier', help: 'First to act after a draw: bet.' },
  { id: 'fold-to-bet', scope: 'vs-bet', label: 'Fold to bet by tier', group: 'Post-draw', rowDim: 'tier', facing: ['vs-bet', 'vs-checkraise'], help: 'Facing a bet after the draw: fold.' },
  { id: 'fold-to-bet', scope: 'vs-checkraise', label: 'Fold to check-raise by tier', group: 'Post-draw', rowDim: 'tier', facing: ['vs-bet', 'vs-checkraise'], help: 'Facing a raise of your post-draw bet: fold.' },
  { id: 'call-down', scope: 'all', label: 'Call-down by tier', group: 'Post-draw', rowDim: 'tier', help: 'Facing a bet on the last betting round: call.' },
  { id: 'check-raise', scope: 'all', label: 'Check-raise %', group: 'Post-draw', rowDim: 'tier', help: 'Checked, then facing a bet on the same round: raise.' },
  { id: 'showdown', scope: 'all', label: 'Showdown reached %', group: 'Hand', rowDim: null, help: 'Hands that reached a post-draw decision and did not end with the opponent folding: reached showdown. Solver = the chance that the solver’s own strategy never folds along the same opponent line.' },
];

export function statKey(stat: string, scope: string): string { return `${stat}/${scope}`; }

export function statDef(stat: string, scope: string): StatDef | undefined {
  return STAT_DEFS.find((d) => d.id === stat && d.scope === scope);
}

export function statLabel(stat: string, scope: string): string {
  return statDef(stat, scope)?.label ?? stat;
}

/** Signed deviation of a row: absolute (user − solver, 0..1) or relative ((user − solver) / solver). */
export function leakDeviation(r: Pick<LeakRow, 'user' | 'solver'>, mode: 'relative' | 'absolute'): number {
  const d = r.user - r.solver;
  if (mode === 'absolute') return d;
  return d / Math.max(r.solver, 0.01);
}

/** 'high' (too high), 'low' (too low) or 'ok' by the absolute deviation and LEAK_TOL. */
export function leakDirection(r: Pick<LeakRow, 'user' | 'solver'>): 'high' | 'low' | 'ok' {
  const d = r.user - r.solver;
  if (d > LEAK_TOL) return 'high';
  if (d < -LEAK_TOL) return 'low';
  return 'ok';
}

// ───────────── class order and kinds (fallbacks while data modules load) ─────────────

const CLASS_ORDER: Partial<Record<GameSlug, readonly string[]>> = {
  deuce: ['pat7', 'pat8', 'pat9', 'pat10', 'draw1_7', 'draw1_8', 'draw1_9', 'draw1_10', 'draw2_strong', 'draw2_weak', 'draw3_plus'],
  a5: ['pat6', 'pat7', 'pat8', 'pat9', 'pat10', 'draw1_6', 'draw1_7', 'draw1_8', 'draw1_rough', 'draw2_strong', 'draw2_weak', 'draw3_plus'],
  high: ['quads_fh', 'pat_flush_straight', 'trips', 'two_pair', 'high_pair', 'low_pair', 'flush_draw', 'oesd', 'gutshot', 'two_broadway', 'trash'],
  badugi: ['pat_smooth', 'pat_rough', 'draw1_strong', 'draw1_weak', 'draw2_strong', 'draw2_weak', 'draw3'],
};

/** Sort key of a row key: the game's class order, else numeric for `pre<i>` / `m<i>`, else lexical. */
export function rowOrder(game: GameSlug, rowKey: string): number {
  const order = CLASS_ORDER[game];
  const i = order ? order.indexOf(rowKey) : -1;
  if (i >= 0) return i;
  const m = /^(?:pre|m)(\d+)$/.exec(rowKey);
  if (m) return 1000 + Number(m[1]);
  return 5000;
}

function localKind(game: GameSlug, slug: string): 'made' | 'draw' | 'trash' | null {
  if (game === 'deuce' || game === 'a5' || game === 'badugi') {
    if (slug.startsWith('pat')) return 'made';
    if (slug.startsWith('draw')) return 'draw';
    return null;
  }
  if (game === 'high') {
    if (['quads_fh', 'pat_flush_straight', 'trips', 'two_pair', 'high_pair', 'low_pair'].includes(slug)) return 'made';
    if (['flush_draw', 'oesd', 'gutshot'].includes(slug)) return 'draw';
    if (['two_broadway', 'trash'].includes(slug)) return 'trash';
  }
  return null;
}

function kindOf(game: GameSlug, slug: string): 'made' | 'draw' | 'trash' | null {
  if (/^m\d+$/.test(slug)) return null;
  try {
    return classKindData(game, slug);
  } catch {
    return localKind(game, slug);
  }
}

// ───────────── decision context ─────────────

const EXCLUDED_UNSCORED: ReadonlySet<Unscored> = new Set<Unscored>(['revealed', 'skipped', 'autopat', 'timeout', 'hinted', 'fallback', 'offpath']);

interface DCtx {
  hand: HandRecord; d: DecisionRecord; idx: number; sol: SolutionId; game: GameSlug; family: Family;
  /** Tokens of the decision's own street before it. */
  street: string[];
  /** Actors (seat) of `street`. */
  streetActors: number[];
  isDraw: boolean;
  drawRound: number;          // 1-based round of this draw decision (0 if not a draw)
  betRound: number;           // 0 = pre-draw, k = after draw k
  aggPre: number;             // aggressive tokens in the pre-draw street before this decision (folds/@ ignored)
  firstIn: boolean;
  facing: boolean;            // facing a bet / raise (no check option, a fold option)
  heroLimped: boolean;        // the hero limped (or completed: token `l`) earlier in the pre-draw street
  facingLimp: boolean;        // pre-draw, unraised, a limp before the decision, and the hero may check or raise
  heroPrevInStreet: string | null;
  lastHeroDraw: number | null;  // hero's draw count in the previous draw round (0 = pat)
  oppDraw: number | null;     // opponent's latest draw count before the decision
  lastBetRound: boolean;
}

const AGG_KEY = /^(open|iso|iso_big|3bet|3bet_small|4bet|4bet_small|5bet|raise|bet|allin|jam|cap)(:|$)/;
function isAggKey(k: string): boolean { return AGG_KEY.test(k); }

function freqWhere(d: DecisionRecord, pred: (k: string) => boolean): number {
  let s = 0;
  for (const o of d.options) if (pred(o.key)) s += o.freq;
  return Math.max(0, Math.min(1, s));
}

function hasOption(d: DecisionRecord, pred: (k: string) => boolean): boolean {
  return d.options.some((o) => pred(o.key));
}

function drawCountOfToken(t: string): number | null {
  if (t === 'p') return 0;
  const m = /^d([123])$/.exec(t);
  return m ? Number(m[1]) : null;
}

function maxBetRounds(family: Family): number { return family === 'td' ? 3 : 1; }

function buildCtx(hand: HandRecord, idx: number): DCtx | null {
  const d = hand.decisions[idx];
  const sol = parseSolutionKey(d.solKey) ?? hand.sol;
  const streets = splitStreets(d.tokens);
  const actorsAll = lineActors(sol, d.tokens);
  const isDraw = d.decisionType === 'draw';
  // The decision's own street: the last street when it is of the same kind (draw vs bet), else a new empty street.
  const last = streets[streets.length - 1];
  const sameStreet = last != null && isDrawToken(last[0]) === isDraw;
  const street = sameStreet ? last : [];
  const before = sameStreet ? streets.slice(0, -1) : streets;
  const startIdx = before.reduce((n, s) => n + s.length, 0);
  const streetActors = actorsAll.slice(startIdx);
  const drawRounds = before.filter((s) => isDrawToken(s[0])).length;
  const drawRound = isDraw ? drawRounds + 1 : 0;
  const betRound = isDraw ? 0 : drawRounds;
  const preTokens = betRound === 0 && !isDraw ? street : (streets[0] ?? []);
  const aggPre = preTokens.filter((t) => isAggressiveToken(t)).length;
  const firstIn = betRound === 0 && !isDraw && street.every((t) => t === 'f' || t.startsWith('@'));
  const facing = !isDraw && !hasOption(d, (k) => k === 'check') && hasOption(d, (k) => k === 'fold') && (betRound > 0 ? street.some(isAggressiveToken) : aggPre > 0);
  const preStreet = betRound === 0 && !isDraw;
  const heroLimped = preStreet && street.some((t, k) => t === 'l' && streetActors[k] === d.seat);
  const facingLimp = preStreet && aggPre === 0 && street.includes('l') && hasOption(d, (k) => k === 'check') && hasOption(d, isAggKey);
  let heroPrevInStreet: string | null = null;
  for (let k = street.length - 1; k >= 0; k--) if (streetActors[k] === d.seat) { heroPrevInStreet = street[k]; break; }
  // previous hero draw (most recent draw round before this decision)
  let lastHeroDraw: number | null = null;
  let oppDraw: number | null = null;
  for (let k = 0; k < d.tokens.length; k++) {
    const c = drawCountOfToken(d.tokens[k]);
    if (c == null) continue;
    if (actorsAll[k] === d.seat) lastHeroDraw = c; else oppDraw = c;
  }
  if (lastHeroDraw == null && !isDraw) {
    const dr = hand.draws.filter((x) => x.round <= betRound).sort((a, b) => a.round - b.round).pop();
    if (dr) lastHeroDraw = dr.discarded.length;
  }
  return {
    hand, d, idx, sol, game: sol.game, family: sol.family, street, streetActors, isDraw, drawRound, betRound, aggPre, firstIn, facing,
    heroLimped, facingLimp, heroPrevInStreet, lastHeroDraw, oppDraw, lastBetRound: !isDraw && betRound === maxBetRounds(sol.family) && betRound > 0,
  };
}

function eligible(d: DecisionRecord): boolean {
  if (d.offPath !== 'on') return false;
  if (d.unscored && EXCLUDED_UNSCORED.has(d.unscored)) return false;
  return d.options.length > 0;
}

interface Measure { user: number; solver: number }
type Rule = (c: DCtx) => Measure | null;

const chose = (c: DCtx, pred: (k: string) => boolean): Measure => ({ user: pred(c.d.chosen) ? 1 : 0, solver: freqWhere(c.d, pred) });
const isPat = (k: string) => k === 'pat' || k === 'd0';
const isDrawN = (n: number) => (k: string) => k === `d${n}`;
const isAnyDraw = (k: string) => /^d[123]$/.test(k);
const isCall = (k: string) => k === 'call' || k === 'complete';
const isFold = (k: string) => k === 'fold';
const preFacing = (c: DCtx): string | null => {
  if (c.isDraw || c.betRound !== 0 || !c.facing) return null;
  // the limper facing the iso raise is a limp pot, not "vs open" (its re-raise is the limp-reraise, not a 3-bet)
  if (c.aggPre === 1) return c.heroLimped ? 'vs-iso' : 'vs-open';
  if (c.aggPre === 2) return 'vs-3bet';
  return null;
};
const postFacing = (c: DCtx): string | null => {
  if (c.isDraw || c.betRound === 0 || !c.facing) return null;
  return c.heroPrevInStreet != null && /^[rb]/.test(c.heroPrevInStreet) ? 'vs-checkraise' : 'vs-bet';
};

const RULES: Record<string, Rule> = {
  'open/all': (c) => (c.firstIn && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'limp/all': (c) => {
    if (!c.firstIn) return null;
    if (hasOption(c.d, (k) => k === 'limp')) return chose(c, (k) => k === 'limp');
    if (c.family === 'td' && hasOption(c.d, isCall)) return chose(c, isCall);
    return null;
  },
  'pre-reraise/vs-open': (c) => (preFacing(c) === 'vs-open' && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'pre-call/vs-open': (c) => (preFacing(c) === 'vs-open' && hasOption(c.d, isCall) ? chose(c, isCall) : null),
  'pre-fold/vs-open': (c) => (preFacing(c) === 'vs-open' ? chose(c, isFold) : null),
  'pre-reraise/vs-3bet': (c) => (preFacing(c) === 'vs-3bet' && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'pre-call/vs-3bet': (c) => (preFacing(c) === 'vs-3bet' && hasOption(c.d, isCall) ? chose(c, isCall) : null),
  'pre-fold/vs-3bet': (c) => (preFacing(c) === 'vs-3bet' ? chose(c, isFold) : null),
  'pre-reraise/vs-iso': (c) => (preFacing(c) === 'vs-iso' && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'pre-call/vs-iso': (c) => (preFacing(c) === 'vs-iso' && hasOption(c.d, isCall) ? chose(c, isCall) : null),
  'pre-fold/vs-iso': (c) => (preFacing(c) === 'vs-iso' ? chose(c, isFold) : null),
  'iso/vs-limp': (c) => (c.facingLimp ? chose(c, isAggKey) : null),
  'pat/all': (c) => (c.isDraw && c.drawRound === 1 && hasOption(c.d, isPat) ? chose(c, isPat) : null),
  'snow/all': (c) => (c.isDraw && c.drawRound === 1 && kindOf(c.game, c.d.rowKey) === 'draw' && hasOption(c.d, isPat) ? chose(c, isPat) : null),
  'break/all': (c) => (c.isDraw && c.drawRound === 1 && kindOf(c.game, c.d.rowKey) === 'made' && hasOption(c.d, isAnyDraw) ? chose(c, isAnyDraw) : null),
  'draw1/all': (c) => (c.isDraw && c.drawRound === 1 && hasOption(c.d, isDrawN(1)) ? chose(c, isDrawN(1)) : null),
  'draw2/all': (c) => (c.isDraw && c.drawRound === 1 && hasOption(c.d, isDrawN(2)) ? chose(c, isDrawN(2)) : null),
  'draw3/all': (c) => (c.isDraw && c.drawRound === 1 && hasOption(c.d, isDrawN(3)) ? chose(c, isDrawN(3)) : null),
  'pat-late/all': (c) => (c.isDraw && c.drawRound >= 2 && hasOption(c.d, isPat) ? chose(c, isPat) : null),
  'bet-after-pat/all': (c) => (!c.isDraw && c.betRound > 0 && !c.facing && c.lastHeroDraw === 0 && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'lead/all': (c) => (!c.isDraw && c.betRound > 0 && !c.facing && c.street.length === 0 && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
  'fold-to-bet/vs-bet': (c) => (postFacing(c) === 'vs-bet' ? chose(c, isFold) : null),
  'fold-to-bet/vs-checkraise': (c) => (postFacing(c) === 'vs-checkraise' ? chose(c, isFold) : null),
  'call-down/all': (c) => (c.lastBetRound && c.facing && hasOption(c.d, isCall) ? chose(c, isCall) : null),
  'check-raise/all': (c) => (!c.isDraw && c.betRound > 0 && c.facing && c.heroPrevInStreet === 'x' && hasOption(c.d, isAggKey) ? chose(c, isAggKey) : null),
};

const DRAW_KEY = ['Pat', 'D1', 'D2', 'D3'];

interface Obs { c: DCtx; m: Measure }

/** Stat keys (`stat/scope`) a decision counts towards (used by the Hands filter `stat:`). */
export function decisionStats(hand: HandRecord, idx: number): string[] {
  const d = hand.decisions[idx];
  if (!d || !eligible(d)) return [];
  const c = buildCtx(hand, idx);
  if (!c) return [];
  return Object.entries(RULES).filter(([, r]) => r(c) != null).map(([k]) => k);
}

/** Whether a hand counts towards a stat key (`stat/scope`, or `stat` for every scope). */
export function handInStat(hand: HandRecord, key: string): boolean {
  const [stat, scope] = key.split('/');
  if (stat === 'showdown') return showdownObs(hand) != null;
  for (let i = 0; i < hand.decisions.length; i++) {
    for (const k of decisionStats(hand, i)) {
      const [s, sc] = k.split('/');
      if (s === stat && (scope == null || sc === scope)) return true;
    }
  }
  return false;
}

function showdownObs(hand: HandRecord): { m: Measure; idx: number } | null {
  const post: number[] = [];
  for (let i = 0; i < hand.decisions.length; i++) {
    const d = hand.decisions[i];
    if (d.decisionType === 'bet' && d.street !== 'pre') post.push(i);
  }
  if (post.length === 0) return null;
  if (post.some((i) => !eligible(hand.decisions[i]))) return null;
  const last = hand.decisions[hand.decisions.length - 1];
  if (hand.end.kind === 'fold' && last.chosen !== 'fold') return null; // the opponent folded
  if (hand.end.kind !== 'fold' && hand.end.kind !== 'showdown') return null;
  let p = 1;
  for (const i of post) {
    const d = hand.decisions[i];
    p *= 1 - freqWhere(d, isFold);
  }
  return { m: { user: hand.end.kind === 'showdown' ? 1 : 0, solver: p }, idx: post[post.length - 1] };
}

// ───────────── aggregation ─────────────

function mean(xs: number[]): number { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }

function breakdownOf(obs: Obs[], dim: 'seat' | 'oppDraw' | 'class', keyOf: (o: Obs) => string | null, order?: (k: string) => number): LeakRow['breakdown'] {
  const groups = new Map<string, Obs[]>();
  for (const o of obs) {
    const k = keyOf(o);
    if (k == null) continue;
    const g = groups.get(k) ?? [];
    g.push(o);
    groups.set(k, g);
  }
  const keys = [...groups.keys()];
  keys.sort((a, b) => (order ? order(a) - order(b) : 0) || a.localeCompare(b, 'en', { numeric: true }));
  return keys.map((k) => {
    const g = groups.get(k)!;
    return { dim, key: k, user: mean(g.map((o) => o.m.user)), solver: mean(g.map((o) => o.m.solver)), n: g.length };
  });
}

const SEAT_ORDER = ['UTG', 'UTG1', 'UTG2', 'HJ', 'CO', 'BTN', 'SB', 'LP', 'BB'];

function cardsAt(hand: HandRecord, c: DCtx): string | undefined {
  if (!hand.heroCards || hand.heroCards.length === 0) return undefined;
  const upTo = c.isDraw ? c.drawRound - 1 : c.betRound;
  return afterDraws(dealtCards(hand.heroCards, hand.draws), hand.draws, upTo).join('');
}

function studyRoute(obs: Obs[]): Route {
  // the most frequent node, pinned at the row whose user − solver gap is largest there
  const byNode = new Map<string, Obs[]>();
  for (const o of obs) {
    const k = `${o.c.d.solKey}|${o.c.d.tokens.join('-')}`;
    const g = byNode.get(k) ?? [];
    g.push(o);
    byNode.set(k, g);
  }
  let best: Obs[] = obs;
  let bestN = -1;
  for (const g of byNode.values()) if (g.length > bestN) { best = g; bestN = g.length; }
  const rows = new Map<string, Obs[]>();
  for (const o of best) { const g = rows.get(o.c.d.rowKey) ?? []; g.push(o); rows.set(o.c.d.rowKey, g); }
  let pin = best[0].c.d.rowKey;
  let gap = -1;
  for (const [k, g] of rows) {
    const v = Math.abs(mean(g.map((o) => o.m.user)) - mean(g.map((o) => o.m.solver)));
    if (v > gap) { gap = v; pin = k; }
  }
  const sol = best[0].c.sol;
  const q: StudyQuery = { line: [...best[0].c.d.tokens], tab: 'strategy', view: 's', mode: null, scale: null, pinnedRow: pin };
  return { area: 'study', sol, q };
}

function drillFor(def: StatDef, obs: Obs[], worst: Obs[], now: number): Drill {
  const first = (worst[0] ?? obs[0]).c;
  const sol = first.sol;
  const picks = [...worst, ...obs.filter((o) => !worst.includes(o))].slice(0, 40);
  const seen = new Set<string>();
  const spots: { solKey: string; tokens: string[]; rowKey?: string; hand?: string; seed?: number }[] = [];
  for (const o of picks) {
    const k = `${o.c.d.solKey}|${o.c.d.tokens.join('-')}|${o.c.d.rowKey}`;
    if (seen.has(k)) continue;
    seen.add(k);
    spots.push({ solKey: o.c.d.solKey, tokens: [...o.c.d.tokens], rowKey: o.c.d.rowKey, hand: cardsAt(o.c.hand, o.c), seed: o.c.hand.seed ?? undefined });
  }
  const seats = [...new Set(obs.map((o) => seatLabelOf(o.c.sol, o.c.d.seat)))];
  const draw = first.d.decisionType === 'draw';
  const scopeText = def.scope !== 'all' ? ` (${FACING_LABEL[def.scope] ?? def.scope})` : '';
  return {
    id: `leak-${def.id}-${def.scope}`, version: 1, name: `Leak drill · ${def.label}`,
    description: `Spots where your ${def.label}${scopeText} differs from the solver (from Review › Leaks).`,
    tags: ['leak', def.group.toLowerCase()], createdAt: now, updatedAt: now,
    sol: { family: sol.family, game: sol.game, fmt: sol.fmt, depths: [sol.depth], ...(sol.seats != null ? { seats: sol.seats } : {}), ...(sol.src ? { src: sol.src } : {}) },
    start: { kind: 'spots', spots },
    hero: { seats, alternate: seats.length > 1 },
    hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
    mode: { game: 'spot', difficulty: 'standard', drawInput: draw ? 'count' : 'cards', input: 'actions', rng: 'off', pauseAfter: 'each', learning: false, autoNext: 'off', timebank: 0, handsPerSession: Math.min(25, Math.max(10, spots.length)) },
    display: { hints: false, resultsImmediately: true, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false },
  };
}

/** Smallest EV loss listed among the costliest decisions (below it the UI prints "0.00 bb"). */
export const COSTLY_MIN_BB = 0.005;

export function costly(d: DecisionRecord): boolean {
  if (d.grade == null || d.grade === 'best') return false;
  if (d.basis === 'ev' && d.lossBb != null) return d.lossBb >= COSTLY_MIN_BB;
  return (d.score ?? 100) < 100;
}

function worstOf(obs: Obs[]): Obs[] {
  const ev = obs.filter((o) => o.c.d.basis === 'ev').length;
  const byEv = ev * 2 >= obs.length;
  const sorted = [...obs].sort((a, b) => byEv
    ? (b.c.d.lossBb ?? 0) - (a.c.d.lossBb ?? 0) || (a.c.d.score ?? 0) - (b.c.d.score ?? 0)
    : (a.c.d.score ?? 100) - (b.c.d.score ?? 100) || (b.c.d.freqDiff ?? 0) - (a.c.d.freqDiff ?? 0));
  // a costly decision is one that cost something: EV-graded ones lost at least 0.005 bb (the rounding of "0.00 bb"),
  // frequency-graded ones scored below Best; perfect answers and rounding noise are dropped
  return sorted.filter((o) => costly(o.c.d)).slice(0, 10);
}

/** `game:` / `family:` terms of "Show all n hands", so the Hands list counts what the row counted. */
function scopeFilter(obs: readonly Obs[]): string[] {
  const games = new Set(obs.map((o) => o.c.game));
  const fams = new Set(obs.map((o) => o.c.family));
  return [...(games.size === 1 ? [`game:${obs[0].c.game}`] : []), ...(fams.size === 1 ? [`family:${obs[0].c.family}`] : [])];
}

/** Leak report rows (§2.10.2), in catalogue order; rows without any eligible decision are omitted. */
export function computeLeaks(hands: readonly HandRecord[], opts: LeakOptions): LeakRow[] {
  const minSample = opts.minSample > 0 ? opts.minSample : LOW_SAMPLE_N;
  const now = opts.now ?? hands.reduce((m, h) => Math.max(m, h.at), 0);
  const obsBy = new Map<string, Obs[]>();
  for (const hand of hands) {
    for (let i = 0; i < hand.decisions.length; i++) {
      const d = hand.decisions[i];
      if (!eligible(d)) continue;
      const c = buildCtx(hand, i);
      if (!c) continue;
      for (const [key, rule] of Object.entries(RULES)) {
        const m = rule(c);
        if (!m) continue;
        const arr = obsBy.get(key) ?? [];
        arr.push({ c, m });
        obsBy.set(key, arr);
      }
    }
    const sd = showdownObs(hand);
    if (sd) {
      const c = buildCtx(hand, sd.idx);
      if (c) {
        const arr = obsBy.get('showdown/all') ?? [];
        arr.push({ c, m: sd.m });
        obsBy.set('showdown/all', arr);
      }
    }
  }
  const rows: LeakRow[] = [];
  for (const def of STAT_DEFS) {
    const obs = obsBy.get(statKey(def.id, def.scope));
    if (!obs || obs.length === 0) continue;
    const game = obs[0].c.game;
    const worst = worstOf(obs);
    const breakdown = [
      ...breakdownOf(obs, 'seat', (o) => seatLabelOf(o.c.sol, o.c.d.seat), (k) => SEAT_ORDER.indexOf(k)),
      ...breakdownOf(obs, 'oppDraw', (o) => (o.c.oppDraw == null ? null : DRAW_KEY[o.c.oppDraw])),
      ...breakdownOf(obs, 'class', (o) => o.c.d.rowKey, (k) => rowOrder(game, k)),
    ];
    const facing = def.facing?.filter((f) => (obsBy.get(statKey(def.id, f))?.length ?? 0) > 0);
    const n = obs.length;
    rows.push({
      stat: def.id, scope: def.scope,
      user: mean(obs.map((o) => o.m.user)), solver: mean(obs.map((o) => o.m.solver)),
      n, lowSample: n < minSample, study: studyRoute(obs), drill: drillFor(def, obs, worst, now),
      ...(facing && facing.length > 0 ? { facing } : {}),
      breakdown, worst: worst.map((o) => ({ handId: o.c.hand.id, decisionIdx: o.c.idx })),
      filter: [`stat:${def.id}${def.scope !== 'all' ? `/${def.scope}` : ''}`, ...scopeFilter(obs)].join(' '),
    });
  }
  return rows;
}
