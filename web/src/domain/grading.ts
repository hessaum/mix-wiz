// Grading engine (SPEC §2.9.5, §2.9.7, §3.1.5). Owner: WP5. WP7 renders `#/library/grading` ("How grading works")
// from the exported constants; every number is the §2.9.5 / §2.9.6 value (change only through a change request).
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2).
import type { DecisionRecord, Drill, Grade, SessionRecord, Unscored } from '../contracts/practice.ts';
import type { SolutionKey } from '../contracts/ids.ts';

/**
 * One decision to grade. `mix` is the solver strategy of the hero's row over the node's actions (display order),
 * `ev` the row's per-action EVs (bb; null / NaN where unknown), `chosen` the index of the concrete action graded.
 * `target` is the RNG bucket (RNG on; §2.9.6): when given, Best means `chosen === target`. `dist` is the hero's
 * frequency input (frequency-input mode only, same length as `mix`).
 */
export interface GradeInput { basis: 'ev' | 'freq' | 'freqInput'; mix: number[]; ev: (number | null)[] | null; chosen: number; potBb: number | null; dist?: number[]; target?: number | null }
export interface GradeOutput { grade: Grade; score: number; lossBb: number | null; lossPct: number | null; freqDiff: number | null }

// ───────────── thresholds (§2.9.5) ─────────────
/** Best (RNG off): f ≥ f* − BEST_TOL. */
export const BEST_TOL = 0.005;
/** Good: f ≥ GOOD_MIN_F (and not Best). */
export const GOOD_MIN_F = 0.035;
/** Slip: SLIP_MIN_F ≤ f < GOOD_MIN_F (EV-graded: also L < S). Below SLIP_MIN_F the action is "never played". */
export const SLIP_MIN_F = 0.001;
/** Mistake size S = max(S_POT_FRAC · P, S_MIN_BB), P = pot before the action in bb. */
export const S_POT_FRAC = 0.02;
export const S_MIN_BB = 0.05;
/** Score range of one decision and of a session (mean over graded decisions). */
export const SCORE_MIN = -100;
export const SCORE_MAX = 100;
/** "≈ Close" decision (§2.9.4): top two in-support EVs differ by less than INDIFF_BB (EV families) … */
export const INDIFF_BB = 0.05;
/** … or the top two frequencies differ by less than CLOSE_FREQ (frequency families). */
export const CLOSE_FREQ = 0.1;
/** Mistakes deck cap (§2.9.1): oldest spots are dropped beyond it. */
export const MISTAKES_DECK_CAP = 500;

/** S = max(0.02 · P, 0.05 bb) (§2.9.5). */
export function mistakeSize(potBb: number): number {
  return Math.max(S_POT_FRAC * potBb, S_MIN_BB);
}

// ───────────── tier table (§2.9.5) ─────────────
export interface GradeTierRule {
  grade: Grade;
  label: string;
  glyph: string;
  /** Condition for EV-graded decisions (null: the tier does not exist for EV grading). */
  ev: string | null;
  /** Condition for frequency-graded decisions (null: the tier does not exist for frequency grading). */
  freq: string | null;
}

/** Tier table in order best → worst. f = solver frequency of the chosen action, f* = max frequency, L = EV loss, S = mistake size. */
export const GRADE_TIERS: readonly GradeTierRule[] = [
  { grade: 'best', label: 'Best', glyph: '◆', ev: 'RNG off: f ≥ f* − 0.005; RNG on: chosen action = target bucket', freq: 'same as EV-graded' },
  { grade: 'good', label: 'Good', glyph: '✓', ev: 'f ≥ 0.035 and not Best', freq: 'same as EV-graded' },
  { grade: 'slip', label: 'Slip', glyph: '≈', ev: '0.001 ≤ f < 0.035 and L < S', freq: '0.001 ≤ f < 0.035' },
  { grade: 'miss', label: 'Miss', glyph: '✕', ev: '(f < 0.001 and L < S) or (0.001 ≤ f < 0.035 and L ≥ S)', freq: null },
  { grade: 'blunder', label: 'Blunder', glyph: '⊘', ev: 'f < 0.001 and L ≥ S', freq: null },
  { grade: 'off', label: 'Off-strategy', glyph: '✕ (outlined)', ev: null, freq: 'f < 0.001 (frequency-graded worst tier; no Blunder without EV)' },
];

