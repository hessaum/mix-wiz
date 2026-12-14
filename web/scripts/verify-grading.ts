// verify-grading (SPEC §7.2, §2.9.5): grading fixtures (EV and frequency families, frequency input) produce the published
// tiers, scores and freqDiff values — checked against this script's reference implementation of the §2.9.5 tables AND
// against the app's `domain/grading.ts#gradeDecision`; the exported constants that `#/library/grading` renders equal the
// published values, and the Library route renders them from `domain/grading.ts` (no copied numbers).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, SRC, isMain, main, type RunOpts } from './lib/harness.ts';
import * as grading from '../src/domain/grading.ts';

type Grade = 'best' | 'good' | 'slip' | 'miss' | 'blunder' | 'off';
interface Fixture { name: string; basis: 'ev' | 'freq' | 'freqInput'; mix: number[]; ev: number[] | null; chosen: number; pot: number; dist?: number[];
  grade: Grade; score: number; freqDiff: number; lossBb?: number }

/** Reference grader written from the §2.9.5 tables (RNG off). */
export function refGrade(x: Omit<Fixture, 'name' | 'grade' | 'score' | 'freqDiff'>): { grade: Grade; score: number; freqDiff: number; lossBb: number | null } {
  const fStar = Math.max(...x.mix);
  const S = Math.max(0.02 * x.pot, 0.05);
  const best = x.ev ? Math.max(...x.ev) : 0;
  if (x.basis === 'freqInput') {
    const u = x.dist!;
    const tvd = 0.5 * u.reduce((s, ua, a) => s + Math.abs(ua - x.mix[a]), 0);
    const score = Math.max(-100, Math.min(100, Math.round(100 * (1 - 2 * tvd))));
    const L = x.ev ? u.reduce((s, ua, a) => s + ua * (best - x.ev![a]), 0) : null;
    const grade: Grade = tvd < 0.05 ? 'best' : tvd < 0.15 ? 'good' : tvd < 0.3 ? 'slip' : tvd < 0.5 ? 'miss' : L === null ? 'off' : L >= S ? 'blunder' : 'miss';
    return { grade, score, freqDiff: tvd, lossBb: L };
  }
  const f = x.mix[x.chosen];
  const L = x.ev ? best - x.ev[x.chosen] : null;
  let grade: Grade;
  if (f >= fStar - 0.005) grade = 'best';
  else if (f >= 0.035) grade = 'good';
  else if (L === null) grade = f >= 0.001 ? 'slip' : 'off';
  else if (f >= 0.001) grade = L < S ? 'slip' : 'miss';
  else grade = L < S ? 'miss' : 'blunder';
  const pct = L === null ? 0 : (100 * L) / x.pot;
  const score = grade === 'best' ? 100 : grade === 'good' ? Math.round((100 * f) / fStar) : grade === 'slip' ? 0
    : grade === 'miss' ? -Math.min(100, 25 + 10 * pct) : grade === 'blunder' ? -Math.min(100, 50 + 10 * pct) : -50;
  return { grade, score, freqDiff: fStar - f, lossBb: L };
}

