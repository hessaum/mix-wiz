// WP0b: domain/classLayout.ts (SPEC §7.1): every layout key exists in the game's classes; impossible keys hidden.
// Fixtures are the shipped files under public/ranges (read with fs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classLayoutFor, hasGridLayout } from './classLayout.ts';
import { CLASS_CATALOG, SHORT, classShort } from './classes.ts';
import { POST_LABELS } from './postLabels.ts';
import type { GameSlug } from '../contracts/ids.ts';

const R = new URL('../../public/ranges/', import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(new URL(f, R), 'utf8'));
const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };
const HU: GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];
const quiet = { warn: false };

test('pre layouts fit every HU / mw / rc file of every game (no ladder fallback)', () => {
  for (const g of HU) {
    for (const f of [`${PREFIX[g]}cash_100bb.json`, `${PREFIX[g]}mtt_10bb.json`, `humc_${g}_cash_100bb.json`, `sixmax_${g}_6max_cash_100bb.json`]) {
      const keys = json(f).classes.map((c: { slug: string }) => c.slug);
      const l = classLayoutFor(g, 'pre', keys, quiet);
      assert.equal(l.kind, 'grid', `${f}`);
      assert.equal(l.cells.length, l.rows * l.cols);
      for (const c of l.cells) if (c != null) assert.ok(keys.includes(c), `${f}: ${c}`);
      for (const k of keys) assert.ok(l.cells.includes(k), `${f}: missing ${k}`);
    }
    assert.ok(hasGridLayout(g, 'pre'));
  }
  assert.deepEqual([classLayoutFor('deuce', 'pre', CLASS_CATALOG.deuce.map((c) => c.slug)).rows, classLayoutFor('deuce', 'pre', CLASS_CATALOG.deuce.map((c) => c.slug)).cols], [3, 4]);
  assert.deepEqual([classLayoutFor('a5', 'pre', CLASS_CATALOG.a5.map((c) => c.slug)).rows, classLayoutFor('a5', 'pre', CLASS_CATALOG.a5.map((c) => c.slug)).cols], [3, 5]);
  assert.deepEqual([classLayoutFor('high', 'pre', CLASS_CATALOG.high.map((c) => c.slug)).rows, classLayoutFor('high', 'pre', CLASS_CATALOG.high.map((c) => c.slug)).cols], [2, 6]);
});

test('post layouts fit the full-tree post classes (2×5, archie 3×5, split 5×4)', () => {
  const dims: Record<string, [number, number]> = { deuce: [2, 5], a5: [2, 5], high: [2, 5], archie: [3, 5], badeucy: [5, 4], badacey: [5, 4] };
  for (const g of HU) {
    const f = json(`fullhand_${g}_cash_100bb.json`);
    const keys = f.post_classes.map((c: { slug: string }) => c.slug);
    const l = classLayoutFor(g, 'post', keys, quiet);
    assert.equal(l.kind, 'grid', g);
    assert.deepEqual([l.rows, l.cols], dims[g], g);
    assert.equal(POST_LABELS[g]?.length, keys.length, `${g} post labels`);
  }
});

test('TD layouts: deuce/a5 grids, badugi ladders', () => {
  for (const g of ['deuce', 'a5'] as const) {
    const f = json(`tdwalk_${g}_cash_100bb.json`);
    assert.equal(classLayoutFor(g, 'pre', f.pre_classes.map((c: { slug: string }) => c.slug), quiet).kind, 'grid');
    assert.equal(classLayoutFor(g, 'post', f.post_classes.map((c: { slug: string }) => c.slug), quiet).kind, 'grid');
  }
  const b = json('tdwalk_badugi_cash_100bb.json');
  const pre = classLayoutFor('badugi', 'pre', b.pre_classes.map((c: { slug: string }) => c.slug), quiet);
  assert.equal(pre.kind, 'ladder');
  assert.equal(pre.rows, 7);
  assert.equal(classLayoutFor('badugi', 'post', b.post_classes.map((c: { slug: string }) => c.slug), quiet).rows, 9);
  assert.equal(POST_LABELS.badugi?.length, 9);
});

test('impossible keys are hidden; unknown keys fall back to the ladder', () => {
  const keys = CLASS_CATALOG.archie.map((c) => c.slug);
  const l = classLayoutFor('archie', 'pre', keys, { hide: ['pre1'] });
  assert.equal(l.kind, 'grid');
  assert.ok(!l.cells.includes('pre1'));
  assert.equal(l.cells[1], null);
  const bad = classLayoutFor('deuce', 'pre', ['pat7', 'pat8', 'weird'], quiet);
  assert.equal(bad.kind, 'ladder');
  assert.deepEqual(bad.cells, ['pat7', 'pat8', 'weird']);
});

test('short codes follow class order and stay ≤ 6 chars', () => {
  for (const g of Object.keys(CLASS_CATALOG) as GameSlug[]) {
    assert.equal(SHORT[g]?.length, CLASS_CATALOG[g].length, g);
    for (const c of CLASS_CATALOG[g]) assert.ok([...classShort(g, c.slug)].length <= 6, `${g} ${c.slug}`);
    const n = POST_LABELS[g]?.length ?? 0;
    for (let i = 0; i < n; i++) assert.ok([...classShort(g, `m${i}`)].length <= 6, `${g} m${i} ${classShort(g, `m${i}`)}`);
  }
  assert.equal(classShort('deuce', 'draw1_10'), '1→T');
  assert.equal(classShort('deuce', 'm3'), 'rgh 8');
  assert.equal(classShort('badeucy', 'm0'), '7L/B≤7');
});
