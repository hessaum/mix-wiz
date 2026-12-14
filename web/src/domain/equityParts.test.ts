// Equity fan-out (domain/equityParts.ts): part seeds and shares, additive merging with a pooled SE,
// determinism of a split run for a fixed seed, and agreement of 4 parts with one engine within 3 SE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EquityRequest, PlayerSpec } from '../contracts/lab.ts';
import { computeEquity, createEquityRun, type EquityEnv } from './equity.ts';
import { EQUITY_PARTS, equityFanOut, equitySkipResult, mergeEquityParts, mergeEquityStats, slotSeed, slotShare, statsSe, type EquityPartResult, type EquityStats } from './equityParts.ts';
import { hashSeed } from './rng.ts';

const RANGES = fileURLToPath(new URL('../../public/ranges/', import.meta.url));
const ok = existsSync(`${RANGES}deuce_humc_pre.bin`);
let env: EquityEnv | null = null;
const envOf = (): EquityEnv => (env ??= {
  pre: new Uint8Array(readFileSync(`${RANGES}deuce_humc_pre.bin`)),
  post: new Uint8Array(readFileSync(`${RANGES}deuce_humc_post.bin`)),
  cardModel: JSON.parse(readFileSync(`${RANGES}card_model.json`, 'utf8')),
});
const H = (s: string) => s.match(/../g) as string[];
const hero: PlayerSpec = { kind: 'hand', cards: H('7s5d4c3h9s'), policy: { kind: 'fixed', k: 1 } };
const villain: PlayerSpec = { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }, { key: 'draw1_7', weight: 1 }], policy: null };
const REQ: EquityRequest = { game: 'deuce', drawsRemaining: 1, dead: [], method: 'mc', questions: ['equity', 'tiers'], budget: 200000, players: [hero, villain] };

/** Runs every part of a split request to the end, as the worker handler would. */
function runParts(req: EquityRequest, seed: number, maxSamples: number): EquityPartResult[] {
  return Array.from({ length: EQUITY_PARTS }, (_, index) => {
    const run = createEquityRun(req, seed, { maxMs: 120_000, maxSamples }, envOf(), { index, count: EQUITY_PARTS });
    if (run.role === 'skip') return equitySkipResult(); // what the worker handler answers
    for (;;) { const r = run.step(1000); if (r.done) { const { done, ...res } = r; void done; return res; } }
  });
}
const partStats = (r: EquityPartResult): EquityStats => {
  assert.equal(r.part?.kind, 'part');
  return (r.part as Extract<NonNullable<EquityPartResult['part']>, { kind: 'part' }>).stats;
};

test('part seeds come from hashSeed and shares add up to the budget', () => {
  assert.equal(slotSeed(7, null), 7);
  assert.equal(slotSeed(7, { index: 0, count: 1 }), 7);
  const seeds = [0, 1, 2, 3].map((index) => slotSeed(7, { index, count: 4 }));
  assert.deepEqual(seeds, [0, 1, 2, 3].map((index) => hashSeed(7, 'equity-part', index, 4)));
  assert.equal(new Set(seeds).size, 4);
  for (const total of [0, 3, 50_000, 200_001, 1_000_000]) {
    const shares = [0, 1, 2, 3].map((index) => slotShare(total, { index, count: 4 }));
    assert.equal(shares.reduce((s, x) => s + x, 0), total);
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
  }
});

test('merging sums wins, ties and samples, and the SE is pooled over every sample', () => {
  const xs = [[1, 0, 0.5, 1, 0], [0, 0, 1, 1], [0.5, 1, 1, 0, 0, 1]];
  const statsOf = (v: number[]): EquityStats => ({
    n: v.length, rejected: 1, sum: [v.reduce((s, x) => s + x, 0), v.reduce((s, x) => s + 1 - x, 0)],
    sum2: [v.reduce((s, x) => s + x * x, 0), v.reduce((s, x) => s + (1 - x) ** 2, 0)],
    win: [v.filter((x) => x === 1).length, v.filter((x) => x === 0).length], tie: [v.filter((x) => x === 0.5).length, v.filter((x) => x === 0.5).length],
    scoop: [0, 0], low: [0, 0], lowAw: 0, highAw: 0, tiers: [[v.length, 0], [0, v.length]], how: 1,
    classes: [[2, v[0], 1]], cmp: { n: 0, sum: 0, sum2: 0, sumAlt: 0 }, bd: null,
  });
  const m = mergeEquityStats(xs.map(statsOf));
  const all = xs.flat();
  assert.equal(m.n, all.length);
  assert.equal(m.rejected, 3);
  assert.deepEqual(m.win, [all.filter((x) => x === 1).length, all.filter((x) => x === 0).length]);
  assert.deepEqual(m.tie, [2, 2]);
  assert.deepEqual(m.classes, [[2, 1.5, 3]]);
  const one = statsOf(all);
  assert.ok(Math.abs((statsSe(m) as number) - (statsSe(one) as number)) < 1e-12);
});

