// WP9: domain/equity.ts (SPEC §2.8 Engine): exact vs Monte Carlo agree within 3·SE on 5 fixtures; the first MC
// estimate arrives within 300 ms; history / require rejection with an acceptance rate; Compare with common random
// numbers; eqDist / classTable / bestDiscard / nextDraw shapes; tier-model mode behind the evaluator gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GameSlug } from '../contracts/ids.ts';
import type { EquityRequest, PlayerSpec } from '../contracts/lab.ts';
import { computeEquity, createEquityRun, decideKeep, rangeIndexForTest, validateEquityRequest, type EquityEnv } from './equity.ts';

const RANGES = fileURLToPath(new URL('../../public/ranges/', import.meta.url));
const has = (g: string) => existsSync(`${RANGES}${g}_humc_pre.bin`);
const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };
const envs = new Map<string, EquityEnv>();
function envOf(g: GameSlug): EquityEnv {
  if (g === 'badugi') return {};
  let e = envs.get(g);
  if (!e) {
    e = {
      pre: new Uint8Array(readFileSync(`${RANGES}${g}_humc_pre.bin`)),
      post: new Uint8Array(readFileSync(`${RANGES}${g}_humc_post.bin`)),
      cardModel: JSON.parse(readFileSync(`${RANGES}${PREFIX[g]}card_model.json`, 'utf8')),
    };
    envs.set(g, e);
  }
  return e;
}
const H = (s: string) => s.match(/../g) as string[];
const hand = (s: string, policy: PlayerSpec['policy']): PlayerSpec => ({ kind: 'hand', cards: H(s), policy });
const req = (game: GameSlug, players: PlayerSpec[], extra: Partial<EquityRequest> = {}): EquityRequest =>
  ({ game, players, drawsRemaining: 1, dead: [], method: 'auto', questions: ['equity'], budget: 200000, ...extra });
const BUDGET = { maxMs: 60_000, maxSamples: 120_000 };

const FIXTURES: { name: string; r: EquityRequest }[] = [
  { name: '2-7: 7-5-4-3 draw vs pat 8-6', r: req('deuce', [hand('7s5d4c3h9s', { kind: 'fixed', k: 1 }), hand('8c6d4h3s2d', { kind: 'pat' })]) },
  { name: 'A-5: A-2-3-4 draw vs pat 7-6', r: req('a5', [hand('As2d3c4hKs', { kind: 'fixed', k: 1 }), hand('7s6d4s3d2c', { kind: 'pat' })]) },
  { name: 'High: flush + straight draw vs trips drawing 2', r: req('high', [hand('9h8h7h6hKc', { kind: 'keep', keep: H('9h8h7h6h') }), hand('TsTdTc5h3d', { kind: 'fixed', k: 2 })]) },
  { name: 'Badeucy: drawing 1 vs drawing 1', r: req('badeucy', [hand('2d3h4c7sKs', { kind: 'fixed', k: 1 }), hand('8c6d5h3s2c', { kind: 'fixed', k: 1 })]) },
  { name: '2-7 triple draw, two draws: drawing 1 twice vs pat 9', r: req('deuce', [hand('7s5d4c3hKs', { kind: 'fixed', k: 1 }), hand('9c6d5h3s2d', { kind: 'pat' })], { drawsRemaining: 2 }) },
];

for (const fx of FIXTURES) {
  test(`exact vs MC within 3·SE: ${fx.name}`, { skip: !has(fx.r.game) }, () => {
    const env = envOf(fx.r.game);
    const ex = computeEquity({ ...fx.r, method: 'exact' }, 1, BUDGET, undefined, env);
    assert.equal(ex.method, 'exact', ex.warnings.join(' '));
    assert.ok(ex.samples > 0);
    assert.ok(Math.abs(ex.players[0].equity + ex.players[1].equity - 1) < 1e-9);
    const mc = computeEquity({ ...fx.r, method: 'mc' }, 7, BUDGET, undefined, env);
    assert.equal(mc.method, 'mc');
    const se = mc.se ?? 0;
    const d = Math.abs(mc.players[0].equity - ex.players[0].equity);
    assert.ok(d <= 3 * se + 1e-9, `${fx.name}: exact ${ex.players[0].equity.toFixed(5)} mc ${mc.players[0].equity.toFixed(5)} ± ${se.toFixed(5)}`);
  });
}

