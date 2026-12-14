// Report params (§2.7): parse, canonical patching, kind support / defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultKindFor, fmtsOf, kindSupport, parseReportParams, parseFilter, patchParams, serializeFilter, solutionForKind } from './params.ts';

test('parse report params with defaults', () => {
  const p = parseReportParams({ a: 'hu:deuce:cash:100:pre', n: 'r', fmtset: 'both', w: 'c', hl: 'bg', sort: 'reach.desc', f: 'pot:r.c,l.x;street:draw1' });
  assert.deepEqual(p.a, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' });
  assert.deepEqual(p.line, ['r']);
  assert.equal(p.fmtset, 'both');
  assert.equal(p.view, 'chart');
  assert.equal(p.hl, 'bg');
  assert.deepEqual(p.sort, { key: 'reach', dir: 'desc' });
  assert.deepEqual(p.filter, { pot: ['r.c', 'l.x'], street: ['draw1'] });
  assert.equal(p.metric, 's');
  assert.equal(p.ag, 'all');
  assert.equal(parseReportParams({ hl: 'nope', ag: 'zzz' }).hl, 'none');
});

test('patch params: defaults drop keys, canonical order, unknown keys kept last', () => {
  const raw = { zz: '1', a: 'hu:deuce:cash:100:full' };
  const next = patchParams(raw, { view: 'chart', hl: 'text', ag: 'all', sort: { key: 'pot', dir: 'asc' } });
  assert.deepEqual(Object.keys(next), ['a', 'hl', 'sort', 'w', 'zz']);
  assert.equal(next.w, 'c');
  const back = patchParams(next, { view: 'table', hl: 'none', sort: null });
  assert.deepEqual(back, { a: 'hu:deuce:cash:100:full', zz: '1' });
  assert.equal(patchParams({}, { a: { family: 'mw', game: 'a5', fmt: 'cash', depth: 100, seats: 6 } }).a, 'mw:a5:cash:100:6');
});

test('patch params: undefined keeps the value, null removes it (frame onChange forwards every control)', () => {
  const raw = { a: 'hu:deuce:cash:100:full', by: 'matchup', sort: 'reach.desc', x: 'r.c' };
  const next = patchParams(raw, { metric: undefined, by: undefined, hl: undefined, view: 'chart', sort: undefined, expanded: undefined, act: undefined, row: undefined });
  assert.deepEqual(next, { a: 'hu:deuce:cash:100:full', by: 'matchup', sort: 'reach.desc', w: 'c', x: 'r.c' });
  assert.deepEqual(patchParams(raw, { by: null, sort: null, expanded: null }), { a: 'hu:deuce:cash:100:full' });
});

test('filter round trip', () => {
  const f = { pot: ['a', 'b'], kind: ['made'] };
  assert.deepEqual(parseFilter(serializeFilter(f) ?? ''), f);
  assert.equal(serializeFilter({ pot: [] }), null);
});

test('fmt sets and kind support', () => {
  assert.deepEqual(fmtsOf('cash'), ['cash']);
  assert.deepEqual(fmtsOf(null), ['cash', 'mtt']);
  assert.equal(kindSupport('pots', { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }), true);
  assert.match(String(kindSupport('pots', { family: 'hu', game: 'deuce', fmt: 'cash', depth: 25, src: 'pre' })), /full-hand tree/);
  assert.match(String(kindSupport('positions', { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100 })), /Multiway/);
  assert.equal(defaultKindFor({ family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }), 'streets');
  assert.deepEqual(solutionForKind('positions', { family: 'hu', game: 'a5', fmt: 'mtt', depth: 50, src: 'full' }), { family: 'mw', game: 'a5', fmt: 'mtt', depth: 50, seats: 6 });
});

test('params: the game report default solution is the full-hand tree (selector and report agree, node EV shown)', () => {
  assert.deepEqual(solutionForKind('game', null), { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' });
});