/** Node 1854 row Pat 9: Pat 100% with EVs Pat +3.25, D1 +1.39, D2 +0.31, D3 −0.25; pot 5.5 (§0.3). */
const PAT9 = { mix: [1, 0, 0, 0], ev: [3.25, 1.39, 0.31, -0.25], pot: 5.5 };
export const FIXTURES: Fixture[] = [
  { name: '1854 Pat 9 → D1: L 1.86 ≥ S 0.11, f 0 → Blunder −100, freqDiff 1', basis: 'ev', ...PAT9, chosen: 1, grade: 'blunder', score: -100, freqDiff: 1, lossBb: 1.86 },
  { name: '1854 Pat 9 → Pat: Best +100', basis: 'ev', ...PAT9, chosen: 0, grade: 'best', score: 100, freqDiff: 0, lossBb: 0 },
  { name: 'Best tolerance f* − 0.005', basis: 'ev', mix: [0.502, 0.498], ev: [1, 1], pot: 5.5, chosen: 1, grade: 'best', score: 100, freqDiff: 0.004 },
  { name: 'Good edge f = 0.035', basis: 'ev', mix: [0.965, 0.035], ev: [1, 0.5], pot: 5.5, chosen: 1, grade: 'good', score: 4, freqDiff: 0.93 },
  { name: 'Good mixed f 0.38 of 0.6', basis: 'ev', mix: [0.6, 0.38, 0.02, 0], ev: [1, 0.98, 0.9, 0.5], pot: 5.5, chosen: 1, grade: 'good', score: 63, freqDiff: 0.22 },
  { name: 'Slip: f 0.02, L 0.10 < S 0.11', basis: 'ev', mix: [0.6, 0.38, 0.02, 0], ev: [1, 0.98, 0.9, 0.5], pot: 5.5, chosen: 2, grade: 'slip', score: 0, freqDiff: 0.58 },
  { name: 'Slip edge f = 0.001', basis: 'ev', mix: [0.999, 0.001], ev: [1, 0.99], pot: 5.5, chosen: 1, grade: 'slip', score: 0, freqDiff: 0.998 },
  { name: 'Miss: f < 0.001 and L 0.05 < S 0.11', basis: 'ev', mix: [0.6, 0.4, 0], ev: [1, 0.99, 0.95], pot: 5.5, chosen: 2, grade: 'miss', score: -(25 + 10 * (100 * 0.05) / 5.5), freqDiff: 0.6 },
  { name: 'Miss: f 0.03 and L 0.20 ≥ S', basis: 'ev', mix: [0.97, 0.03], ev: [1, 0.8], pot: 5.5, chosen: 1, grade: 'miss', score: -(25 + 10 * (100 * 0.2) / 5.5), freqDiff: 0.94 },
  { name: 'Miss edge L = S = 0.25 (f 0.01, pot 12.5)', basis: 'ev', mix: [0.99, 0.01], ev: [1, 0.75], pot: 12.5, chosen: 1, grade: 'miss', score: -45, freqDiff: 0.98 },
  { name: 'Blunder: S floor 0.05 bb at pot 1.5', basis: 'ev', mix: [1, 0], ev: [0.1, 0.04], pot: 1.5, chosen: 1, grade: 'blunder', score: -90, freqDiff: 1 },
  { name: 'Miss: L 0.04 < S floor 0.05 at pot 1.5', basis: 'ev', mix: [1, 0], ev: [0.1, 0.06], pot: 1.5, chosen: 1, grade: 'miss', score: -(25 + 10 * (100 * 0.04) / 1.5), freqDiff: 1 },
  { name: 'Frequency family: f 0 → Off-strategy −50', basis: 'freq', mix: [0.457, 0.039, 0.503, 0.001, 0], ev: null, pot: 1.5, chosen: 4, grade: 'off', score: -50, freqDiff: 0.503 },
  { name: 'Frequency family: f 0.001 → Slip', basis: 'freq', mix: [0.457, 0.039, 0.503, 0.001, 0], ev: null, pot: 1.5, chosen: 3, grade: 'slip', score: 0, freqDiff: 0.502 },
  { name: 'Frequency family: Open 45.7 of 50.3 → Good 91', basis: 'freq', mix: [0.457, 0.039, 0.503, 0.001, 0], ev: null, pot: 1.5, chosen: 0, grade: 'good', score: 91, freqDiff: 0.046 },
  { name: 'Frequency family: argmax → Best', basis: 'freq', mix: [0.457, 0.039, 0.503, 0.001, 0], ev: null, pot: 1.5, chosen: 2, grade: 'best', score: 100, freqDiff: 0 },
  { name: 'Frequency input: TVD 0.1 → Good 80', basis: 'freqInput', mix: [0.6, 0.4], ev: [1, 0.9], dist: [0.7, 0.3], pot: 5.5, chosen: 0, grade: 'good', score: 80, freqDiff: 0.1 },
  { name: 'Frequency input: TVD 0.04 → Best 92', basis: 'freqInput', mix: [0.6, 0.4], ev: null, dist: [0.64, 0.36], pot: 5.5, chosen: 0, grade: 'best', score: 92, freqDiff: 0.04 },
  { name: 'Frequency input: TVD 1, Σ u·L 1.86 ≥ S → Blunder −100', basis: 'freqInput', ...PAT9, dist: [0, 1, 0, 0], chosen: 1, grade: 'blunder', score: -100, freqDiff: 1 },
  { name: 'Frequency input: TVD 0.5 in a frequency family → Off-strategy 0', basis: 'freqInput', mix: [1, 0], ev: null, dist: [0.5, 0.5], pot: 5.5, chosen: 0, grade: 'off', score: 0, freqDiff: 0.5 },
];

