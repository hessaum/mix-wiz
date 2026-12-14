// Data contracts A–C on the synthetic fixtures (test/fixtures/limp/): file capabilities, the caps index → catalog
// entries and the data-driven Omnibox multiway spots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { capsOf, capsToFlags, flagsToCaps } from './fileCaps.ts';
import { certificatesFor } from './certificates.ts';
import { buildHuEntries, buildMwEntries, setCapsIndex } from './catalog.ts';
import { mwSpots } from './search/spot.ts';
import { makeMwAdapter } from './adapters/mw.ts';

const FIX = new URL('../../test/fixtures/limp/', import.meta.url);
const fixture = (f: string) => JSON.parse(readFileSync(new URL(f, FIX), 'utf8'));

test('capsOf: HU contract sizes, limp, open-jam, post-draw; mw SB complete, BvB post-draw, per-seat opens; flags round-trip', () => {
  const hu = capsOf('cash_20bb.json', fixture('cash_20bb.json'))!;
  assert.deepEqual({ ...hu, sizes: undefined }, { limp: true, postDraw: true, postDrawBvb: false, openJam: true, sizes: undefined });
  assert.equal(capsToFlags(hu), 'lpj@2/6.5/14/3,4.5/10,15');
  const back = flagsToCaps(capsToFlags(hu));
  assert.deepEqual(back.sizes?.iso_to, [3, 4.5]);
  assert.equal(back.sizes?.iso_3bet_to, 10);
  assert.equal(back.sizes?.iso_big_3bet_to, 15);
  assert.equal(capsToFlags(flagsToCaps('lp@2/6.5/14/3/10')), 'lp@2/6.5/14/3/10', 'one iso: no big-iso re-raise');
  assert.equal(back.openJam, true);
  const mtt = capsOf('mtt_75bb.json', fixture('mtt_75bb.json'))!;
  assert.equal(mtt.openJam, false);
  assert.equal(mtt.limp, true);
  const mw = capsOf('sixmax_deuce_3max_cash_100bb.json', fixture('sixmax_deuce_3max_cash_100bb.json'))!;
  assert.equal(mw.limp, true);
  assert.equal(mw.postDrawBvb, true);
  assert.deepEqual(mw.openSizesBySeat, { BTN: [2, 2.3], SB: [2, 2.3] });
  assert.deepEqual(flagsToCaps(capsToFlags(mw)), mw);
  // legacy shapes: no sizes, no limp mass, no post-draw → nothing claimed
  assert.deepEqual(capsOf('cash_10bb.json', { ranges: { rfi: { pat7: { open: 1, limp: 0, fold: 0 } }, bb_3bet: {}, opener_vs_3bet: {} } }), { limp: false, postDraw: false, postDrawBvb: false, openJam: false });
});

test('catalog: the caps index drives limp / post-draw / sizes; without it the legacy ≥ 50bb rule applies', () => {
  const manifests = { deuce: { abstraction_version: 2, iterations: 1, cash_depths: [20, 100], mtt_depths: [] } };
  setCapsIndex(null);
  const legacy = buildHuEntries(manifests, []);
  assert.deepEqual(legacy.map((e) => [e.sol.depth, !!e.caps.limp, !!e.caps.postDraw]), [[20, false, false], [100, true, true]]);
  setCapsIndex({ 'cash_20bb.json': 'lpj@2/6.5/14/3,4.5/10', 'cash_100bb.json': 'lp', 'sixmax_deuce_3max_cash_100bb.json': 'lb@BTN=2,2.3;SB=2,2.3' });
  try {
    const hu = buildHuEntries(manifests, []);
    const e20 = hu.find((e) => e.sol.depth === 20)!;
    assert.equal(e20.caps.limp, true);
    assert.equal(e20.caps.postDraw, true);
    assert.equal(e20.caps.openJam, true);
    assert.deepEqual(e20.caps.sizes?.iso_to, [3, 4.5]);
    const mw = buildMwEntries(['deuce_3max_cash_100bb']);
    assert.equal(mw[0].caps.limp, true);
    assert.equal(mw[0].caps.postDrawBvb, true);
    assert.deepEqual(mw[0].caps.openSizesBySeat?.SB, [2, 2.3]);
  } finally {
    setCapsIndex(null);
  }
});

test('Omnibox multiway spots: legacy lattice without per-seat sizes; per-seat opens and SB-limp spots from the file', () => {
  const legacy = mwSpots(3);
  assert.ok(legacy.some((s) => s.name === 'SB 3-bet vs BTN open 3bb' && s.line.join(' ') === 'r3 @SB r7.5'));
  assert.ok(!legacy.some((s) => s.line.includes('l')));
  const sized = mwSpots(3, { opens: { BTN: [2, 2.3], SB: [2, 2.3] }, limp: true });
  assert.ok(sized.some((s) => s.name === 'SB vs BTN open 2.3bb' && s.line.join(' ') === 'r2.3 @SB'));
  assert.ok(sized.some((s) => s.line.join(' ') === 'r2.3 @SB r5.75'));
  const limp = sized.filter((s) => s.line.includes('l'));
  assert.deepEqual(limp.map((s) => s.name), ['BB vs SB limp', 'SB limp vs BB raise']);
  // the spot lines resolve on the fixture
  const ad = makeMwAdapter(fixture('sixmax_deuce_3max_cash_100bb.json'), { sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 3 } });
  assert.equal(ad.resolve(['@SB', 'l']).status, 'ok');
  assert.equal(ad.resolve(['r2', '@SB']).status, 'ok');
  // dead-index bits are unique and dense
  const idx = sized.map((s) => s.threeBetIdx).filter((x): x is number => x != null);
  assert.deepEqual(idx, idx.map((_, i) => i));
});

test('mw caps: BvB post-draw is not a global post-draw; open-jam is read from the first-in (root) actions', () => {
  const f = fixture('sixmax_deuce_3max_cash_100bb.json');
  const c = capsOf('sixmax_deuce_3max_cash_100bb.json', f)!;
  assert.equal(c.postDraw, false, 'post_draw with limp.post_draw_bvb is the blind-vs-blind subgame only');
  assert.equal(c.postDrawBvb, true);
  assert.equal(c.openJam, false);
  const jam = structuredClone(f);
  jam.tree[jam.tree_root].actions.push({ kind: 'allin', size_bb: 25, to: '14' });
  assert.equal(capsOf('sixmax_deuce_3max_cash_25bb.json', jam)!.openJam, true);
});

test('mw certificates: mc_br is not a certificate through post-draw subgames (badge, per-seat ε)', () => {
  const sol = { family: 'mw' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, seats: 3 };
  const f = fixture('sixmax_deuce_3max_cash_100bb.json');
  const by = Object.fromEntries(certificatesFor(sol, f).map((c) => [c.id, c]));
  assert.match(by['mc-br'].tooltip ?? '', /clairvoyant/);
  assert.match(by['mc-br'].tooltip ?? '', /biased high by several bb/);
  assert.doesNotMatch(by['mc-br'].tooltip ?? '', /indicat|few deals/);
  assert.match(by['mc-br'].qualifier ?? '', /not a certificate/);
  assert.match(by['eps-SB'].tooltip ?? '', /Not a certificate in this file: through the post-draw betting round/);
  const plain = Object.fromEntries(certificatesFor(sol, { ...f, post_draw: false, limp: { sb_complete: false, post_draw_bvb: false } }).map((c) => [c.id, c]));
  assert.doesNotMatch(plain['eps-SB'].tooltip ?? '', /certificate/);
  assert.equal(plain['mc-br'].qualifier, 'max over seats');
});