/** Definitions used by the tier table and the score formulas. */
export const GRADING_TERMS: readonly { term: string; meaning: string }[] = [
  { term: 'f', meaning: 'solver frequency of the chosen action for the hero’s row' },
  { term: 'f*', meaning: 'maximum frequency over the actions of the row' },
  { term: 'P', meaning: 'pot before the action (bb)' },
  { term: 'L', meaning: 'max over actions of EV[row][a] − EV[row][chosen] (bb, ≥ 0)' },
  { term: 'S', meaning: 'max(0.02 · P, 0.05 bb)' },
  { term: 't', meaning: 'target: RNG off → highest-frequency action (ties go to display order); RNG on → the roll bucket' },
];

// ───────────── score (§2.9.5) ─────────────
export const SCORE_RULES: readonly { grade: Grade; formula: string }[] = [
  { grade: 'best', formula: '+100' },
  { grade: 'good', formula: 'round(100 · f / f*)' },
  { grade: 'slip', formula: '0' },
  { grade: 'miss', formula: '−min(100, 25 + 10 · 100L/P)' },
  { grade: 'blunder', formula: '−min(100, 50 + 10 · 100L/P)' },
  { grade: 'off', formula: '−50' },
];
export const SESSION_SCORE_RULE = 'Session score = mean over graded decisions. EV and frequency metrics are reported in separate columns and never averaged together.';

// ───────────── frequency-input mode (§2.9.5) ─────────────
/** TVD = ½ Σ_a |u_a − σ_a|; score = round(100 · (1 − 2·TVD)) clamped to [−100, 100]; freqDiff = TVD. */
export const FREQ_INPUT_SCORE = 'round(100 · (1 − 2 · TVD)), clamped to [−100, 100]';
export const FREQ_INPUT_TVD = 'TVD = ½ Σ_a |u_a − σ_a|';
/** Tier by TVD, first band whose `below` exceeds the TVD wins; at or above the last band the worst tier applies. */
export const FREQ_INPUT_BANDS: readonly { grade: Grade; below: number }[] = [
  { grade: 'best', below: 0.05 },
  { grade: 'good', below: 0.15 },
  { grade: 'slip', below: 0.3 },
  { grade: 'miss', below: 0.5 },
];
export const FREQ_INPUT_WORST =
  'TVD ≥ 0.50: Blunder (EV families, and only when Σ u_a · L_a ≥ S) or Off-strategy (frequency families).';

// ───────────── accuracy metrics (§2.9.5, §2.9.7) ─────────────
export interface AccuracyMetric {
  id: 'freqDiff' | 'avgFreqDiff' | 'evLossPer100' | 'evLossPctPot' | 'avgLossPerMistake' | 'mistakesPer100';
  label: string;
  formula: string;
  /** Which decisions count. */
  scope: 'all-graded' | 'ev-graded';
}
export const ACCURACY_METRICS: readonly AccuracyMetric[] = [
  { id: 'freqDiff', label: 'Frequency difference', formula: 'f* − f (0..1) per decision; in frequency-input mode, TVD', scope: 'all-graded' },
  { id: 'avgFreqDiff', label: 'Avg freq diff', formula: 'mean freqDiff over graded decisions', scope: 'all-graded' },
  { id: 'evLossPer100', label: 'EV loss bb/100 decisions', formula: '100 · Σ lossBb / EV-graded decisions', scope: 'ev-graded' },
  { id: 'evLossPctPot', label: 'EV loss % pot', formula: 'mean lossPct over EV-graded decisions', scope: 'ev-graded' },
  { id: 'avgLossPerMistake', label: 'Avg EV loss per mistake', formula: 'Σ lossBb over Miss + Blunder / their count', scope: 'ev-graded' },
  { id: 'mistakesPer100', label: 'Mistakes per 100 decisions', formula: '100 · (Slip + Miss + Blunder + Off-strategy) / graded decisions', scope: 'all-graded' },
];
export const METRIC_NOTES: readonly string[] = [
  'Draw decisions and bet decisions are reported separately for every metric.',
  'Triple Draw sessions label EV in small bets when the unit preference is SB (1 SB = 1 bb in this abstraction; values are unchanged).',
];