const near = (a: number | null | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;

export function run(_opts: RunOpts): Checker {
  void _opts;
  const ck = new Checker('verify-grading');
  // 1. the reference grader reproduces the published fixture values (guards the fixtures themselves)
  for (const fx of FIXTURES) {
    const r = refGrade(fx);
    ck.ok(r.grade === fx.grade && near(r.score, fx.score, 0.5) && near(r.freqDiff, fx.freqDiff, 1e-9) && (fx.lossBb === undefined || near(r.lossBb, fx.lossBb, 1e-9)),
      `reference: ${fx.name}`, `${r.grade} ${r.score.toFixed(1)} fd ${r.freqDiff.toFixed(3)}`);
  }
  // 2. the app's grader
  ck.guard('domain/grading.ts gradeDecision', () => {
    for (const fx of FIXTURES) {
      const g = grading.gradeDecision({ basis: fx.basis, mix: fx.mix, ev: fx.ev, chosen: fx.chosen, potBb: fx.pot, dist: fx.dist });
      ck.ok(g.grade === fx.grade && near(g.score, fx.score, 0.5) && near(g.freqDiff, fx.freqDiff, 1e-4) && (fx.lossBb === undefined || near(g.lossBb, fx.lossBb, 1e-4)),
        `gradeDecision: ${fx.name}`, `${g.grade} ${g.score} fd ${g.freqDiff} L ${g.lossBb}`);
    }
    const s = grading.mistakeSize(5.5);
    ck.near(s, 0.11, 1e-12, 'mistakeSize(5.5) = 0.11');
    ck.near(grading.mistakeSize(1.5), 0.05, 1e-12, 'mistakeSize(1.5) = 0.05 (floor)');
  });
  // 3. published constants
  ck.eq([grading.BEST_TOL, grading.GOOD_MIN_F, grading.SLIP_MIN_F, grading.S_POT_FRAC, grading.S_MIN_BB, grading.SCORE_MIN, grading.SCORE_MAX],
    [0.005, 0.035, 0.001, 0.02, 0.05, -100, 100], 'thresholds BEST_TOL, GOOD_MIN_F, SLIP_MIN_F, S = max(0.02P, 0.05), score range');
  ck.eq(grading.GRADE_TIERS.map((t) => `${t.grade}:${t.label}:${t.glyph}`),
    ['best:Best:◆', 'good:Good:✓', 'slip:Slip:≈', 'miss:Miss:✕', 'blunder:Blunder:⊘', 'off:Off-strategy:✕ (outlined)'], 'tier table (names and glyphs, §3.1.5)');
  ck.eq(grading.SCORE_RULES.map((r) => r.formula), ['+100', 'round(100 · f / f*)', '0', '−min(100, 25 + 10 · 100L/P)', '−min(100, 50 + 10 · 100L/P)', '−50'], 'score formulas');
  ck.eq(grading.FREQ_INPUT_BANDS.map((b) => `${b.grade}<${b.below}`), ['best<0.05', 'good<0.15', 'slip<0.3', 'miss<0.5'], 'frequency-input TVD bands');
  ck.eq(grading.UNSCORED_REASONS.map((r) => r.id), ['revealed', 'skipped', 'offpath', 'retried', 'autopat', 'pruned', 'fallback', 'hinted', 'timeout'], 'excluded-decision list');
  ck.eq(grading.ACCURACY_METRICS.map((m) => m.id), ['freqDiff', 'avgFreqDiff', 'evLossPer100', 'evLossPctPot', 'avgLossPerMistake', 'mistakesPer100'], 'accuracy metrics');
  // 4. `#/library/grading` renders from the constants
  const libDir = join(SRC, 'routes', 'library');
  const src = readdirSync(libDir, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(libDir, f), 'utf8')).join('\n');
  if (/data-stub|NotImplemented/.test(src) && !/GRADE_TIERS/.test(src)) ck.pending('#/library/grading renders domain/grading.ts constants', 'the Library route is still a stub');
  else {
    ck.ok(/GRADE_TIERS/.test(src) && /SCORE_RULES/.test(src), '#/library/grading renders GRADE_TIERS and SCORE_RULES from domain/grading.ts');
    ck.ok(!/0\.035|0\.005\b/.test(src.replace(/\/\/.*$/gm, '')), '#/library/grading copies no threshold literals');
  }
  return ck;
}

if (isMain(import.meta.url)) await main('verify-grading', run);