test('a split run is deterministic for a fixed seed and its totals are the sums of the parts', { skip: !ok }, () => {
  const req: EquityRequest = { ...REQ, questions: ['equity', 'tiers', 'classTable', 'bestDiscard'], comparePolicy: { player: 0, policy: { kind: 'pat' } } };
  const a = runParts(req, 11, 40_000);
  const b = runParts(req, 11, 40_000);
  assert.deepEqual(a, b);
  const stats = a.map(partStats);
  assert.deepEqual(stats.map((s) => s.n), [10_000, 10_000, 10_000, 10_000]);
  const m = mergeEquityParts(a);
  assert.equal(m.samples, 40_000);
  assert.equal('part' in m, false);
  for (let i = 0; i < 2; i++) {
    const wins = stats.reduce((s, x) => s + x.win[i], 0);
    const ties = stats.reduce((s, x) => s + x.tie[i], 0);
    assert.ok(Math.abs(m.players[i].win * m.samples - wins) < 1e-6);
    assert.ok(Math.abs(m.players[i].tie * m.samples - ties) < 1e-6);
  }
  assert.deepEqual(mergeEquityParts(b), m);
  // parts draw different trials (their own seeds), and another seed gives another run
  assert.notDeepEqual(stats[0].sum, stats[1].sum);
  assert.notDeepEqual(mergeEquityParts(runParts(req, 12, 40_000)).players, m.players);
  // the merged extras are there and consistent
  assert.ok(m.compare && m.compare.se != null);
  assert.equal(m.bestDiscard?.length, 32);
  assert.equal(m.classTable?.length, 1);
  assert.ok(Math.abs((m.players[0].tiers ?? []).reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(Math.abs(m.players[0].equity + m.players[1].equity - 1) < 1e-9);
});

test('4 parts agree with one engine within 3 SE', { skip: !ok }, () => {
  const cases: [number, EquityRequest][] = [
    [1, REQ],
    [5, { ...REQ, drawsRemaining: 2 }],
    [9, { ...REQ, players: [villain, { ...villain, classes: [{ key: 'pat9', weight: 1 }] }] }],
  ];
  for (const [seed, req] of cases) {
    const solo = computeEquity(req, seed, { maxMs: 120_000, maxSamples: 100_000 }, undefined, envOf());
    const split = mergeEquityParts(runParts(req, seed, 100_000));
    assert.equal(split.method, 'mc');
    assert.ok(split.se != null && solo.se != null);
    const tol = 3 * Math.hypot(split.se, solo.se);
    for (let i = 0; i < 2; i++) assert.ok(Math.abs(split.players[i].equity - solo.players[i].equity) < tol, `seed ${seed} P${i + 1}: ${split.players[i].equity} vs ${solo.players[i].equity} (3 SE ${tol})`);
    // the pooled SE of 4 quarter-runs matches one full run's SE (same sample count, same variance)
    assert.ok(Math.abs(split.se - solo.se) / solo.se < 0.1);
  }
});

test('unsplittable requests run whole in part 0 and the other parts skip', { skip: !ok }, () => {
  const req: EquityRequest = { ...REQ, questions: ['equity', 'eqDist'] };
  const parts = runParts(req, 3, 20_000);
  assert.equal(parts[0].part, undefined);
  assert.deepEqual(parts.slice(1).map((p) => p.part?.kind), ['skip', 'skip', 'skip']);
  const solo = computeEquity(req, 3, { maxMs: 120_000, maxSamples: 20_000 }, undefined, envOf());
  assert.deepEqual(mergeEquityParts(parts), solo);
  // exact runs too: an exact hand vs an exact hand, one draw
  const exact: EquityRequest = { ...REQ, method: 'auto', players: [hero, { kind: 'hand', cards: H('8c6d4h3s2d'), policy: { kind: 'pat' } }] };
  const ex = runParts(exact, 3, 20_000);
  assert.equal(ex[0].method, 'exact');
  assert.deepEqual(ex.slice(1).map((p) => p.part?.kind), ['skip', 'skip', 'skip']);
});

test('equityFanOut: whole / split / probe from the request alone', () => {
  const hand = (c: string): PlayerSpec => ({ kind: 'hand', cards: H(c), policy: null });
  const base: EquityRequest = { game: 'deuce', drawsRemaining: 1, dead: [], method: 'auto', questions: ['equity'], budget: 50000, players: [hand('7s5d4c3h9s'), hand('8s6d4h3c2d')] };
  assert.equal(equityFanOut(base), 'probe');
  assert.equal(equityFanOut({ ...base, method: 'exact' }), 'probe');
  assert.equal(equityFanOut({ ...base, method: 'mc' }), 'split');
  assert.equal(equityFanOut({ ...base, questions: ['equity', 'eqDist'], method: 'mc' }), 'whole');
  assert.equal(equityFanOut({ ...base, questions: ['equity', 'nextDraw'] }), 'whole');
  assert.equal(equityFanOut({ ...base, require: [{ player: 0, kind: 'class', classes: ['pat8'] } as never] }), 'split');
  assert.equal(equityFanOut({ ...base, players: [hand('7s5d4c3h9s'), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }] }), 'split');
});