// ───────────── RNG ordering (§2.9.6) ─────────────
/** Actions are ordered most aggressive → most passive, and the cumulative σ is laid over the roll range [1, 100]. */
export const RNG_ROLL_MIN = 1;
export const RNG_ROLL_MAX = 100;
export const RNG_ORDER_BETTING = 'all-in > bets / raises by size, largest first > call / complete > check > limp > fold';
export const RNG_ORDER_DRAW = 'Pat > Draw 1 > Draw 2 > Draw 3';
export const RNG_MODE_RULES: readonly { mode: 'high' | 'low'; rule: string }[] = [
  { mode: 'high', rule: 'High rolls map to the aggressive end' },
  { mode: 'low', rule: 'Low rolls map to the aggressive end (reversed)' },
];

// ───────────── excluded decisions (§2.9.5) ─────────────
/** Unscored decisions are counted separately ("Unscored: n (reasons)"), in this order. */
export const UNSCORED_REASONS: readonly { id: Unscored; label: string; detail: string }[] = [
  { id: 'revealed', label: 'Revealed', detail: 'the solution was revealed before answering (H)' },
  { id: 'skipped', label: 'Skipped', detail: 'Space before answering' },
  { id: 'offpath', label: 'Off-path', detail: 'the hero’s row is class A, or the node is class B' },
  { id: 'retried', label: 'Retried', detail: 'the action was changed with Rewind (Z)' },
  { id: 'autopat', label: 'Auto-pat', detail: 'a forced stand-pat' },
  { id: 'pruned', label: 'Pruned', detail: 'the hand ended on a pruned line' },
  { id: 'fallback', label: 'Fallback', detail: 'the hero’s class is a uniform fallback row here' },
  { id: 'hinted', label: 'Hinted', detail: 'a hint was shown before answering' },
  { id: 'timeout', label: 'Timeout', detail: 'the decision timer ran out' },
];


// ───────────── grading (§2.9.5) ─────────────

const finite = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x);
const MISTAKE_GRADES: ReadonlySet<Grade> = new Set<Grade>(['slip', 'miss', 'blunder', 'off']);
const DECK_GRADES: ReadonlySet<Grade> = new Set<Grade>(['miss', 'blunder', 'off']);

/** True for Slip, Miss, Blunder and Off-strategy ("Mistakes per 100 decisions"). */
export function isMistake(g: Grade | null | undefined): boolean { return g != null && MISTAKE_GRADES.has(g); }
/** Grades whose decisions enter the Mistakes deck (§2.9.1). */
export function entersMistakesDeck(g: Grade | null | undefined): boolean { return g != null && DECK_GRADES.has(g); }

/** Normalized copy of a strategy row (sums to 1 when it has mass; zeros otherwise). */
export function normalizeMix(mix: readonly number[]): number[] {
  const clean = mix.map((x) => (finite(x) && x > 0 ? x : 0));
  const sum = clean.reduce((a, b) => a + b, 0);
  return sum > 0 ? clean.map((x) => x / sum) : clean;
}

