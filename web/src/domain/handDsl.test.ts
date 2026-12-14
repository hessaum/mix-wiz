// handDsl (SPEC §7.1, WP8): grammar, weights, macros, comparisons vs brute force, percent bands, errors with carets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  parseHandDsl, countHandDsl, compileHandDsl, dslHandWeight, dslClassCounts, formatClassRange, appendClassTerm,
  dslPercentWeights, dslExamples, expandUserMacros, DSL_MACROS, type DslRange, type DslEnv,
} from './handDsl.ts';
import type { GameSlug } from '../contracts/ids.ts';
import { colex5 } from './colex.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const RANGES = path.join(here, '..', '..', 'public', 'ranges');

const DEUCE = ['pat7', 'pat8', 'pat9', 'pat10', 'draw1_7', 'draw1_8', 'draw1_9', 'draw1_10', 'draw2_strong', 'draw2_weak', 'draw3_plus']
  .map((slug) => ({ slug }));
const DEUCE_SHORT = ['P7', 'P8', 'P9', 'P10', '1→7', '1→8', '1→9', '1→10', '2S', '2W', '3+'];
const DEUCE_MAP = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ENV: DslEnv = { classes: DEUCE.map((c, i) => ({ ...c, short: DEUCE_SHORT[i] })) };

let deuceTable: Uint8Array | null = null;
function table(): Uint8Array {
  deuceTable ??= new Uint8Array(readFileSync(path.join(RANGES, 'deuce_humc_pre.bin')));
  return deuceTable;
}

function ast(text: string, game: GameSlug = 'deuce', env: DslEnv = ENV): DslRange {
  const r = parseHandDsl(text, game, env);
  assert.ok(r.ok, `parse ${text}: ${r.ok ? '' : `${r.error} @${r.at}`}`);
  return r.ast;
}
const count = (text: string, game: GameSlug = 'deuce', env: DslEnv = ENV): number => countHandDsl(ast(text, game, env), game).combos;

// ── brute-force helpers (independent of the module) ──
function forEachHand(cb: (ids: number[]) => void): void {
  const ids = [0, 0, 0, 0, 0];
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++)
    for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) { ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d; ids[4] = e; cb(ids); }
}
const rk = (id: number): number => (id >> 2) + 2;
const st = (id: number): number => id & 3;
/** Deuce-to-seven made low at or better than `spec` (high card first). */
function deuceLowAtMost(ids: number[], spec: number[]): boolean {
  const r = ids.map(rk).sort((x, y) => y - x);
  if (new Set(r).size !== 5) return false;
  if (ids.every((x) => st(x) === st(ids[0]))) return false;
  if (r[0] - r[4] === 4) return false; // straight (ace is high only in 2-7)
  for (let i = 0; i < spec.length; i++) { if (r[i] < spec[i]) return true; if (r[i] > spec[i]) return false; }
  return true;
}

test('union, intersection (& and :), subtraction', () => {
  assert.equal(count('75432'), 1024);
  assert.equal(count('75432 nf'), 1020);
  assert.equal(count('75432f'), 4);
  assert.equal(count('7543x'), 9 * 1024);
  assert.equal(count('7543x&75432'), 1024);
  assert.equal(count('7543x:75432'), 1024);
  assert.equal(count('7543x!75432'), 8 * 1024);
  assert.equal(count('75432,76432'), 2048);
  assert.equal(count('(75432,76432)!7643x nf'), 1024 + 4);
});

test('weights: item weight, max over union, min over intersection', () => {
  assert.equal(count('75432@0.5'), 512);
  assert.equal(count('75432@0.5,75432'), 1024);
  assert.equal(count('7543x@0.25&75432'), 256);
  assert.equal(count('(75432,76432)@0.5'), 1024);
  const bad = parseHandDsl('75432@1.5', 'deuce', ENV);
  assert.equal(bad.ok, false);
});

test('exact hands (spaced, glyphs, 10) and duplicates', () => {
  assert.equal(count('7s5d4c3h2s'), 1);
  assert.equal(count('7♠5♦4♣3♥2♠'), 1);
  assert.equal(count('7s 5d 4c 3h 2s'), 1);
  assert.equal(count('10s9d8c7h2s'), 1);
  assert.equal(count('7s5d4c3h2s,7s5d4c3h2s'), 1);
  const fn = compileHandDsl(ast('7s5d4c3h2s'));
  assert.equal(dslHandWeight(fn, ['2s', '3h', '4c', '5d', '7s']), 1);
  assert.equal(dslHandWeight(fn, ['2c', '3h', '4c', '5d', '7s']), 0);
  const dup = parseHandDsl('7s5d4c3h7s', 'deuce', ENV);
  assert.ok(!dup.ok && dup.at === 8);
});