test('2-7: exact 7-5-4-3 draw vs pat 8-6-4-3-2 = 3/42 (only the three deuces win)', { skip: !has('deuce') }, () => {
  const r = computeEquity(FIXTURES[0].r, 1, BUDGET, undefined, envOf('deuce'));
  assert.equal(r.samples, 42);
  assert.ok(Math.abs(r.players[0].equity - 3 / 42) < 1e-12);
  assert.deepEqual(r.policyText, ['P1 fixed D1 (keep 7-5-4-3)', 'P2 pat']);
});

test('first MC estimate arrives within 300 ms', { skip: !has('deuce') }, () => {
  const env = envOf('deuce');
  const t0 = performance.now();
  const run = createEquityRun(req('deuce', [hand('7s5d4c3h9s', null), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }, { key: 'draw1_7', weight: 0.5 }], policy: null }], { method: 'mc', questions: ['equity', 'tiers'] }), 1, BUDGET, env);
  const first = run.step(100);
  const ms = performance.now() - t0;
  assert.ok(first.samples > 0, 'an estimate');
  assert.ok(ms <= 300, `${ms.toFixed(0)} ms`);
  assert.equal(first.method, 'mc');
  assert.ok(first.players[0].tiers && Math.abs(first.players[0].tiers.reduce((s, x) => s + x, 0) - 1) < 1e-9);
});

test('history and require clauses reject trials and report the acceptance rate', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('7s5d4c3hKs', { kind: 'fixed', k: 1 }), { kind: 'classes', classes: [{ key: 'draw2_strong', weight: 1 }, { key: 'draw2_weak', weight: 1 }, { key: 'draw3_plus', weight: 1 }], policy: null, history: [2, 1] }],
    { require: [{ p: 1, pred: 'drew', round: 1, k: 2 }], howOften: { player: 0, clauses: [{ p: 0, pred: 'tierAfter', round: 3, tierAtMost: 3 }] } }), 3, { maxMs: 60_000, maxSamples: 20_000 }, undefined, envOf('deuce'));
  assert.equal(r.method, 'mc');
  assert.ok(r.acceptance != null && r.acceptance > 0.05 && r.acceptance < 0.95, String(r.acceptance));
  const how = r.players[0].howOften ?? -1;
  assert.ok(how > 0 && how < 1, String(how));
});

test('an impossible history is reported, not looped on', { skip: !has('deuce') }, () => {
  // a pat 7 never draws 3 under the natural policy
  const r = computeEquity(req('deuce', [hand('7s5d4c3h2s', { kind: 'pat' }), { kind: 'classes', classes: [{ key: 'pat7', weight: 1 }], policy: null, history: [3] }]), 1, { maxMs: 3000, maxSamples: 1000 }, undefined, envOf('deuce'));
  assert.equal(r.samples, 0);
  assert.ok(r.warnings.length > 0);
});

test('Compare uses common random numbers (paired SE far below the unpaired one)', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('9s6d4c3h2s', { kind: 'pat' }), { kind: 'classes', classes: [{ key: 'draw1_7', weight: 1 }, { key: 'draw1_8', weight: 1 }], policy: null }],
    { method: 'mc', comparePolicy: { player: 0, policy: { kind: 'fixed', k: 1 } } }), 5, { maxMs: 60_000, maxSamples: 40_000 }, undefined, envOf('deuce'));
  assert.ok(r.compare);
  assert.equal(r.compare.policyText, 'P1 fixed D1 (keep 6-4-3-2)');
  assert.ok(Math.abs(r.compare.delta - (r.compare.equity - r.players[0].equity)) < 0.01);
  assert.ok(r.compare.delta < 0, 'breaking a pat 9-6 vs one-card draws loses equity');
  const unpaired = Math.sqrt((r.players[0].equity * (1 - r.players[0].equity) + r.compare.equity * (1 - r.compare.equity)) / r.samples);
  assert.ok((r.compare.se ?? 1) < unpaired, `${r.compare.se} vs ${unpaired}`);
});

