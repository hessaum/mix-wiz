// purify.ts + loader application (SPEC §7.1): certified unchanged; legacy renormalized; mw tree untouched, flat purified.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { PURIFY_THRESHOLD, isLegacy, purifyArr, purifyRow } from './purify.ts';
import { loadFullHand, loadSixMax, loadSpot, loadTd, loadTdWalk, setBaseUrl } from './loaders.ts';
import { clearMemoryCaches } from './cache.ts';

const RANGES = new URL('../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));

function diskFetch(overrides: Record<string, unknown> = {}) {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const name = String(input).split('/ranges/')[1];
    if (name in overrides) return new Response(JSON.stringify(overrides[name]), { status: 200 });
    const u = new URL(name, RANGES);
    if (!existsSync(u)) return new Response('nope', { status: 404 });
    return new Response(readFileSync(u, 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return () => { globalThis.fetch = orig; };
}

// a kept entry of exactly 0.001 can land a hair below it after renormalization (row sums of 1.0001 in the data)
const tiny = (v: number) => v > 0 && v < PURIFY_THRESHOLD * 0.99;

test('purifyRow / purifyArr: snap below 0.001 to 0 and renormalize; empty rows unchanged', () => {
  assert.deepEqual(purifyRow({ a: 0.0005, b: 0.4995, c: 0.5 }), { a: 0, b: 0.4995 / 0.9995, c: 0.5 / 0.9995 });
  assert.deepEqual(purifyArr([0, 0, 0]), [0, 0, 0]);
  const r = purifyArr([0.0009, 0.3, 0.6991]);
  assert.equal(r[0], 0);
  assert.ok(Math.abs(r[1] + r[2] - 1) < 1e-12);
  assert.equal(isLegacy({}), true);
  assert.equal(isLegacy({ purified_exploitability_mbb: 0.39 }), false);
});

test('certified files are loaded unchanged (RangeFile, full tree)', async () => {
  setBaseUrl('/'); clearMemoryCaches();
  const restore = diskFetch();
  try {
    const spot = await loadSpot('deuce', 'cash', 100);
    assert.deepEqual(spot.data, raw('cash_100bb.json'));
    const full = await loadFullHand('deuce', 'cash', 100);
    assert.equal(isLegacy(full.data), false);
    const r = raw('fullhand_deuce_cash_100bb.json');
    let tinyCells = 0;
    for (const n of Object.values(full.data.nodes)) for (const row of n.strategy) for (const v of row) if (tiny(v)) tinyCells++;
    assert.equal(tinyCells, 3, 'the three stored sub-threshold cells of the certified tree are kept');
    assert.deepEqual(full.data.nodes[String(r.root)], r.nodes[String(r.root)]);
  } finally { restore(); clearMemoryCaches(); }
});

test('legacy TD walk and summary are purified (no cell in (0, 0.001); rows renormalized)', async () => {
  setBaseUrl('/'); clearMemoryCaches();
  const restore = diskFetch();
  try {
    const before = raw('tdwalk_deuce_cash_100bb.json');
    let tinyBefore = 0;
    for (const n of Object.values(before.nodes) as { strategy: number[][] }[]) for (const row of n.strategy) for (const v of row) if (tiny(v)) tinyBefore++;
    assert.ok(tinyBefore > 1000);
    const walk = await loadTdWalk('deuce', 'cash', 100);
    let dust = 0;
    for (const n of Object.values(walk.data.nodes)) for (const row of n.strategy) {
      if (!row.some((v) => v >= PURIFY_THRESHOLD)) { dust++; continue; } // all-dust rows (class not in range) stay as-is: off at ROW_ON
      assert.ok(!row.some(tiny), JSON.stringify(row));
      assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-6);
    }
    assert.ok(dust > 0);
    const td = await loadTd('deuce', 'cash', 100);
    for (const s of td.data.streets) for (const row of Object.values(s.rows)) assert.ok(!Object.values(row).some(tiny));
  } finally { restore(); clearMemoryCaches(); }
});

test('multiway: tree rows untouched, flat tables purified (legacy file)', async () => {
  setBaseUrl('/'); clearMemoryCaches();
  const fake = {
    format: 'cash', depth_bb: 100, seats: 3, max_in: 3, iterations: 1, positions: ['BTN', 'SB', 'BB'], classes: [{ slug: 'pat7', label: 'Pat 7' }], post_classes: [], post_draw: false,
    class_weights: { pat7: 1 }, rfi: { BTN: { pat7: { fold: 0.0004, open: 0.9996 } } }, vs_open: { BTN_v_BB: { pat7: { fold: 0.0002, call: 0.5, '3bet': 0.4998 } } }, vs_3bet: {},
    tree: { '1': { seat: 0, bet_to: 1, actions: [{ kind: 'fold', size_bb: 0 }, { kind: 'raise', size_bb: 2 }], strategy: [[0.0004, 0.9996]] } },
    tree_root: '1', preflop_infosets: 1, nash_gap_bb: 0.1, mc_br_bb: 0.1, mc_br_by_seat: [0.1, 0.1, 0.1], note: '',
  };
  const restore = diskFetch({ 'sixmax_deuce_3max_cash_100bb.json': fake });
  try {
    const r = await loadSixMax('deuce_3max_cash_100bb');
    assert.equal(r.data.game, 'deuce', 'game derived from the key');
    assert.deepEqual(r.data.tree['1'].strategy, [[0.0004, 0.9996]], 'tree untouched');
    assert.deepEqual(r.data.rfi.BTN.pat7, { fold: 0, open: 1 });
    assert.equal(r.data.vs_open.BTN_v_BB.pat7.fold, 0);
  } finally { restore(); clearMemoryCaches(); }
});