/** L = max_a EV[a] − EV[chosen] (bb, ≥ 0); null when the chosen EV is unknown. */
export function evLoss(ev: readonly (number | null)[] | null, chosen: number): number | null {
  if (!ev) return null;
  const c = ev[chosen];
  if (!finite(c)) return null;
  let best = -Infinity;
  for (const x of ev) if (finite(x) && x > best) best = x;
  return Math.max(0, best - c);
}

/** TVD = ½ Σ_a |u_a − σ_a| over normalized distributions. */
export function tvd(u: readonly number[], sigma: readonly number[]): number {
  const a = normalizeMix(u);
  const b = normalizeMix(sigma);
  let s = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return s / 2;
}

/** Score of one decision (§2.9.5); `lossTerm` = 100·L/P (0 when P is unknown). */
export function scoreFor(grade: Grade, f: number, fStar: number, lossBb: number | null, potBb: number | null): number {
  const term = lossBb != null && potBb != null && potBb > 0 ? (10 * 100 * lossBb) / potBb : 0;
  switch (grade) {
    case 'best': return SCORE_MAX;
    case 'good': return fStar > 0 ? Math.round((100 * f) / fStar) : 0;
    case 'slip': return 0;
    case 'miss': return -Math.min(100, 25 + term);
    case 'blunder': return -Math.min(100, 50 + term);
    case 'off': return -50;
  }
}

/** Tolerance for the L ≥ S comparison (EVs are stored with 4–6 decimals; 1 − 0.8 must count as 0.2). */
const EPS = 1e-9;

function round4(x: number): number { return Math.round(x * 1e4) / 1e4; }

/** Grades one decision (§2.9.5). EV grading needs `ev` with a finite EV for the chosen action; else frequency rules apply. */
export function gradeDecision(input: GradeInput): GradeOutput {
  const mix = normalizeMix(input.mix);
  const potBb = finite(input.potBb) ? input.potBb : null;
  const fStar = mix.reduce((m, x) => Math.max(m, x), 0);

  if (input.basis === 'freqInput') {
    const dist = input.dist ?? mix.map((_, i) => (i === input.chosen ? 1 : 0));
    const d = tvd(dist, mix);
    const score = Math.max(SCORE_MIN, Math.min(SCORE_MAX, Math.round(100 * (1 - 2 * d))));
    const u = normalizeMix(dist);
    // Σ u_a · L_a (EV families only)
    let lossBb: number | null = null;
    if (input.ev) {
      let best = -Infinity;
      for (const x of input.ev) if (finite(x) && x > best) best = x;
      if (Number.isFinite(best)) {
        lossBb = 0;
        u.forEach((ua, a) => { const e = input.ev?.[a]; if (ua > 0 && finite(e)) lossBb = (lossBb ?? 0) + ua * (best - e); });
      }
    }
    const band = FREQ_INPUT_BANDS.find((b) => d < b.below);
    const grade: Grade = band ? band.grade : lossBb != null ? (lossBb >= mistakeSize(potBb ?? 0) - EPS ? 'blunder' : 'miss') : 'off';
    const lossPct = lossBb != null && potBb ? (100 * lossBb) / potBb : null;
    return { grade, score, lossBb: lossBb == null ? null : round4(lossBb), lossPct: lossPct == null ? null : round4(lossPct), freqDiff: round4(d) };
  }

  const f = mix[input.chosen] ?? 0;
  const freqDiff = round4(Math.max(0, fStar - f));
  const rngOn = input.target != null && input.target >= 0;
  const isBest = rngOn ? input.chosen === input.target : f >= fStar - BEST_TOL;
  const L = input.basis === 'ev' ? evLoss(input.ev, input.chosen) : null;

  let grade: Grade;
  if (isBest) grade = 'best';
  else if (f >= GOOD_MIN_F) grade = 'good';
  else if (L == null) grade = f >= SLIP_MIN_F ? 'slip' : 'off';
  else {
    const big = L >= mistakeSize(potBb ?? 0) - EPS;
    if (f >= SLIP_MIN_F) grade = big ? 'miss' : 'slip';
    else grade = big ? 'blunder' : 'miss';
  }
  const score = scoreFor(grade, f, fStar, L, potBb);
  const lossPct = L != null && potBb ? (100 * L) / potBb : null;
  return { grade, score, lossBb: L == null ? null : round4(L), lossPct: lossPct == null ? null : round4(lossPct), freqDiff };
}