test('exact Compare: the alternative policy is enumerated too', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('7s5d4c3h9s', { kind: 'pat' }), hand('8c6d4h3s2d', { kind: 'pat' })], { comparePolicy: { player: 0, policy: { kind: 'fixed', k: 1 } } }), 1, BUDGET, undefined, envOf('deuce'));
  assert.equal(r.method, 'exact');
  assert.equal(r.players[0].equity, 0);
  assert.ok(r.compare && Math.abs(r.compare.equity - 3 / 42) < 1e-12 && r.compare.se === 0);
});

test('questions: eqDist sums to 1, classTable per P1 class, bestDiscard ranks 32 sets, nextDraw per rank', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('7s5d4c3h9s', null), { kind: 'range', text: '#pat8,#pat9,#draw1_7@0.5', policy: null }],
    { method: 'mc', questions: ['equity', 'eqDist', 'classTable', 'bestDiscard', 'nextDraw'] }), 1, { maxMs: 60_000, maxSamples: 30_000 }, undefined, envOf('deuce'));
  assert.ok(r.eqDist && r.eqDist.bins.length === 20 && Math.abs(r.eqDist.bins.reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.deepEqual(r.classTable?.map((c) => c.key), ['pat9']);
  assert.equal(r.bestDiscard?.length, 32);
  assert.ok(r.bestDiscard && r.bestDiscard.every((d) => d.se != null && d.keep.length + d.discard.length === 5));
  assert.equal(r.policyText[0], 'P1 max equity (pat)');
  // the max policy picks the top Best-discard set (pat here) — equity matches within noise
  assert.ok(Math.abs((r.bestDiscard?.[0].equity ?? 0) - r.players[0].equity) < 0.02);
  assert.ok(r.nextDraw && r.nextDraw.length === 13 && r.nextDraw.every((n) => n.suit === null));
  const two = r.nextDraw.find((n) => n.rank === 2);
  assert.equal(two?.tier, 0, 'a deuce completes 7-5-4-3-2');
  assert.equal(r.nextDrawKeep?.length, 4, 'the engine reports the 4-card core it drew to');
  assert.ok(r.nextDrawKeep?.every((c) => '7s5d4c3h9s'.includes(c)));
});

test('split games report scoop and halves; multiway sums to 1', { skip: !has('badeucy') }, () => {
  const r = computeEquity(req('badeucy', [hand('2d3h4c7sKs', { kind: 'fixed', k: 1 }), hand('8c6d5h3s2c', { kind: 'fixed', k: 1 }), { kind: 'range', text: '50%', policy: null }], { method: 'mc' }), 2, { maxMs: 60_000, maxSamples: 20_000 }, undefined, envOf('badeucy'));
  const tot = r.players.reduce((s, p) => s + p.equity, 0);
  assert.ok(Math.abs(tot - 1) < 1e-9);
  for (const p of r.players) {
    assert.ok(p.scoop != null && p.halfLow != null && p.halfHigh != null);
    assert.ok(Math.abs((p.halfLow + p.halfHigh) / 2 - p.equity) < 1e-9);
  }
});

test('heuristic presets resolve with their labels', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('9s6d4c3h2s', { kind: 'heuristic', id: 'break9' }), hand('8c7d5h4s3d', { kind: 'heuristic', id: 'pat10' })], { method: 'mc' }), 1, { maxMs: 60_000, maxSamples: 5000 }, undefined, envOf('deuce'));
  assert.deepEqual(r.policyText, ['P1 heuristic: break 9-low or worse', 'P2 heuristic: pat 10-low or better']);
  assert.ok(r.players[0].equity > 0 && r.players[0].equity < 1);
});

