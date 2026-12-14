// Monte Carlo fan-out of one equity request (SPEC §2.8 / §4.6): the request's `budget.maxSamples`
// is split into EQUITY_PARTS parts that run in the worker pool, each with its own seed derived by `hashSeed`, and each
// part streams raw accumulators (`EquityStats`) instead of only finished means. Merging sums the accumulators (wins,
// ties, samples, Σx, Σx², tiers, …) and finishes the result exactly as one engine would, so the SE is the pooled one
// (computed from the merged Σx / Σx² / n). The part count is fixed (not the device's pool size) so a seed gives the same
// numbers on every machine; a pool with fewer slots just runs several parts per worker. Pure module (no tables): the
// worker client imports it without pulling in the engine. Owner: WP9 / WP0b.
import type { EquityRequest, EquityResult } from '../contracts/lab.ts';
import evalVerified from './generated/evalVerified.json' with { type: 'json' };
import { hashSeed } from './rng.ts';

/** Parts one MC equity request is split into (and the most pool slots it occupies). */
export const EQUITY_PARTS = 4;

/**
 * How the client sends a request, decided from the request alone (no tables), so parts that would only skip are never
 * sent (each part loads the game's `.bin` tables and card model before it can run):
 * - 'whole': certainly unsplittable (eqDist / Next-draw, or tier-model because the game's evaluator is not verified):
 *   one unsplit run.
 * - 'split': certainly a splittable Monte Carlo run (forced MC, or a player that is not an exact hand, or history /
 *   require clauses, any of which rule out the exact plan): every part at once.
 * - 'probe': every player is an exact hand, so it is exact unless the plan is too large or a policy is not
 *   deterministic. Part 0 runs first; its first report tells (a `part` means MC: the other parts follow).
 * Must agree with the engine's `applySlot` / `exactPlan` (domain/equity.ts) wherever it answers 'whole' or 'split'.
 */
export function equityFanOut(req: EquityRequest): 'whole' | 'split' | 'probe' {
  if (req.questions.includes('eqDist') || req.questions.includes('nextDraw')) return 'whole';
  if ((evalVerified as Record<string, boolean>)[req.game] !== true) return 'whole';
  if (req.method === 'mc') return 'split';
  if (req.require?.length) return 'split';
  if (req.players.some((p) => p.kind !== 'hand')) return 'split';
  return 'probe';
}

/** Which part of a split request a worker runs (`count` = 1: the whole request). */
export interface EquitySlot { index: number; count: number }

/** Raw, additive accumulators of one MC run (plain arrays so they cross `postMessage` cheaply). */
export interface EquityStats {
  /** Recorded (accepted) trials. */
  n: number;
  /** Trials dealt but rejected by history / Require clauses. */
  rejected: number;
  sum: number[]; sum2: number[]; win: number[]; tie: number[]; scoop: number[]; low: number[];
  /** Split games: total low / high halves awarded. */
  lowAw: number; highAw: number;
  /** Final-tier counts per player. */
  tiers: number[][];
  /** Trials where the How-often clauses held. */
  how: number;
  /** classTable: `[P1 display class, Σ equity, trials]`. */
  classes: [number, number, number][];
  /** Compare (common random numbers): Σ(alt − base), Σ(alt − base)², Σ alt over `n` paired trials. */
  cmp: { n: number; sum: number; sum2: number; sumAlt: number };
  /** Best discard: per keep mask, Σ equity / Σ equity² over `n` trials. */
  bd: { n: number; sum: number[]; sum2: number[] } | null;
}

/** What finishing needs besides the sums; identical in every part of one request. */
export interface EquityFinishMeta {
  split: boolean;
  /** 'on' = report per-player tiers; 'noPost' = asked for, but the game has no post table. */
  tiers: 'on' | 'off' | 'noPost';
  howPlayer: number | null;
  /** History or Require clauses reject trials (report the acceptance rate). */
  rejecting: boolean;
  /** Display class slugs when classTable is asked for. */
  classSlugs: string[] | null;
  /** Compare policy text and the compared player. */
  compare: { text: string; hero: number } | null;
  /** Best-discard rows in mask order (cards as text). */
  bdRows: { keep: string[]; discard: string[]; k: number }[] | null;
}