// ───────────── close decisions (§2.9.4) ─────────────

export interface CloseOption { key: string; label: string; freq: number; ev: number | null }

/**
 * "≈ Close" chip: EV families when the top two in-support EVs (σ ≥ GOOD_MIN_F) differ by less than INDIFF_BB;
 * frequency families when the top two frequencies differ by less than CLOSE_FREQ. Labels in the returned pair are
 * ordered best first.
 */
export function closeDecision(options: readonly CloseOption[], basis: 'ev' | 'freq' | 'freqInput'): { a: string; b: string; deltaBb: number | null } | null {
  const hasEv = basis !== 'freq' && options.some((o) => finite(o.ev));
  if (hasEv) {
    const sup = options.filter((o) => o.freq >= GOOD_MIN_F && finite(o.ev)).sort((x, y) => (y.ev as number) - (x.ev as number));
    if (sup.length < 2) return null;
    const delta = (sup[0].ev as number) - (sup[1].ev as number);
    return delta < INDIFF_BB ? { a: sup[0].label, b: sup[1].label, deltaBb: round4(delta) } : null;
  }
  const byF = [...options].sort((x, y) => y.freq - x.freq);
  if (byF.length < 2 || byF[1].freq <= 0) return null;
  return byF[0].freq - byF[1].freq < CLOSE_FREQ ? { a: byF[0].label, b: byF[1].label, deltaBb: null } : null;
}

// ───────────── difficulty mapping (§2.9.5) ─────────────

/** Minimal action shape for grouping (ActionView satisfies it). */
export interface GroupableAction { key: string; label: string; family: 'fold' | 'passive' | 'aggressive' | 'allin' | 'draw'; level: number; potPct: number | null }
export interface ActionGroup { key: string; label: string; members: number[] }

/**
 * Buttons per difficulty. Simple: aggressive / passive / fold (draws Pat / Draw). Grouped: bet buckets (small ≤ 60%
 * pot, big > 60%; preflop raise sizes form one bucket; all-in apart) and draws Pat / D1 / D2 / D3. Standard: every
 * concrete action. Group order follows display order (aggressive first).
 */
export function groupActions(actions: readonly GroupableAction[], difficulty: Drill['mode']['difficulty']): ActionGroup[] {
  if (difficulty === 'standard') return actions.map((a, i) => ({ key: a.key, label: a.label, members: [i] }));
  const groups: ActionGroup[] = [];
  const add = (key: string, label: string, i: number) => {
    const g = groups.find((x) => x.key === key);
    if (g) g.members.push(i); else groups.push({ key, label, members: [i] });
  };
  const isDraw = actions.length > 0 && actions.every((a) => a.family === 'draw');
  actions.forEach((a, i) => {
    if (isDraw) {
      if (a.level === 0) add('pat', 'Pat', i);
      else if (difficulty === 'simple') add('draw', 'Draw', i);
      else add(a.key, a.label, i);
      return;
    }
    switch (a.family) {
      case 'fold': add('fold', 'Fold', i); break;
      // Triple Draw's SB complete keeps key `call` but is its limp: the group says Complete, never Call
      case 'passive': add('passive', a.key === 'check' ? 'Check' : a.key === 'limp' ? 'Limp' : a.key === 'complete' || a.label === 'Complete' ? 'Complete' : 'Call', i); break;
      case 'allin': add(difficulty === 'simple' ? 'aggressive' : 'allin', difficulty === 'simple' ? 'Bet / Raise' : 'All-in', i); break;
      case 'aggressive': {
        if (difficulty === 'simple') { add('aggressive', 'Bet / Raise', i); break; }
        if (a.potPct == null) add('raise', 'Raise', i);
        else if (a.potPct <= 60) add('bet-small', 'Bet small', i);
        else add('bet-big', 'Bet big', i);
        break;
      }
      case 'draw': add(a.key, a.label, i); break;
    }
  });
  // a passive group that mixes call and check never happens at one node; relabel a lone-member group with its action
  for (const g of groups) if (g.members.length === 1 && difficulty === 'grouped') g.label = actions[g.members[0]].label;
  return groups;
}