test('macros: $wheel, $low8, $nopair, $rainbow, $pat8+, $smooth8', () => {
  assert.equal(count('$wheel'), 1020);
  assert.equal(count('$wheel', 'a5'), 1024);
  assert.equal(count('$nopair'), 1287 * 1024);
  let low8 = 0;
  forEachHand((ids) => { if (deuceLowAtMost(ids, [8])) low8++; });
  assert.equal(count('$low8'), low8);
  assert.equal(low8, 18 * 1020);
  // badugi: 4 different suits among 4 cards = 13^4
  assert.equal(countHandDsl(ast('$rainbow', 'badugi', {}), 'badugi').combos, 13 ** 4);
  assert.equal(countHandDsl(ast('$rainbow', 'badugi', {}), 'badugi').total, 270725);
  const pat = ast('$pat8+');
  const t = table();
  const counts = dslClassCounts(t, DEUCE_MAP, 11);
  assert.equal(countHandDsl(pat, 'deuce', { classCounts: counts }).combos, counts[0] + counts[1]);
  // smooth 8 = 8-6 or better minus 7-lows = the deuce .bin bucket 1 ("Pat 8 smooth", 5,100 hands)
  let smoothBucket = 0;
  for (let i = 0; i < t.length; i++) if (t[i] === 1) smoothBucket++;
  assert.equal(smoothBucket, 5100);
  assert.equal(count('$smooth8'), count('86-') - count('7-'));
  assert.equal(count('$smooth8'), smoothBucket);
  // and the smooth-8 hands are exactly that bucket
  const sm = compileHandDsl(ast('$smooth8'));
  let inBucket = 0;
  forEachHand((ids) => { if (dslHandWeight(sm, ids) > 0 && t[colex5(ids)] === 1) inBucket++; });
  assert.equal(inBucket, 5100);
  const hi = parseHandDsl('$low8', 'high', {});
  assert.ok(!hi.ok && /High has no low/.test(hi.error));
  const unknown = parseHandDsl('#pat8,$nope', 'deuce', ENV);
  assert.ok(!unknown.ok && unknown.at === 6);
  // user library macros
  assert.equal(count('$mine', 'deuce', { ...ENV, macros: { mine: '75432,76432' } }), 2048);
  assert.ok(DSL_MACROS.every((m) => m.describe.length > 0));
});

test('rank lists and spans', () => {
  // one card from 2–5, four unpaired others (any rank) ⇒ no-pair hands containing a 2–5
  assert.equal(count('[2-5]xxxx'), (1287 - 126) * 1024);
  assert.equal(count('[2,4,6,8,T]xxxx'), (1287 - 56) * 1024);
  // set slots may pair each other (x slots never pair): no-pair hands with two cards in 2–5, plus a 2–5 pair with three
  // unpaired others
  assert.equal(count('[2-5][2-5]xxx'), (1287 - 126 - 4 * 126) * 1024 + 4 * 6 * 220 * 64);
  // ace-low span in A-5
  assert.equal(count('[A-5]xxxx', 'a5', {}), (1287 - 56) * 1024); // A,2,3,4,5: five ranks
  assert.equal(count('86xxx nf'), count('86xxx') - 4 * count('86xxx f') / 4);
});

test('comparisons: 86-, <=86, ≤86, 7-, and a brute-force count over all 2,598,960 hands', () => {
  let brute = 0;
  forEachHand((ids) => { if (deuceLowAtMost(ids, [8, 6])) brute++; });
  assert.equal(count('86-'), brute);
  assert.equal(count('<=86'), brute);
  assert.equal(count('≤86'), brute);
  assert.equal(count('<= 86'), brute);
  // 7-low or better = the deuce .bin pat7 bucket (4,080 hands)
  assert.equal(count('7-'), 4080);
  // the same rule through the full enumeration path (an exact hand forces it)
  const full = countHandDsl(ast('86-,2c2d2h2s3c'), 'deuce', { classTable: table(), bucketMap: DEUCE_MAP, nClasses: 11 });
  assert.equal(full.combos, brute + 1);
  // a5: ace low, straights and flushes ignored
  assert.equal(count('5-', 'a5', {}), 1024);
  assert.equal(count('6-', 'a5', {}), 6 * 1024);
  const badOrder = parseHandDsl('68-', 'deuce', ENV);
  assert.equal(badOrder.ok, false);
});

