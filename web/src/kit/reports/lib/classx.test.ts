// Class across spots (§2.7 `classx`) generators against shipped files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDerive, fakeMwAdapter, readRanges } from './fakeAdapters.test.ts';
import { deuce100 } from './walk.test.ts';
import { classAcrossRows, rowSpaceOf } from './classx.ts';

const derive = fakeDerive(deuce100);

test('hu/full pat9: preflop, draw and no off-path spots', () => {
  const rows = classAcrossRows(deuce100, derive, 'pat9', { sol: deuce100.sol });
  assert.ok(rows.length > 5);
  assert.equal(rows[0].spot, 'LP first in');
  assert.equal(rows[0].street, 'pre');
  // LP draw after BB drew 2 (node 1854): Pat 100%, EV +3.80
  const lp = rows.find((r) => r.nodeId === '1854');
  assert.ok(lp, 'node 1854 listed');
  assert.match(lp.spot, /Single-raised · LP draw · vs BB D2/);
  assert.equal(lp.verdict, 'Always Pat');
  assert.ok(lp.ev != null && Math.abs(lp.ev - 3.80) < 0.01, `ev ${lp.ev}`);
  assert.deepEqual(lp.tokens, ['r', 'c', 'd2']);
  // BB never pats in a single-raised pot → the LP draw node after `r-c-p` is class B and omitted
  assert.ok(!rows.some((r) => r.tokens.join('-') === 'r-c-p'));
  // Reach = share of the class's own dealt hands that arrive (prior divided out): every dealt hand is first in at the root
  assert.ok(rows[0].reach != null && Math.abs(rows[0].reach - 1) < 1e-9, `root reach ${rows[0].reach}`);
  assert.ok(rows.every((r) => r.reach == null || (r.reach >= 0 && r.reach <= 1 + 1e-9)));
  // spot order is BFS order
  assert.deepEqual(rows.map((r) => r.order), rows.map((_, i) => i));
  // street filter
  assert.ok(classAcrossRows(deuce100, derive, 'pat9', { sol: deuce100.sol, street: 'draw1' }).every((r) => r.street === 'draw1'));
});

test('hu/full tier m0 lists first post-draw decisions only', () => {
  assert.equal(rowSpaceOf(deuce100, 'm0'), 'post');
  assert.equal(rowSpaceOf(deuce100, 'pat9'), 'pre');
  assert.equal(rowSpaceOf(deuce100, 'nope'), null);
  const rows = classAcrossRows(deuce100, derive, 'm0', { sol: deuce100.sol });
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.street === 'bet1'));
  const r1390 = rows.find((r) => r.nodeId === '1390');
  assert.ok(r1390);
  assert.match(r1390.spot, /Single-raised · BB first post-draw · BB D2 × LP Pat/);
});

test('mw: RFI per position, vs open and vs 3-bet rows', () => {
  const file = readRanges<Parameters<typeof fakeMwAdapter>[1]>('sixmax_deuce_6max_cash_100bb.json');
  const ad = fakeMwAdapter({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 }, file);
  const rows = classAcrossRows(ad, fakeDerive(ad), 'pat8', { sol: ad.sol });
  const rfi = rows.filter((r) => r.spotType === 'RFI');
  assert.deepEqual(rfi.map((r) => r.actor), ['UTG2', 'HJ', 'CO', 'BTN', 'SB']);
  const vsOpen = rows.filter((r) => r.spotType === 'vs open');
  assert.ok(vsOpen.some((r) => r.spot === 'BB vs CO open'));
  const bb = vsOpen.find((r) => r.spot === 'BB vs CO open');
  assert.ok(bb);
  assert.deepEqual(bb.mix.map((m) => m.key), ['3bet', 'call', 'fold']);
  assert.ok(Math.abs(bb.mix.reduce((s, m) => s + m.freq, 0) - 1) < 1e-3);
  assert.match(bb.verdict, /^Defend: /);
  assert.ok(rows.some((r) => r.spotType === 'vs 3-bet'));
  // UTG2 is the first seat with pat8 in its RFI rows: everyone dealt pat8 there reaches it
  const utg2 = rfi.find((r) => r.actor === 'UTG2');
  assert.ok(utg2?.reach != null && Math.abs(utg2.reach - 1) < 1e-9, `UTG2 reach ${utg2?.reach}`);
  assert.ok(rfi.every((r) => r.reach != null && r.reach <= 1 + 1e-9));
});