test('tier-model mode behind the evaluator gate (no card removal)', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('7s5d4c3h9s', { kind: 'fixed', k: 1 }), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }], { questions: ['equity', 'tiers'] }), 1, BUDGET, undefined, { ...envOf('deuce'), evalOk: false });
  assert.equal(r.method, 'tier-model');
  assert.ok(r.warnings.some((w) => /not yet verified/.test(w)));
  assert.ok(Math.abs(r.players[0].equity + r.players[1].equity - 1) < 1e-9);
  assert.ok(r.players[0].equity > 0.02 && r.players[0].equity < 0.3);
  assert.ok(r.players[1].tiers && Math.abs(r.players[1].tiers.reduce((s, x) => s + x, 0) - 1) < 1e-9);
});

test('4-card Badugi runs without tables (triple draw)', () => {
  const r = computeEquity(req('badugi', [hand('As2d3hKh', null), { kind: 'classes', classes: [{ key: 'draw1_strong', weight: 1 }], policy: null }], { drawsRemaining: 3, questions: ['equity', 'tiers'] }), 1, { maxMs: 60_000, maxSamples: 5000 }, undefined, {});
  assert.equal(r.method, 'mc');
  assert.ok(r.players[0].equity > 0.3 && r.players[0].equity < 0.9);
  assert.equal(r.players[0].tiers?.length, 9);
});

test('bad input is an error, not a hang', () => {
  assert.throws(() => computeEquity(req('deuce', [hand('7s5d4c3h9s', null)]), 1, BUDGET), /two players/);
  assert.throws(() => computeEquity(req('deuce', [hand('7s5d4c3h', null), hand('8c6d4h3s2d', null)]), 1, BUDGET), /5 cards/);
  assert.throws(() => computeEquity(req('deuce', [hand('7s5d4c3h9s', null), hand('7s6d4h3s2d', null)]), 1, BUDGET, undefined, has('deuce') ? envOf('deuce') : {}), /same card/);
});

// ── fixes after verification (WP9 round 2) ──

test('history on an exact hand is informational: the cards are the current hand (no extra draw, no rejection)', { skip: !has('deuce') }, () => {
  const base = [{ kind: 'hand', cards: H('7s5d4c3h9s'), policy: { kind: 'keep', keep: H('7s5d4c3h') } } as PlayerSpec, hand('8c6d4h3s2d', { kind: 'pat' })];
  const plain = computeEquity(req('deuce', base), 1, BUDGET, undefined, envOf('deuce'));
  const withHist = computeEquity(req('deuce', [{ ...base[0], history: [1] }, base[1]]), 1, BUDGET, undefined, envOf('deuce'));
  assert.equal(withHist.method, 'exact');
  assert.equal(withHist.samples, 42);
  assert.equal(withHist.players[0].equity, plain.players[0].equity);
  assert.ok(Math.abs(withHist.players[0].equity - 3 / 42) < 1e-12);
  assert.equal(withHist.acceptance, undefined);
  assert.ok(withHist.warnings.some((w) => /current hand/.test(w)));
  // a pat exact hand with a history of 1 is still pat (it used to reject every trial)
  const pat = computeEquity(req('deuce', [{ ...hand('7s5d4c3h2s', { kind: 'pat' }), history: [1] }, hand('8c6d4h3s2d', { kind: 'pat' })]), 1, BUDGET, undefined, envOf('deuce'));
  assert.equal(pat.players[0].equity, 1);
});

test('f<k> fixes the first draw only; later draws follow the natural rule (equals the matching keep policy)', { skip: !has('deuce') }, () => {
  const opp = hand('9c6d5h3s2d', { kind: 'pat' });
  const f1 = computeEquity(req('deuce', [hand('7s5d4c3hKs', { kind: 'fixed', k: 1 }), opp], { drawsRemaining: 2 }), 1, BUDGET, undefined, envOf('deuce'));
  const keep = computeEquity(req('deuce', [hand('7s5d4c3hKs', { kind: 'keep', keep: H('7s5d4c3h') }), opp], { drawsRemaining: 2 }), 1, BUDGET, undefined, envOf('deuce'));
  assert.equal(f1.method, 'exact');
  assert.equal(keep.method, 'exact');
  assert.equal(f1.policyText[0], 'P1 fixed D1 (keep 7-5-4-3)');
  assert.ok(Math.abs(f1.players[0].equity - keep.players[0].equity) < 1e-12, `${f1.players[0].equity} vs ${keep.players[0].equity}`);
  assert.ok(Math.abs(f1.players[0].equity + f1.players[1].equity - 1) < 1e-9);
  // the exact answer agrees with MC (later natural rounds make branch sizes differ: leaves are probability-weighted)
  const mc = computeEquity(req('deuce', [hand('7s5d4c3hKs', { kind: 'keep', keep: H('7s5d4c3h') }), opp], { drawsRemaining: 2, method: 'mc' }), 3, BUDGET, undefined, envOf('deuce'));
  assert.ok(Math.abs(mc.players[0].equity - keep.players[0].equity) <= 3 * (mc.se ?? 0) + 1e-9);
});