test('high comparisons: >=TT and TT+', () => {
  let brute = 0;
  forEachHand((ids) => {
    const r = ids.map(rk);
    const c = new Map<number, number>();
    for (const x of r) c.set(x, (c.get(x) ?? 0) + 1);
    const counts = [...c.values()].sort((a, b) => b - a);
    const sorted = [...new Set(r)].sort((a, b) => b - a);
    const flush = ids.every((x) => st(x) === st(ids[0]));
    const straight = c.size === 5 && (sorted[0] - sorted[4] === 4 || (sorted[0] === 14 && sorted[1] === 5));
    const better = counts[0] >= 3 || (counts[0] === 2 && counts[1] === 2) || flush || straight;
    const pairRank = counts[0] === 2 && counts[1] !== 2 ? [...c.entries()].find(([, n]) => n === 2)![0] : 0;
    if (better || pairRank >= 10) brute++;
  });
  assert.equal(count('>=TT', 'high', {}), brute);
  assert.equal(count('TT+', 'high', {}), brute);
  assert.equal(count('≥TT', 'archie', {}), brute);
  const lowGame = parseHandDsl('TT+', 'deuce', ENV);
  assert.ok(!lowGame.ok && /High and Archie/.test(lowGame.error));
});

test('percent bands use the class ladder (top N% of dealt hands by class order)', () => {
  const counts = dslClassCounts(table(), DEUCE_MAP, 11);
  const total = counts.reduce((a, b) => a + b, 0);
  assert.equal(total, 2598960);
  const shares = counts.map((c) => c / total);
  const w = dslPercentWeights(0.1, 0.25, shares);
  const band = countHandDsl(ast('10%-25%'), 'deuce', { classCounts: counts });
  assert.ok(Math.abs(band.combos - 0.15 * total) < 1, `band ${band.combos}`);
  assert.ok(w[0] === 0 && w[w.length - 1] === 0);
  const top = countHandDsl(ast('10%'), 'deuce', { classCounts: counts });
  assert.ok(Math.abs(top.combos - 0.1 * total) < 1);
  const bad = parseHandDsl('25%-10%', 'deuce', ENV);
  assert.equal(bad.ok, false);
});

test('class terms: #slug, #SHORT, the copy string and exclusions (with the .bin table)', () => {
  const t = table();
  const counts = dslClassCounts(t, DEUCE_MAP, 11);
  assert.deepEqual(counts.slice(0, 3), [4080, 5100 + 9180, 15300 + 19380]);
  const env = { classTable: t, bucketMap: DEUCE_MAP, nClasses: 11 };
  const copy = countHandDsl(ast('#pat8@0.42,#pat9@0.88'), 'deuce', env);
  assert.ok(Math.abs(copy.combos - (0.42 * 14280 + 0.88 * 34680)) < 1e-6);
  assert.equal(countHandDsl(ast('#P8'), 'deuce', env).combos, 14280);
  // #pat8,#pat9!8s7d6c5h4s: the excluded hand is a straight (not a pat 8), so nothing is removed
  const ex = countHandDsl(ast('#pat8,#pat9!8s7d6c5h4s'), 'deuce', env);
  assert.equal(ex.combos, 14280 + 34680);
  assert.equal(ex.byGroup?.[1], 14280);
  // '!' binds to its term: removing a pat 8 hand from the #pat9 term changes nothing; from the group it removes one
  assert.equal(countHandDsl(ast('#pat8,#pat9!8s5d4c3h2s'), 'deuce', env).combos, 14280 + 34680);
  const ex2 = countHandDsl(ast('(#pat8,#pat9)!8s5d4c3h2s'), 'deuce', env);
  assert.equal(ex2.combos, 14280 + 34680 - 1);
  // a pure class union without the table uses class counts; with mixed terms it asks for the table
  assert.equal(countHandDsl(ast('#pat8'), 'deuce', { classCounts: counts }).combos, 14280);
  assert.equal(countHandDsl(ast('#pat8&$nopair'), 'deuce', { classCounts: counts }).needsTable, true);
  // dead cards
  const dead = countHandDsl(ast('75432'), 'deuce', { dead: [idOf('7s')] });
  assert.equal(dead.combos, 1024 - 256);
  assert.equal(dead.total, 2349060);
});

