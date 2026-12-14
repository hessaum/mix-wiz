// Positions report numbers against the shipped tree (deuce 6-max cash 100, ADR-0021 in-band opens: CO raise 2 4.4% / raise 2.3 16.5% / fold 79.1%).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeMwAdapter, readRanges } from './fakeAdapters.test.ts';
import { defendOf, flatMix, openSizingKey, positionsFromTree, sizeColumns, vs3betRows, vsKey, vsOpenMatrix, type FlatTableLike } from './positions.ts';
import type { ActionView } from '../../../contracts/node.ts';

type Mw = Parameters<typeof fakeMwAdapter>[1] & { rfi: Record<string, Record<string, Record<string, number>>>; vs_open: Record<string, Record<string, Record<string, number>>>; vs_3bet: Record<string, Record<string, Record<string, number>>> };
const file = readRanges<Mw>('sixmax_deuce_6max_cash_100bb.json');
const ad = fakeMwAdapter({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 }, file);
const pct = (v: number | null) => Math.round((v ?? NaN) * 1000) / 10;

test('positions come from the tree in table order with the shipped CO mix', () => {
  const rows = positionsFromTree(ad);
  assert.deepEqual(rows.map((r) => r.pos), ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB']);
  const co = rows[2];
  assert.equal(co.status, 'node');
  const r2 = co.sizes.find((s) => s.sizeBb === 2);
  const r23 = co.sizes.find((s) => s.sizeBb === 2.3);
  assert.equal(pct(r2?.freq ?? null), 4.4);
  assert.equal(pct(r23?.freq ?? null), 16.5);
  assert.equal(pct(co.fold), 79.1);
  assert.equal(co.dominant, 'Raise 2.3bb');
  assert.equal(co.limp, 0, 'only the SB may complete (cash, ADR-0021)');
  assert.ok(Math.abs((co.open ?? 0) + (co.fold ?? 0) - 1) < 2e-3);
  // the all-fold line ends before the BB acts: no first-in decision
  assert.equal(rows[5].nodeId, null);
  assert.equal(rows[5].status, 'walk');
  // the CO node is reached by two folds
  assert.deepEqual(co.path.map((s) => s.token), ['f', 'f']);
  // BTN raise 2.3 23.4%; SB raise 2.3 18.2% / raise 2 16.7% / complete 36.6%, so open + limp + fold = 1
  assert.ok(Math.abs(pct(rows[3].sizes.find((s) => s.sizeBb === 2.3)?.freq ?? null) - 23.4) <= 0.1);
  const sb = rows[4];
  assert.ok(Math.abs(pct(sb.sizes.find((s) => s.sizeBb === 2.3)?.freq ?? null) - 18.2) <= 0.15);
  assert.equal(pct(sb.limp), 36.6);
  assert.ok(Math.abs((sb.open ?? 0) + (sb.limp ?? 0) + (sb.fold ?? 0) - 1) < 2e-3);
});

test('size columns are a union ordered largest first', () => {
  const cols = sizeColumns(positionsFromTree(ad));
  assert.deepEqual(cols.map((c) => c.label), ['Raise 3bb', 'Raise 2.7bb', 'Raise 2.5bb', 'Raise 2.3bb', 'Raise 2bb'], 'per-seat in-band opens: UTG2 3 / 2.5, HJ 2.7 / 2.3, later seats 2.3 / 2');
});

const act = (key: string, family: ActionView['family']): ActionView => ({ key, token: key, label: key, short: key, family, level: 0, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null } });
function flat(key: string, table: Record<string, Record<string, number>>, classes: string[]): FlatTableLike {
  const names = Object.keys(table[classes[0]]);
  const fam = (k: string): ActionView['family'] => (k === 'fold' ? 'fold' : k === 'call' ? 'passive' : 'aggressive');
  return { key, opener: null, hero: key.split('_v_')[1] ?? key, actions: names.map((n) => act(n, fam(n))), rows: classes.map((k) => ({ key: k })), strategy: classes.map((c) => names.map((n) => table[c][n] ?? 0)) };
}

test('vs open matrix follows positions order and is prior-weighted', () => {
  const classes = file.classes.map((c) => c.slug);
  const prior = (k: string) => file.class_weights[k] ?? 0;
  // the JSON keys are alphabetical (gotcha 31): BTN_v_BB first
  assert.equal(Object.keys(file.vs_open)[0], 'BTN_v_BB');
  const tables = Object.entries(file.vs_open).map(([k, t]) => flat(k, t, classes));
  const m = vsOpenMatrix(tables, file.positions, prior);
  assert.deepEqual(m.openers, ['UTG2', 'HJ', 'CO', 'BTN', 'SB']);
  assert.equal(m.heroes[m.heroes.length - 1], 'BB');
  const c = m.cells.CO_v_BTN;
  assert.ok(c);
  assert.ok(Math.abs(c.threeBet + c.call + c.fold - 1) < 5e-3);
  const direct = flatMix(tables.find((t) => t.key === 'CO_v_BTN') as FlatTableLike, prior);
  assert.ok(Math.abs(direct.reduce((s, v) => s + v, 0) - 1) < 5e-3);
});

test('vs 3-bet rows are BB-only and weighted by the opener RFI', () => {
  const classes = file.classes.map((c) => c.slug);
  const prior = (k: string) => file.class_weights[k] ?? 0;
  const rfi = Object.entries(file.rfi).map(([pos, t]) => ({ ...flat(pos, t, classes), hero: pos }));
  const rows = vs3betRows(Object.entries(file.vs_3bet).map(([k, t]) => flat(k, t, classes)), rfi, file.positions, prior);
  assert.deepEqual(rows.map((r) => r.opener), ['UTG2', 'HJ', 'CO', 'BTN', 'SB']);
  assert.ok(rows.every((r) => r.threeBettor === 'BB'));
  const co = rows.find((r) => r.opener === 'CO');
  assert.ok(co && co.reach > 0.1 && co.reach < 0.4, `CO open reach ${co?.reach}`);
});

test('helpers', () => {
  assert.deepEqual(vsKey('vs_open:CO_v_BTN'), ['CO', 'BTN']);
  assert.equal(vsKey('rfi'), null);
  assert.equal(openSizingKey('cash', 6, 100), 'cash_6max_100bb');
  const d = defendOf([act('3bet', 'aggressive'), act('call', 'passive'), act('fold', 'fold')], [0.2, 0.5, 0.3]);
  assert.equal(d.verdict, 'call');
});