/** A part's payload: `part` runs its share; `skip` = the request cannot be split and part 0 runs it whole. */
export type EquityPart =
  | { kind: 'skip' }
  | { kind: 'part'; index: number; count: number; stats: EquityStats; meta: EquityFinishMeta; warnings: string[]; policyText: string[] };

/** A worker's equity answer: the result, plus the mergeable part when the request ran split. */
export type EquityPartResult = EquityResult & { part?: EquityPart };

/** Seed of one part: the request seed itself when unsplit, else `hashSeed(seed, 'equity-part', index, count)`. */
export function slotSeed(seed: number, slot: EquitySlot | null | undefined): number {
  if (!slot || slot.count <= 1) return seed >>> 0;
  return hashSeed(seed >>> 0, 'equity-part', slot.index, slot.count);
}

/** A part's share of `total` (the shares sum to `total`; the first `total mod count` parts take one more). */
export function slotShare(total: number, slot: EquitySlot | null | undefined): number {
  if (!slot || slot.count <= 1) return total;
  const base = Math.floor(total / slot.count);
  return base + (slot.index < total % slot.count ? 1 : 0);
}

/** P1's standard error from the sums (null below two trials). */
export function statsSe(s: EquityStats): number | null {
  if (s.n < 2) return null;
  const m = s.sum[0] / s.n;
  const v = Math.max(0, s.sum2[0] / s.n - m * m);
  return Math.sqrt(v / s.n);
}

const addInto = (a: number[], b: readonly number[]) => { for (let i = 0; i < a.length; i++) a[i] += b[i] ?? 0; };

/** Sums the accumulators of several parts (in order; the result does not alias the inputs). */
export function mergeEquityStats(list: readonly EquityStats[]): EquityStats {
  const f = list[0];
  const out: EquityStats = {
    n: 0, rejected: 0, sum: f.sum.map(() => 0), sum2: f.sum.map(() => 0), win: f.sum.map(() => 0), tie: f.sum.map(() => 0),
    scoop: f.sum.map(() => 0), low: f.sum.map(() => 0), lowAw: 0, highAw: 0, tiers: f.tiers.map((t) => t.map(() => 0)), how: 0,
    classes: [], cmp: { n: 0, sum: 0, sum2: 0, sumAlt: 0 }, bd: null,
  };
  const cls = new Map<number, [number, number]>();
  for (const s of list) {
    out.n += s.n; out.rejected += s.rejected; out.lowAw += s.lowAw; out.highAw += s.highAw; out.how += s.how;
    addInto(out.sum, s.sum); addInto(out.sum2, s.sum2); addInto(out.win, s.win); addInto(out.tie, s.tie); addInto(out.scoop, s.scoop); addInto(out.low, s.low);
    out.tiers.forEach((t, i) => addInto(t, s.tiers[i] ?? []));
    for (const [c, x, k] of s.classes) { const g = cls.get(c) ?? [0, 0]; g[0] += x; g[1] += k; cls.set(c, g); }
    out.cmp.n += s.cmp.n; out.cmp.sum += s.cmp.sum; out.cmp.sum2 += s.cmp.sum2; out.cmp.sumAlt += s.cmp.sumAlt;
    if (s.bd) {
      out.bd ??= { n: 0, sum: s.bd.sum.map(() => 0), sum2: s.bd.sum2.map(() => 0) };
      out.bd.n += s.bd.n; addInto(out.bd.sum, s.bd.sum); addInto(out.bd.sum2, s.bd.sum2);
    }
  }
  out.classes = [...cls.entries()].sort((a, b) => a[0] - b[0]).map(([c, [x, k]]) => [c, x, k]);
  return out;
}

/** Header fields of a finished result that do not come from the sums. */
export interface FinishHead { method: 'exact' | 'mc'; samples: number; se: number | null; warnings: readonly string[]; policyText: readonly string[] }

/**
 * The sum-derived part of an EquityResult (players, How often, acceptance, classTable, MC Compare, Best discard). The
 * engine finishes every run with it, and the fan-out merge finishes the summed parts with it, so a split run reports
 * exactly what one engine with the same accumulators would. eqDist, Next-draw and exact Compare are added by the engine.
 */