test('the chosen f<k> keep does not depend on the seed', { skip: !has('deuce') }, () => {
  const r = (seed: number) => createEquityRun(req('deuce', [hand('7s5d4c3h9s', { kind: 'fixed', k: 1 }), { kind: 'classes', classes: [{ key: 'draw1_7', weight: 1 }, { key: 'draw1_8', weight: 1 }, { key: 'pat9', weight: 1 }], policy: null }], { method: 'mc' }), seed, BUDGET, envOf('deuce')).step(50).policyText[0];
  assert.equal(r(1), r(2));
  assert.equal(r(1), r(99));
});

test('f1 on 7s5d4c3h9s vs pat 8 / pat 9 keeps 7-5-4-3, the Best discard leader, and equals the explicit /9s keep', { skip: !has('deuce') }, () => {
  const opp: PlayerSpec = { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }], policy: { kind: 'pat' } };
  const run = (p1: PlayerSpec, seed: number) => computeEquity(req('deuce', [p1, opp], { questions: ['equity', 'bestDiscard'] }), seed, { maxMs: 60_000, maxSamples: 60_000 }, undefined, envOf('deuce'));
  for (const seed of [1, 2, 3]) {
    const f1 = run(hand('7s5d4c3h9s', { kind: 'fixed', k: 1 }), seed);
    assert.equal(f1.policyText[0], 'P1 fixed D1 (keep 7-5-4-3)');
    const kept = run({ kind: 'hand', cards: H('7s5d4c3h9s'), discards: ['9s'], policy: null }, seed);
    assert.ok(Math.abs(f1.players[0].equity - kept.players[0].equity) < 1e-12, `${f1.players[0].equity} vs ${kept.players[0].equity}`);
    const d1 = (f1.bestDiscard ?? []).filter((d) => d.k === 1);
    assert.deepEqual(d1[0]?.keep, H('7s5d4c3h'));
  }
});

test('decideKeep: the natural keep stands unless another beats it by more than 2 paired SE', () => {
  // 2 keep sets, natural = 0; set 1 is better on 3 of 1,000 trials only (noise) → natural stands, not settled
  const M = 2;
  const noisy = new Float64Array(1000 * M);
  for (let t = 0; t < 1000; t++) { noisy[t * M] = t % 2; noisy[t * M + 1] = t % 2 || t < 6 ? 1 : 0; }
  assert.deepEqual(decideKeep(noisy, 1000, M, 0), { pick: 0, settled: false });
  // set 1 better on every fifth trial → clearly better: picked and settled
  const clear = new Float64Array(1000 * M);
  for (let t = 0; t < 1000; t++) { clear[t * M] = 0; clear[t * M + 1] = t % 5 === 0 ? 1 : 0; }
  assert.deepEqual(decideKeep(clear, 1000, M, 0), { pick: 1, settled: true });
  // identical keep sets never separate; ties go to the natural keep
  const same = new Float64Array(10 * M).fill(0.5);
  assert.deepEqual(decideKeep(same, 10, M, 1), { pick: 1, settled: false });
});