test('rc: LP draw rows take the per-matchup pat rate from the snow table; blocker rows for LP and BB', async () => {
  const { makeRcAdapter } = await import('../../../data/adapters/rc.ts');
  const { makeSnowReport } = await import('../../../data/adapters/snow.ts');
  const file = readRanges<Parameters<typeof makeRcAdapter>[0]>('humc_deuce_cash_100bb.json');
  const sol = { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 } as const;
  const ad = makeRcAdapter(file, { sol });
  const snow = makeSnowReport(file);
  const dr = fakeDerive(ad);
  const lpRows = (rows: ReturnType<typeof classAcrossRows>) => rows.filter((r) => /^Single-raised · LP draw · vs BB /.test(r.spot));
  // without the snow table every LP row carries the averaged draws.ip mix
  const plain = lpRows(classAcrossRows(ad, dr, 'pat9', { sol }));
  assert.ok(plain.length >= 3, `LP rows ${plain.length}`);
  assert.ok(plain.every((r) => Math.abs((r.mix.find((m) => m.key === 'pat')?.freq ?? 0) - 0.9561) < 1e-9));
  assert.ok(plain.every((r) => /averaged/.test(r.note ?? '')));
  const rows = classAcrossRows(ad, dr, 'pat9', { sol, snow, blockerTier: 3 });
  const want: Record<string, number> = { p: 0.9039, d1: 0.9939, d2: 0.985, d3: 0.8805 };
  const lp = lpRows(rows);
  assert.equal(lp.length, plain.length);
  for (const r of lp) {
    const t = r.tokens[r.tokens.length - 1];
    const pat = r.mix.find((m) => m.key === 'pat')?.freq;
    assert.ok(pat != null && Math.abs(pat - want[t]) < 1e-9, `${r.spot}: pat ${pat}`);
    assert.ok(Math.abs(r.mix.reduce((a, m) => a + m.freq, 0) - 1) < 1e-9, 'mix sums to 1');
    // the draw split keeps its proportions (draw1 : draw2 = 0.0318 : 0.0073)
    const d1 = r.mix.find((m) => m.key === 'd1')?.freq ?? 0;
    const d2 = r.mix.find((m) => m.key === 'd2')?.freq ?? 0;
    assert.ok(Math.abs(d1 / d2 - 0.0318 / 0.0073) < 1e-9);
    assert.match(r.note ?? '', /^pat rate vs BB (Pat|D[123]) from the real-card snow table/);
    assert.doesNotMatch(r.note ?? '', /averaged/);
  }
  // blocker tier rows: LP then BB, side by side, from ip_pat_by_blocker / oop_pat_by_blocker
  const ipBlk = rows.find((r) => r.key === 'snow-blk-3');
  const oopBlk = rows.find((r) => r.key === 'snow-oop-blk-3');
  assert.ok(ipBlk && oopBlk);
  assert.equal(ipBlk.spot, 'LP draw · pat rate with blocker tier 3');
  assert.equal(oopBlk.spot, 'BB draw · pat rate with blocker tier 3');
  assert.equal(oopBlk.order, ipBlk.order + 1);
  assert.ok(Math.abs(ipBlk.mix[0].freq - 0.9677) < 1e-9);
  assert.ok(Math.abs(oopBlk.mix[0].freq - 0.9866) < 1e-9);
  assert.equal(oopBlk.actor, 'BB');
  assert.deepEqual(oopBlk.tokens, ['r', 'c']);
  // no exact hand → no blocker rows
  assert.ok(!classAcrossRows(ad, dr, 'pat9', { sol, snow }).some((r) => r.spotType === 'Real cards'));
});

test('withPatShare: rescales the draw split, splits evenly when the mix had none, rejects bad input', async () => {
  const { withPatShare } = await import('./classx.ts');
  const mix = [{ key: 'pat', freq: 0.5 }, { key: 'd1', freq: 0.3 }, { key: 'd2', freq: 0.2 }];
  const r = withPatShare(mix, 0.8);
  assert.ok(r && !r.even);
  assert.deepEqual(r.mix.map((m) => +m.freq.toFixed(9)), [0.8, 0.12, 0.08]);
  const pure = withPatShare([{ key: 'pat', freq: 1 }, { key: 'd1', freq: 0 }, { key: 'd2', freq: 0 }], 0.9);
  assert.ok(pure?.even);
  assert.deepEqual(pure.mix.map((m) => +m.freq.toFixed(9)), [0.9, 0.05, 0.05]);
  assert.equal(withPatShare(mix, Number.NaN), null);
  assert.equal(withPatShare(mix, 1.5), null);
  assert.equal(withPatShare([{ key: 'd1', freq: 1 }], 0.5), null);
});
