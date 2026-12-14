// Memory store: the one-time move of the old ds/Split Study widths (`mixwiz.split.study.*`) into `memory.panels`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MEMORY, LEGACY_SPLIT_PREFIX, MEMORY_KEY, loadMemory, migrateSplitWidths } from './memory.ts';
import type { KV } from './store.ts';

/** A Storage-like map with key enumeration. */
function storage(init: Record<string, string>): KV & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
  };
}

test('migrateSplitWidths moves mixwiz.split.study.* into memory.panels once and removes the old keys', () => {
  const kv = storage({
    [`${LEGACY_SPLIT_PREFIX}split.M`]: '[0.5,0.25,0.25]',
    [`${LEGACY_SPLIT_PREFIX}focus.S`]: '[3,1]',            // weights are normalised to fractions
    [`${LEGACY_SPLIT_PREFIX}md`]: '"junk"',                // unreadable: dropped
    'mixwiz.split.lab.x': '[0.5,0.5]',                     // not Study: untouched
  });
  const m0 = { ...DEFAULT_MEMORY, panels: {} };
  const m = migrateSplitWidths(kv, m0);
  assert.deepEqual(m.panels, { 'study.split.M': [0.5, 0.25, 0.25], 'study.focus.S': [0.75, 0.25] });
  assert.deepEqual([...kv.data.keys()], ['mixwiz.split.lab.x']);
  // second run: nothing left to move, same object back
  assert.equal(migrateSplitWidths(kv, m), m);
});

test('migrateSplitWidths: a width already in memory wins; storage without enumeration is left alone', () => {
  const kv = storage({ [`${LEGACY_SPLIT_PREFIX}split.M`]: '[0.5,0.25,0.25]' });
  const m0 = { ...DEFAULT_MEMORY, panels: { 'study.split.M': [0.6, 0.2, 0.2] } };
  const m = migrateSplitWidths(kv, m0);
  assert.equal(m, m0);
  assert.equal(kv.data.size, 0, 'the old key is still removed');
  const plain: KV = { getItem: () => '[0.5,0.5]', setItem: () => {}, removeItem: () => {} };
  assert.equal(migrateSplitWidths(plain, m0), m0);
  assert.equal(migrateSplitWidths(null, m0), m0);
});

test('loadMemory applies the migration and persists it', () => {
  const kv = storage({
    [MEMORY_KEY]: JSON.stringify({ game: 'badugi', panels: { 'study.md': [0.7, 0.3] } }),
    [`${LEGACY_SPLIT_PREFIX}split-m.L`]: '[0.2,0.2,0.6]',
  });
  const m = loadMemory(kv);
  assert.equal(m.game, 'badugi');
  assert.deepEqual(m.panels, { 'study.md': [0.7, 0.3], 'study.split-m.L': [0.2, 0.2, 0.6] });
  assert.deepEqual(JSON.parse(kv.data.get(MEMORY_KEY)!).panels, m.panels);
  assert.equal(kv.data.has(`${LEGACY_SPLIT_PREFIX}split-m.L`), false);
});