export function finishEquity(s: EquityStats, meta: EquityFinishMeta, head: FinishHead): EquityResult {
  const n = s.n;
  const P = s.sum.length;
  const warnings = [...head.warnings];
  const players: EquityResult['players'] = [];
  for (let i = 0; i < P; i++) {
    const pl: EquityResult['players'][number] = { equity: n ? s.sum[i] / n : NaN, win: n ? s.win[i] / n : NaN, tie: n ? s.tie[i] / n : NaN };
    if (meta.split) {
      // halves: the player's share of each half actually awarded (Archie may award the whole pot to one side)
      pl.scoop = n ? s.scoop[i] / n : NaN;
      if (s.lowAw > 1e-12) pl.halfLow = s.low[i] / s.lowAw;
      if (s.highAw > 1e-12) pl.halfHigh = (s.sum[i] - s.low[i]) / s.highAw;
    }
    if (meta.tiers === 'on') pl.tiers = s.tiers[i].map((x) => (n ? x / n : 0));
    else if (meta.tiers === 'noPost' && i === 0) warnings.push('Final-tier histogram needs the post table');
    players.push(pl);
  }
  if (meta.howPlayer != null && players[meta.howPlayer]) players[meta.howPlayer].howOften = n ? s.how / n : NaN;
  const res: EquityResult = { method: head.method, samples: head.samples, se: head.se, players, policyText: [...head.policyText], warnings };
  const mc = head.method === 'mc';
  if (meta.rejecting && mc) {
    const tried = n + s.rejected;
    res.acceptance = tried ? n / tried : 0;
    if (tried >= 1000 && res.acceptance < 0.01) warnings.push('Acceptance below 1% — widen the range or change the policy');
  }
  if (meta.classSlugs && n) {
    const slugs = meta.classSlugs;
    res.classTable = s.classes.filter(([c]) => c >= 0).sort((x, y) => x[0] - y[0]).map(([c, x, k]) => ({ key: slugs[c] ?? `c${c}`, equity: x / k }));
  }
  if (meta.compare && mc && s.cmp.n) {
    const c = s.cmp;
    const md = c.sum / c.n;
    const vd = Math.max(0, c.sum2 / c.n - md * md);
    res.compare = { policyText: meta.compare.text, equity: c.sumAlt / c.n, se: c.n > 1 ? Math.sqrt(vd / c.n) : null, delta: md };
  }
  if (meta.bdRows && s.bd && s.bd.n) {
    const bd = s.bd;
    res.bestDiscard = meta.bdRows.map((row, j) => {
      const mean = bd.sum[j] / bd.n;
      const v = Math.max(0, bd.sum2[j] / bd.n - mean * mean);
      return { keep: [...row.keep], discard: [...row.discard], k: row.k, equity: mean, se: Math.sqrt(v / bd.n) };
    }).sort((x, y) => y.equity - x.equity || x.k - y.k);
  }
  return res;
}

/**
 * Merges the answers of one split request (any order; missing parts are simply not counted, which is how progress is
 * merged before every part has reported). Unsplit answers (part 0 ran the whole request, the others skipped) pass
 * through. The returned result carries no `part`.
 */
export function mergeEquityParts(results: readonly EquityPartResult[]): EquityResult {
  const parts = results.flatMap((r) => (r.part?.kind === 'part' ? [r.part] : [])).sort((a, b) => a.index - b.index);
  if (!parts.length) {
    const whole = results.find((r) => r.part?.kind !== 'skip') ?? results[0];
    const { part, ...res } = whole;
    void part;
    return res;
  }
  const stats = mergeEquityStats(parts.map((p) => p.stats));
  const warnings: string[] = [];
  for (const p of parts) for (const w of p.warnings) if (!warnings.includes(w)) warnings.push(w);
  return finishEquity(stats, parts[0].meta, { method: 'mc', samples: stats.n, se: statsSe(stats), warnings, policyText: parts[0].policyText });
}

/** The answer of a part that skips (the request runs unsplit in part 0). */
export function equitySkipResult(): EquityPartResult {
  return { method: 'mc', samples: 0, se: null, players: [], policyText: [], warnings: [], part: { kind: 'skip' } };
}