test('split pots: winning one half outright is neither a win nor a tie; Archie halves are shares of the awarded half', { skip: !has('badeucy') || !has('archie') }, () => {
  const r = computeEquity(req('badeucy', [hand('7c5d4c3c2c', { kind: 'pat' }), hand('Ah2d3s4hKs', { kind: 'pat' })], { drawsRemaining: 0 }), 1, BUDGET, undefined, envOf('badeucy'));
  for (const p of r.players) { assert.equal(p.equity, 0.5); assert.equal(p.win, 0); assert.equal(p.tie, 0); assert.equal(p.scoop, 0); }
  assert.deepEqual(r.players.map((p) => [p.halfLow, p.halfHigh]), [[1, 0], [0, 1]]);
  const a = computeEquity(req('archie', [hand('2s3d4h7cKd', { kind: 'maxEquity' }), { kind: 'range', text: '86-', policy: null }], { method: 'mc' }), 1, { maxMs: 60_000, maxSamples: 20_000 }, undefined, envOf('archie'));
  const hiSum = a.players.reduce((s, p) => s + (p.halfHigh ?? 0), 0);
  const loSum = a.players.reduce((s, p) => s + (p.halfLow ?? 0), 0);
  assert.ok(Math.abs(hiSum - 1) < 1e-9, `Σ halfHigh = ${hiSum}`);
  assert.ok(a.players[0].halfLow == null || Math.abs(loSum - 1) < 1e-9, `Σ halfLow = ${loSum}`);
  for (const p of a.players) assert.ok(p.win + p.tie <= 1 + 1e-9);
});

test('require clauses that never hold are reported as rejection, not as an impossible deal', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('7s5d4c3h9s', { kind: 'pat' }), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }], { require: [{ p: 1, pred: 'drew', round: 1, k: 1 }] }), 1, { maxMs: 4000, maxSamples: 1000 }, undefined, envOf('deuce'));
  assert.equal(r.samples, 0);
  assert.ok(!r.warnings.some((w) => /no legal deal/.test(w)), r.warnings.join(' | '));
});

test('eqDist bins P1 equity per opponent hand (pat vs pat: only 0 / ½ / 1 per hand)', { skip: !has('deuce') }, () => {
  const r = computeEquity(req('deuce', [hand('9s7d5c4h3s', { kind: 'pat' }), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }], policy: { kind: 'pat' } }], { drawsRemaining: 0, method: 'mc', questions: ['equity', 'eqDist'] }), 1, { maxMs: 60_000, maxSamples: 30_000 }, undefined, envOf('deuce'));
  const b = r.eqDist?.bins ?? [];
  assert.ok(Math.abs(b.reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(Math.abs(b[0] + b[10] + b[19] - 1) < 1e-9, b.map((x) => x.toFixed(3)).join(' '));
  assert.ok(Math.abs(b[19] - r.players[0].win) < 0.03);
});

test('nextDraw: Badugi cells are per suit; a 2-7 four-flush core splits suits; p sums to 1 and weights the expectation', { skip: !has('deuce') }, () => {
  const bad = computeEquity(req('badugi', [hand('As2d3hKh', { kind: 'keep', keep: H('As2d3h') }), hand('4c5d6h7s', { kind: 'pat' })], { method: 'mc', questions: ['equity', 'nextDraw'] }), 1, { maxMs: 60_000, maxSamples: 4000 }, undefined, {});
  const nd = bad.nextDraw ?? [];
  assert.equal(nd.length, 52);
  assert.ok(nd.every((c) => c.suit != null));
  const club = (r: number) => nd.find((c) => c.rank === r && c.suit === 0);
  const heart = (r: number) => nd.find((c) => c.rank === r && c.suit === 2);
  assert.ok((club(5)?.equity ?? 0) > 0.99 && (heart(5)?.equity ?? 1) < 0.01, 'only the club completes a winning badugi');
  assert.notEqual(club(9)?.tier, heart(9)?.tier);
  assert.deepEqual(bad.nextDrawKeep, H('As2d3h'), 'a keep policy of n-1 cards is the reported core');
  const ps = nd.map((c) => c.p ?? NaN);
  assert.ok(Math.abs(ps.reduce((s, x) => s + x, 0) - 1) < 1e-9);
  const fl = computeEquity(req('deuce', [hand('7s5s4s3sKd', { kind: 'keep', keep: H('7s5s4s3s') }), hand('9c6d5h3d2d', { kind: 'pat' })], { method: 'mc', questions: ['equity', 'nextDraw'] }), 1, { maxMs: 60_000, maxSamples: 4000 }, undefined, envOf('deuce'));
  const f = fl.nextDraw ?? [];
  assert.equal(f.length, 52);
  const two = (s: number) => f.find((c) => c.rank === 2 && c.suit === s);
  assert.equal(two(3)?.equity, 0, '2s makes a flush');
  assert.equal(two(0)?.equity, 1, '2c makes a wheel');
  const exp = f.reduce((s, c) => s + (c.p ?? 0) * (Number.isFinite(c.equity) ? c.equity : 0), 0);
  assert.ok(Math.abs(exp - fl.players[0].equity) < 0.03, `${exp} vs ${fl.players[0].equity}`);
});