/** A click on a group resolves to its highest-σ concrete action (ties go to display order). */
export function resolveGroup(members: readonly number[], mix: readonly number[]): number {
  let best = members[0] ?? 0;
  for (const i of members) if ((mix[i] ?? 0) > (mix[best] ?? 0)) best = i;
  return best;
}

// ───────────── sessions (§2.9.7) ─────────────

export function emptySession(id: string, drill: Drill, seed: number, startedAt: number): SessionRecord {
  const z = () => ({ graded: 0, scoreSum: 0, lossSumBb: 0, freqDiffSum: 0, mistakes: 0 });
  return {
    id, drill, seed, startedAt, hands: 0, decisions: 0, graded: { ev: 0, freq: 0 }, scoreSum: 0, lossSumBb: 0, lossPctSum: 0,
    freqDiffSum: 0, mistakes: 0, mistakeLossBb: 0, byType: { draw: z(), bet: z() }, grades: {}, unscored: {},
  };
}

/** True when the decision counts as EV-graded (EV loss metrics use only these). */
export function isEvGraded(d: Pick<DecisionRecord, 'basis' | 'lossBb'>): boolean {
  return d.basis === 'ev' || (d.basis === 'freqInput' && d.lossBb != null);
}

/** Adds one decision to the session counters (pure). Unscored decisions only bump their reason counter. */
export function accumulateDecision(s: SessionRecord, d: DecisionRecord): SessionRecord {
  const next: SessionRecord = {
    ...s, decisions: s.decisions + 1, graded: { ...s.graded }, byType: { draw: { ...s.byType.draw }, bet: { ...s.byType.bet } },
    grades: { ...s.grades }, unscored: { ...s.unscored },
  };
  if (d.unscored || d.grade == null || d.score == null) {
    const r: Unscored = d.unscored ?? 'skipped';
    next.unscored[r] = (next.unscored[r] ?? 0) + 1;
    return next;
  }
  const ev = isEvGraded(d);
  if (ev) next.graded.ev += 1; else next.graded.freq += 1;
  next.scoreSum += d.score;
  next.freqDiffSum += d.freqDiff ?? 0;
  if (ev) { next.lossSumBb += d.lossBb ?? 0; next.lossPctSum += d.lossPct ?? 0; }
  const mistake = isMistake(d.grade);
  if (mistake) next.mistakes += 1;
  if ((d.grade === 'miss' || d.grade === 'blunder') && ev) next.mistakeLossBb += d.lossBb ?? 0;
  next.grades[d.grade] = (next.grades[d.grade] ?? 0) + 1;
  const t = next.byType[d.decisionType];
  t.graded += 1;
  t.scoreSum += d.score;
  t.freqDiffSum += d.freqDiff ?? 0;
  if (ev) t.lossSumBb += d.lossBb ?? 0;
  if (mistake) t.mistakes += 1;
  return next;
}

export interface Kpis {
  graded: number; gradedEv: number; gradedFreq: number; decisions: number;
  score: number | null; avgFreqDiff: number | null; evLossPer100: number | null; evLossPctPot: number | null;
  avgLossPerMistake: number | null; mistakesPer100: number | null; unscored: number;
}