test('Alt-click exclusion removes the class from every term (with the .bin table)', () => {
  const t = table();
  const env = { classTable: t, bucketMap: DEUCE_MAP, nClasses: 11 };
  const counts = dslClassCounts(t, DEUCE_MAP, 11);
  const before = countHandDsl(ast('#pat8,#draw1_7'), 'deuce', env).combos;
  assert.equal(before, counts[1] + counts[4]);
  const after = countHandDsl(ast(appendClassTerm('#pat8,#draw1_7', 'pat8', true)), 'deuce', env).combos;
  assert.equal(after, counts[4]);
});

test('an unresolved class term matches nothing', () => {
  const r = parseHandDsl('#pat8', 'deuce', {});
  assert.ok(r.ok);
  const fn = compileHandDsl(r.ast);
  assert.equal(dslHandWeight(fn, ['Kc', 'Kd', 'Kh', 'Ks', '2c']), 0);
});

function idOf(c: string): number { return ('23456789TJQKA'.indexOf(c[0]) * 4) + 'cdhs'.indexOf(c[1]); }

test('errors carry a caret position', () => {
  const r1 = parseHandDsl('#pat99', 'deuce', ENV);
  assert.ok(!r1.ok && r1.at === 0 && /Unknown class/.test(r1.error));
  const r2 = parseHandDsl('#pat8,#pat99', 'deuce', ENV);
  assert.ok(!r2.ok && r2.at === 6);
  const r3 = parseHandDsl('7s5d4c', 'deuce', ENV);
  assert.ok(!r3.ok && r3.at === 0);
  const r4 = parseHandDsl('(#pat8', 'deuce', ENV);
  assert.ok(!r4.ok && r4.at === 6);
  const r5 = parseHandDsl('86', 'deuce', ENV);
  assert.ok(!r5.ok && /pattern needs 5/.test(r5.error));
  const r6 = parseHandDsl('#pat8,,', 'deuce', ENV);
  assert.ok(!r6.ok && r6.at === 6);
  const r7 = parseHandDsl('', 'deuce', ENV);
  assert.ok(!r7.ok);
  const r8 = parseHandDsl('#pat8 #pat9', 'deuce', ENV);
  assert.ok(!r8.ok && r8.at === 6);
});

test('helpers: copy string, append term, examples', () => {
  assert.equal(formatClassRange(DEUCE, [0, 0.4213, 0.88, 1, 0]), '#pat8@0.42,#pat9@0.88,#pat10');
  assert.equal(appendClassTerm('#pat8', 'pat9', false), '#pat8,#pat9');
  assert.equal(appendClassTerm('#pat8', 'pat9', true), '#pat8!#pat9');
  assert.equal(appendClassTerm('', 'pat9', false), '#pat9');
  assert.equal(appendClassTerm('#pat8,#draw1_7', 'pat8', true), '(#pat8,#draw1_7)!#pat8');
  assert.equal(appendClassTerm('(#pat8,#pat9),#draw1_7', 'pat9', true), '((#pat8,#pat9),#draw1_7)!#pat9');
  assert.equal(appendClassTerm('', 'pat9', true), '');
  assert.equal(expandUserMacros('$mine,#draw1_7', { mine: '#pat8,#pat9' }), '(#pat8,#pat9),#draw1_7');
  assert.equal(expandUserMacros('$a!$wheel', { a: '$b', b: '#pat8' }), '((#pat8))!$wheel');
  assert.equal(expandUserMacros('$pat8+', { pat8: 'x' }), '$pat8+');
  assert.equal(expandUserMacros('$nope', { mine: '#pat8' }), '$nope');
  for (const g of ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie', 'badugi'] as GameSlug[]) {
    for (const ex of dslExamples(g)) {
      const r = parseHandDsl(ex.text, g, g === 'deuce' ? ENV : {});
      assert.ok(r.ok, `${g} example ${ex.text}: ${r.ok ? '' : r.error}`);
    }
  }
});
