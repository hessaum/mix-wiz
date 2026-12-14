// WP6: line filter (§2.10.1) and hand-line reconstruction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { HandRecord } from '../contracts/practice.ts';
import {
  formatLine, handLine, handLineSizes, sizeIndex, isLineFilterError, keyToToken, matchLineFilter, normalizeToken, parseLineFilter, sameToken, splitStreets,
  type LineFilter,
} from './lineFilter.ts';

const fixture = JSON.parse(readFileSync(new URL('../routes/review/fixtures/history.json', import.meta.url), 'utf8')) as { hands: HandRecord[] };

function lf(text: string): LineFilter {
  const f = parseLineFilter(text);
  if (isLineFilterError(f)) throw new Error(`${f.error} at ${f.at}`);
  return f;
}

test('normalizeToken', () => {
  assert.equal(normalizeToken('R2.50'), 'r2.5');
  assert.equal(normalizeToken('b75'), 'b75');
  assert.equal(normalizeToken('@co'), '@CO');
  assert.equal(normalizeToken('D2'), 'd2');
  assert.equal(normalizeToken('q'), null);
  assert.equal(normalizeToken('d4'), null);
});

test('splitStreets alternates betting and draw runs', () => {
  assert.deepEqual(splitStreets(['r', 'c', 'd2', 'p', 'x', 'b75', 'f']), [['r', 'c'], ['d2', 'p'], ['x', 'b75', 'f']]);
  assert.deepEqual(splitStreets(['c', 'x', 'd1', 'd2', 'x', 'x', 'p', 'p', 'b', 'c']), [['c', 'x'], ['d1', 'd2'], ['x', 'x'], ['p', 'p'], ['b', 'c']]);
  assert.deepEqual(splitStreets([]), []);
});

test('parse errors carry the offset of the bad token', () => {
  const e = parseLineFilter('r c | zz');
  assert.ok(isLineFilterError(e));
  if (isLineFilterError(e)) assert.equal(e.at, 6);
  const e2 = parseLineFilter('| d2');
  assert.ok(isLineFilterError(e2));
  assert.ok(!isLineFilterError(parseLineFilter('')));
  assert.ok(!isLineFilterError(parseLineFilter('r c |')));
});

test('size rules: sized ↔ unsized, nearest within 0.05', () => {
  assert.ok(sameToken('r2.5', 'r'));
  assert.ok(sameToken('r', 'r13'));
  assert.ok(sameToken('r6.6', 'r6.625'));
  assert.ok(!sameToken('r6.6', 'r10.75'));
  assert.ok(!sameToken('b75', 'r'));
  assert.ok(sameToken('b', 'b75'));
});

test('wildcards: * one token, a lone * the whole street, prefix globs', () => {
  const line = ['r', 'c', 'd2', 'p', 'x', 'b75', 'f'];
  assert.ok(matchLineFilter(lf('r c | d2 * | x b* *'), line));
  assert.ok(matchLineFilter(lf('r c | * | x b75 f'), line));
  assert.ok(matchLineFilter(lf('r-c | d2-p'), line));
  assert.ok(matchLineFilter(lf('* | d* p'), line));
  assert.ok(!matchLineFilter(lf('r c | d2 * | x x'), line));
  assert.ok(!matchLineFilter(lf('r c | d2'), line), 'a street pattern has an exact token count');
  assert.ok(!matchLineFilter(lf('l x'), line));
  assert.ok(matchLineFilter(lf('r c | d2 * | *'), ['r', 'c', 'd2', 'd1']), 'a lone * also matches a missing street');
  assert.ok(!matchLineFilter(lf('r c | d2 * | x'), ['r', 'c', 'd2', 'd1']));
  assert.ok(matchLineFilter(lf('@CO r3'), ['@CO', 'r3']));
  assert.ok(matchLineFilter(lf('@co r'), ['@CO', 'r3']));
});

test('keyToToken', () => {
  assert.equal(keyToToken('open'), 'r');
  assert.equal(keyToToken('raise:7.5', { sized: true }), 'r7.5');
  assert.equal(keyToToken('raise:7.5'), 'r');
  assert.equal(keyToToken('bet:75'), 'b75');
  assert.equal(keyToToken('bet:1', { fixedLimit: true }), 'b');
  assert.equal(keyToToken('allin'), 'a');
  assert.equal(keyToToken('pat'), 'p');
  assert.equal(keyToToken('d3'), 'd3');
});

test('fixture: "r2.5 c | d2 *" matches exactly the SRP hands where BB drew 2', () => {
  const f = lf('r2.5 c | d2 *');
  const hu = fixture.hands.filter((h) => h.sol.family === 'hu');
  let matched = 0;
  for (const h of hu) {
    const line = handLine(h);
    const streets = splitStreets(line);
    const srp = streets[0]?.length === 2 && streets[0][0] === 'r' && streets[0][1] === 'c';
    const bbDrew2 = streets[1]?.[0] === 'd2';
    assert.equal(matchLineFilter(f, line), srp && bbDrew2, `${h.id}: ${formatLine(line)}`);
    if (srp && bbDrew2) matched++;
  }
  assert.ok(matched >= 3, `expected several SRP / BB D2 hands in the fixture, got ${matched}`);
  // a limped pot or a 3-bet pot never matches
  assert.ok(!matchLineFilter(f, ['l', 'x', 'd2', 'p']));
  assert.ok(!matchLineFilter(f, ['r', 'r', 'c', 'd2', 'p']));
  assert.ok(!matchLineFilter(f, ['r', 'c', 'd3', 'p']));
});

test('handLine adds the implied opponent tail', () => {
  const h = fixture.hands.find((x) => x.sol.family === 'hu' && x.end.kind === 'fold' && x.decisions.length > 0 && x.decisions[x.decisions.length - 1].chosen !== 'fold');
  assert.ok(h);
  const line = handLine(h);
  assert.equal(line[line.length - 1], 'f');
  for (const d of h.decisions) assert.deepEqual(line.slice(0, d.tokens.length), d.tokens);
});

test('handLine closes a checked-through street at showdown (hero checked first, opponent checked behind)', () => {
  const xx = fixture.hands.filter((h) => h.sol.family === 'hu' && h.end.kind === 'showdown' && h.decisions.at(-1)?.chosen === 'check');
  assert.ok(xx.length >= 3);
  for (const h of xx) {
    const line = handLine(h);
    const last = splitStreets(line).at(-1)!;
    assert.deepEqual(last.slice(-2), ['x', 'x'], `${h.id}: ${formatLine(line)}`);
  }
  assert.ok(fixture.hands.some((h) => matchLineFilter(lf('r c | d2 d1 | x x'), handLine(h))));
});

test('a sized raise filter compares with the implied size of unsized hand tokens', () => {
  const idx = sizeIndex(fixture.hands);
  const srp = (f: string) => fixture.hands.filter((h) => { const line = handLine(h); return matchLineFilter(lf(f), line, handLineSizes(h, line, idx)); }).length;
  assert.ok(srp('r3 c | d2 *') >= 3);
  assert.equal(srp('r2.5 c | d2 *'), 0, 'every heads-up open in the fixture is to 3 (deuce cash 100, ADR-0020)');
  assert.equal(srp('r c | d2 *'), srp('r3 c | d2 *'), 'an unsized filter token matches every size');
  // a hand that recorded the open itself: "Open to 3"
  const own = fixture.hands.find((h) => h.sol.family === 'hu' && h.decisions[0]?.tokens.length === 0 && h.decisions[0].chosen === 'open')!;
  assert.equal(handLineSizes(own)[0], 3);
});