/** KPI tiles of §2.9.7 from session counters (null when the denominator is 0). */
export function sessionKpis(s: Pick<SessionRecord, 'graded' | 'decisions' | 'scoreSum' | 'freqDiffSum' | 'lossSumBb' | 'lossPctSum' | 'mistakes' | 'mistakeLossBb' | 'grades' | 'unscored'>): Kpis {
  const graded = s.graded.ev + s.graded.freq;
  const missBlunder = (s.grades.miss ?? 0) + (s.grades.blunder ?? 0);
  const unscored = Object.values(s.unscored).reduce((a, b) => a + (b ?? 0), 0);
  return {
    graded, gradedEv: s.graded.ev, gradedFreq: s.graded.freq, decisions: s.decisions, unscored,
    score: graded ? s.scoreSum / graded : null,
    avgFreqDiff: graded ? s.freqDiffSum / graded : null,
    evLossPer100: s.graded.ev ? (100 * s.lossSumBb) / s.graded.ev : null,
    evLossPctPot: s.graded.ev ? s.lossPctSum / s.graded.ev : null,
    avgLossPerMistake: missBlunder ? s.mistakeLossBb / missBlunder : null,
    mistakesPer100: graded ? (100 * s.mistakes) / graded : null,
  };
}

/** Per decision type (draw | bet) KPIs from `byType`. */
export function typeKpis(s: SessionRecord, t: 'draw' | 'bet'): { graded: number; score: number | null; avgFreqDiff: number | null; lossSumBb: number; mistakesPer100: number | null } {
  const b = s.byType[t];
  return {
    graded: b.graded, lossSumBb: b.lossSumBb,
    score: b.graded ? b.scoreSum / b.graded : null,
    avgFreqDiff: b.graded ? b.freqDiffSum / b.graded : null,
    mistakesPer100: b.graded ? (100 * b.mistakes) / b.graded : null,
  };
}

/** Recomputes session counters from decisions (pure; used by the stats page over filtered hands). */
export function sessionFromDecisions(base: SessionRecord, decisions: readonly DecisionRecord[]): SessionRecord {
  return decisions.reduce(accumulateDecision, { ...emptySession(base.id, base.drill, base.seed, base.startedAt), hands: base.hands });
}

// ───────────── Mistakes deck (§2.9.1) ─────────────

export interface DeckSpot { solKey: SolutionKey; tokens: string[]; rowKey?: string; hand?: string; seed?: number }

const spotKey = (s: Pick<DeckSpot, 'solKey' | 'tokens' | 'rowKey'>) => `${s.solKey}|${s.tokens.join('-')}|${s.rowKey ?? ''}`;

/**
 * Mistakes deck fill rule: a decision graded Miss, Blunder or Off-strategy appends its spot (deduplicated by
 * solKey + tokens + rowKey; capped at 500, oldest dropped); a Best answer on a deck spot removes it. Unscored
 * decisions never change the deck. Returns the same array when nothing changed.
 */
export function updateMistakesDeck(deck: readonly DeckSpot[], d: Pick<DecisionRecord, 'grade' | 'unscored' | 'solKey' | 'tokens' | 'rowKey'>, extra: { hand?: string; seed?: number } = {}, cap = MISTAKES_DECK_CAP): DeckSpot[] {
  if (d.unscored || d.grade == null) return deck as DeckSpot[];
  const key = spotKey(d);
  const at = deck.findIndex((s) => spotKey(s) === key);
  if (d.grade === 'best') return at < 0 ? (deck as DeckSpot[]) : deck.filter((_, i) => i !== at);
  if (!entersMistakesDeck(d.grade) || at >= 0) return deck as DeckSpot[];
  const spot: DeckSpot = { solKey: d.solKey, tokens: [...d.tokens], rowKey: d.rowKey };
  if (extra.hand) spot.hand = extra.hand;
  if (extra.seed != null) spot.seed = extra.seed;
  const next = [...deck, spot];
  return next.length > cap ? next.slice(next.length - cap) : next;
}