test('a range player gets its first estimate fast and a seed reproduces the run (cold or cached index)', { skip: !has('deuce') }, () => {
  const mk = () => req('deuce', [hand('7s5d4c3h9s', { kind: 'fixed', k: 1 }), { kind: 'range', text: '87-,7543x', policy: null }], { method: 'mc' });
  const t0 = performance.now();
  const first = createEquityRun(mk(), 4, BUDGET, envOf('deuce')).step(100);
  const ms = performance.now() - t0;
  assert.ok(first.samples > 0);
  assert.ok(ms <= 300, `${ms.toFixed(0)} ms`);
  const a = computeEquity(mk(), 4, { maxMs: 60_000, maxSamples: 30_000 }, undefined, envOf('deuce'));
  const b = computeEquity(mk(), 4, { maxMs: 60_000, maxSamples: 30_000 }, undefined, envOf('deuce'));
  assert.equal(a.samples, b.samples);
  assert.equal(a.players[0].equity, b.players[0].equity);
});

test('validateEquityRequest catches input errors before the engine', () => {
  assert.match(validateEquityRequest(req('archie', [hand('As2d3h4c9s', null), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }])) ?? '', /not a class of this game \(archie\)/);
  assert.match(validateEquityRequest(req('deuce', [hand('7s5d4c3h9s', null), hand('7s6d4h3s2d', null)])) ?? '', /7s is held by P1 and P2/);
  assert.match(validateEquityRequest(req('deuce', [hand('7s5d4c3h9s', { kind: 'keep', keep: ['Ks'] }), hand('8c6d4h3s2d', null)])) ?? '', /not in the hand/);
  assert.match(validateEquityRequest(req('deuce', [hand('7s5d4c3h9s', null), { kind: 'range', text: '#pat99', policy: null }])) ?? '', /P2/);
  assert.equal(validateEquityRequest(req('deuce', [hand('7s5d4c3h9s', null), { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }])), null);
});

test('the fast range index (per rank multiset) equals the per-hand scan', { skip: !has('deuce') || !has('high') }, () => {
  const cases: [GameSlug, string][] = [
    ['deuce', '86-'], ['deuce', '7543x,#pat9'], ['deuce', '[2-5]xxxx nf'], ['deuce', '86xxx f'], ['deuce', '#pat8@0.5,7-'], ['deuce', '20%'],
    ['deuce', '$wheel'], ['deuce', '(#draw1_7&7xxxx),75432!#pat7'], ['a5', '6-,$low8'], ['high', 'TT+'], ['high', '>=JJ,#flush_draw'], ['archie', 'TT+,86-'],
    ['badeucy', '$rainbow'], ['badugi', '7-,$rainbow@0.25'],
  ];
  for (const [g, text] of cases) {
    if (g !== 'badugi' && !has(g)) continue;
    let fast: Map<number, number>;
    try { fast = rangeIndexForTest(g, text, envOf(g), false); } catch (e) { assert.fail(`${g} ${text}: ${(e as Error).message}`); }
    const slow = rangeIndexForTest(g, text, envOf(g), true);
    assert.equal(fast.size, slow.size, `${g} ${text}`);
    assert.ok(slow.size > 0, `${g} ${text}: empty`);
    for (const [k, w] of slow) assert.ok(Math.abs((fast.get(k) ?? -1) - w) < 1e-9, `${g} ${text}: hand ${k}`);
  }
});
