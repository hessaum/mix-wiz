// catalog.ts (SPEC §7.1): coverage counts, snapping reasons, TD equivalence hash over the `streets` array.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildHuEntries, buildMwEntries, buildRcEntries, buildTdEntries, catalogFrom, fileFor, resolveSolution, staticTdGroup, tdStreetsHash } from './catalog.ts';
import type { GameSlug } from '../contracts/ids.ts';
import type { HuManifest } from './loaders.ts';

const RANGES = new URL('../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));
const MAN: Record<string, string> = { deuce: 'manifest.json', a5: 'a5_manifest.json', high: 'high_manifest.json', badeucy: 'badeucy_manifest.json', badacey: 'badacey_manifest.json', archie: 'archie_manifest.json' };

function realCatalog() {
  const mans: Partial<Record<GameSlug, HuManifest>> = {};
  for (const [g, f] of Object.entries(MAN)) mans[g as GameSlug] = raw(f);
  return catalogFrom({
    hu: buildHuEntries(mans, raw('fullhand_manifest.json').spots),
    mw: buildMwEntries(raw('sixmax_manifest.json').spots),
    rc: buildRcEntries(raw('humc_manifest.json').spots),
    td: buildTdEntries(raw('td_manifest.json').spots),
  });
}

test('coverage counts: 42 full, 72 rc, 36 td, 223 mw', () => {
  const cat = realCatalog();
  assert.equal(cat.list('hu', { src: 'full' }).length, 42);
  assert.equal(cat.list('rc').length, 72);
  assert.equal(cat.list('td').length, 36);
  assert.equal(cat.list('mw').length, 223);
  assert.equal(cat.games('td').join(','), 'deuce,a5,badugi');
  assert.ok(!cat.games('hu').includes('badugi'));
});

test('every catalog entry has its primary file on disk', () => {
  const cat = realCatalog();
  const files = new Set(readdirSync(RANGES));
  for (const f of ['hu', 'mw', 'rc', 'td'] as const) for (const e of cat.list(f)) assert.ok(files.has(e.file), e.file);
  assert.equal(fileFor({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }), 'fullhand_deuce_cash_100bb.json');
  assert.equal(fileFor({ family: 'hu', game: 'a5', fmt: 'mtt', depth: 20, src: 'pre' }), 'a5_mtt_20bb.json');
  assert.equal(fileFor({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 }), 'sixmax_deuce_6max_cash_100bb.json');
});

test('snapping: deuce 4-max cash → MTT; hu full 25 → pre; depth 125 → 150; badugi hu → deuce', () => {
  const cat = realCatalog();
  const a = resolveSolution(cat, { family: 'mw', game: 'deuce', fmt: 'cash', depth: 20, seats: 4 });
  assert.equal(a.sol.fmt, 'mtt');
  assert.ok(a.changes.some((c) => c.field === 'fmt' && /exists only for MTT/.test(c.reason)), JSON.stringify(a.changes));
  const b = resolveSolution(cat, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 25, src: 'full' });
  assert.equal(b.sol.src, 'pre');
  assert.equal(b.changes[0].field, 'src');
  assert.match(b.changes[0].reason, /^Full-hand tree exists only at Cash 50–200, MTT 50–100$/);
  const c = resolveSolution(cat, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 125, src: 'full' });
  assert.equal(c.sol.depth, 150);
  assert.equal(c.changes[0].reason, 'No 2-7 Cash 125bb; nearest is 150bb');
  const d = resolveSolution(cat, { family: 'hu', game: 'badugi', fmt: 'cash', depth: 100 });
  assert.equal(d.sol.game, 'deuce');
  assert.equal(d.changes[0].reason, 'Badugi is solved only for Triple Draw');
  const e = resolveSolution(cat, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100 });
  assert.equal(e.sol.src, 'full', 'D3 default without a change');
  assert.equal(e.changes.length, 0);
});

test('TD equivalence: hash over the streets array (cash 25–200 equal, MTT 20–100 equal, MTT 10 differs)', () => {
  for (const g of ['deuce', 'a5', 'badugi']) {
    const h = (fmt: string, d: number) => tdStreetsHash(raw(`td_${g}_${fmt}_${d}bb.json`));
    const cash = [25, 50, 100, 150, 200].map((d) => h('cash', d));
    assert.equal(new Set(cash).size, 1, `${g} cash`);
    const mtt = [20, 30, 40, 50, 75, 100].map((d) => h('mtt', d));
    assert.equal(new Set(mtt).size, 1, `${g} mtt`);
    assert.notEqual(h('mtt', 10), mtt[0], `${g} mtt 10`);
  }
  const f = raw('td_deuce_cash_100bb.json');
  assert.ok(Array.isArray(f.streets));
  assert.deepEqual(staticTdGroup({ family: 'td', game: 'deuce', fmt: 'mtt', depth: 10 }, [10, 20, 30]), [10]);
});

test('TD equivalence at runtime is verified by hash: none before the summaries load; the whole group after', async () => {
  const { ensureFamily, ensureTdEquivalence, getCatalog, resetCatalogForTests, tdEquivalentKeys, registerTdSummary } = await import('./catalog.ts');
  const { setBaseUrl, bytesHint, loadTd } = await import('./loaders.ts');
  setBaseUrl('/');
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const f = String(input).split('/ranges/')[1];
    const u = new URL(f, RANGES);
    try { return new Response(readFileSync(u, 'utf8'), { status: 200 }); } catch { return new Response('', { status: 404 }); }
  }) as typeof fetch;
  try {
    resetCatalogForTests();
    await ensureFamily('td');
    const cat = getCatalog();
    const k100 = 'td:deuce:cash:100';
    assert.equal(tdEquivalentKeys(k100, cat), null, 'unverified: no summary hashed yet');
    registerTdSummary({ family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, (await loadTd('deuce', 'cash', 100)).data);
    assert.equal(tdEquivalentKeys(k100, cat), null, 'one hash is not a verification');
    const eq = await ensureTdEquivalence({ family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, undefined, cat);
    assert.deepEqual(eq, ['td:deuce:cash:25', 'td:deuce:cash:50', 'td:deuce:cash:100', 'td:deuce:cash:150', 'td:deuce:cash:200']);
    assert.equal(await ensureTdEquivalence({ family: 'td', game: 'deuce', fmt: 'mtt', depth: 10 }, undefined, cat), null, 'MTT 10 stands alone');
    const e = cat.list('td', { game: 'deuce', fmt: 'cash', depth: 100 })[0];
    assert.equal(e.bytesHint, (bytesHint('td_deuce_cash_100bb.json') ?? NaN) + (bytesHint('tdwalk_deuce_cash_100bb.json') ?? NaN), 'td byte hint includes the walk tree');
  } finally { globalThis.fetch = orig; }
});
