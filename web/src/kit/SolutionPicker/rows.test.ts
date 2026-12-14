import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureCatalog } from '../nav/__fixtures__/catalog.ts';
import { readFileSync } from 'node:fs';
import type { SolutionId } from '../../contracts/ids.ts';
import { certificatesFor } from '../../data/certificates.ts';
import { fileFor } from '../../data/catalog.ts';
import { pickerRows, sortRows } from './rows.ts';

const cat = fixtureCatalog();

test('hu rows: one per depth, full where it exists, pre otherwise with a note', () => {
  const rows = pickerRows(cat, { family: 'hu', game: 'deuce', fmt: 'cash', seats: 6, src: 'full' }, {});
  assert.deepEqual(rows.map((r) => r.depth).sort((a, b) => a - b), [25, 50, 100, 150, 200]);
  const r25 = rows.find((r) => r.depth === 25)!;
  assert.equal(r25.sol.src, 'pre');
  assert.match(r25.note ?? '', /no post-draw betting/);
  assert.equal(rows.find((r) => r.depth === 100)!.sol.src, 'full');
  assert.ok(rows.find((r) => r.depth === 100)!.caps.some((c) => c.glyph === 'F'));
});

test('default sort is depth descending; certificates fill once seen', () => {
  const seen = { 'hu:deuce:cash:100:full': [{ id: 'x', label: 'Exploitability', value: '0.39 mbb', tooltip: '', scope: 'solution' as const }] };
  const rows = sortRows(pickerRows(cat, { family: 'hu', game: 'deuce', fmt: 'cash', seats: 6, src: 'full' }, seen), 'depth', 'desc');
  assert.deepEqual(rows.map((r) => r.depth), [200, 150, 100, 50, 25]);
  assert.equal(rows[2].cert?.value, '0.39 mbb');
  assert.equal(rows[0].cert, null);
});

test('mw rows follow seats and format', () => {
  const rows = pickerRows(cat, { family: 'mw', game: 'deuce', fmt: 'mtt', seats: 4, src: 'full' }, {});
  assert.deepEqual(rows.map((r) => r.depth).sort((a, b) => a - b), [20, 30, 50]);
  assert.equal(rows[0].source, '4-max tree');
});

test('certificates from the generated index fill every row before any file loads; a loaded file wins', () => {
  const idx = JSON.parse(readFileSync(new URL('../../data/generated/certs.json', import.meta.url), 'utf8')) as Record<string, Record<string, number>>;
  const indexed = (sol: SolutionId) => (idx[fileFor(sol)] ? certificatesFor(sol, idx[fileFor(sol)]) : null);
  const f = { family: 'hu' as const, game: 'deuce' as const, fmt: 'cash' as const, seats: 6, src: 'full' as const };
  const rows = pickerRows(cat, f, {}, indexed);
  assert.ok(rows.every((r) => r.cert != null), rows.filter((r) => !r.cert).map((r) => r.key).join(', '));
  assert.equal(rows.find((r) => r.depth === 100)!.cert!.value, '0.14 mbb');
  const seen = { 'hu:deuce:cash:100:full': [{ id: 'x', label: 'Exploitability', value: 'loaded', tooltip: '', scope: 'solution' as const }] };
  assert.equal(pickerRows(cat, f, seen, indexed).find((r) => r.depth === 100)!.cert!.value, 'loaded');
  const mw = pickerRows(cat, { family: 'mw', game: 'deuce', fmt: 'cash', seats: 6, src: 'full' }, {}, indexed).find((r) => r.depth === 100);
  if (mw) assert.match(mw.cert!.label, /Real-game exploitability/);
});
