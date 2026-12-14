// Omnibox providers (SPEC §2.1): hand, class and spot results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import type { Route } from '../../contracts/route.ts';
import { searchHands } from './hand.ts';
import { searchClasses } from './class.ts';
import { encodeDead, ensureSpotIndex, mwSpots, searchSpots, spotPhrases } from './spot.ts';
import { makeMwAdapter } from '../adapters/mw.ts';
import { makeTdWalkAdapter } from '../adapters/tdWalk.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import { solutionKey } from '../../domain/games.ts';
import { ensureFamily } from '../catalog.ts';
import { setBaseUrl } from '../loaders.ts';
import { capsOf } from '../fileCaps.ts';

const home: Route = { area: 'home' };
const study: Route = { area: 'study', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, q: { line: [], tab: 'strategy', view: 's', mode: null, scale: null } };

test('hand: 5 cards → hand report outside Study, pin inside Study; badugi takes 4', () => {
  const [r] = searchHands('8s7d4h3s2c', { route: home, game: 'deuce' });
  assert.match(r.title, /^8♠7♦4♥3♠2♣ — 2-7: Pat 8/);
  assert.deepEqual(r.to, { area: 'hand', game: 'deuce', cards: '8s7d4h3s2c' });
  const [s] = searchHands('2c 3s 4h 7d 8s', { route: study, game: 'deuce' });
  assert.equal(s.to?.area, 'study');
  assert.equal(s.to?.area === 'study' && s.to.q.pinnedHand, '8s7d4h3s2c');
  assert.equal(searchHands('8s7d4h', { route: home, game: 'deuce' }).length, 0);
  assert.equal(searchHands('As2d3h4c', { route: home, game: 'badugi' }).length, 1);
});

test('class: "pat 8", "1→7", short codes', () => {
  assert.equal(searchClasses('pat 8', { route: home, game: 'deuce' })[0].id, 'class:deuce:pat8');
  assert.equal(searchClasses('1→7', { route: home, game: 'deuce' })[0].id, 'class:deuce:draw1_7');
  assert.equal(searchClasses('draw2 strong', { route: home, game: 'deuce' })[0].id, 'class:deuce:draw2_strong');
  const r = searchClasses('pat 8', { route: study, game: 'deuce' })[0];
  assert.equal(r.to?.area === 'study' && r.to.q.pinnedRow, 'pat8');
});

test('spot: fuzzy phrases from the loaded catalogs', async () => {
  setBaseUrl('/');
  const RANGES = new URL('../../../public/ranges/', import.meta.url);
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input).split('/ranges/')[1], RANGES);
    return existsSync(u) ? new Response(readFileSync(u, 'utf8'), { status: 200 }) : new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    await Promise.all([ensureFamily('hu'), ensureFamily('mw'), ensureFamily('td'), ensureFamily('rc'), ensureSpotIndex()]);
    // the three §2.1 example queries
    for (const q of ['BB vs open 2-7 cash 100', 'SB vs BTN 3-bet 6-max a5 mtt 30', 'TD badugi draw 1 BB']) assert.ok(searchSpots(q, { route: home, game: 'deuce' }).length > 0, q);
    const tb = searchSpots('SB vs BTN 3-bet 6-max a5 mtt 30', { route: home, game: 'deuce' });
    assert.ok(tb.every((r) => r.to?.area === 'study' && r.to.sol.family === 'mw' && r.to.sol.game === 'a5' && r.to.sol.depth === 30));
    assert.deepEqual(tb[0].to?.area === 'study' && tb[0].to.q.line, ['@BTN', 'r2.2', '@SB', 'r5.5'], 'BTN opens 2.2 / 2 (in-band, larger first); the SB 3-bet is 2.5× the open');
    // ranking: seat order within a spot type; sized multiway raise tokens
    const six = searchSpots('6max cash 100', { route: home, game: 'deuce' });
    assert.deepEqual(six.slice(0, 5).map((r) => r.title.split(' · ')[0]), ['UTG2 open', 'HJ open', 'CO open', 'BTN open', 'SB open']);
    const co = searchSpots('CO vs HJ open 6-max cash 100', { route: home, game: 'deuce' });
    assert.deepEqual(co.slice(0, 2).map((r) => r.to?.area === 'study' && r.to.q.line.join('-')), ['@HJ-r2.7-@CO', '@HJ-r2.3-@CO'], 'HJ opens 2.7 / 2.3 at deuce 6-max cash 100');
    // every generated line resolves (ok, to a live decision) in its solution
    const RANGES_DIR = new URL('../../../public/ranges/', import.meta.url);
    const adapters = new Map<string, TreeAdapter>();
    const adapterOf = (sol: SolutionId): TreeAdapter | null => {
      if (sol.family !== 'mw' && sol.family !== 'td') return null;
      const k = solutionKey(sol);
      let ad = adapters.get(k);
      if (!ad) {
        ad = sol.family === 'mw'
          ? makeMwAdapter(JSON.parse(readFileSync(new URL(`sixmax_${sol.game}_${sol.seats}max_${sol.fmt}_${sol.depth}bb.json`, RANGES_DIR), 'utf8')), { sol })
          : makeTdWalkAdapter(JSON.parse(readFileSync(new URL(`tdwalk_${sol.game}_${sol.fmt}_${sol.depth}bb.json`, RANGES_DIR), 'utf8')), { sol, priors: null, priorsSource: 'none' });
        adapters.clear();
        adapters.set(k, ad);
      }
      return ad;
    };
    const live = (ad: TreeAdapter, line: string[]) => {
      const r = ad.resolve(line);
      const n = ad.node(r.nodeId);
      return r.status === 'ok' && !!n && n.kind !== 'terminal' && !n.notes.includes('all-actions-pruned');
    };
    const bad: string[] = [];
    let checked = 0;
    for (const g of ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie', 'badugi'] as GameSlug[]) {
      for (const p of spotPhrases(g)) {
        const ad = adapterOf(p.sol);
        if (!ad) continue;
        checked++;
        if (!live(ad, p.line)) bad.push(`${p.title} :: ${p.line.join('-')}`);
      }
    }
    assert.ok(checked > 20000, `${checked} mw / td phrases checked`);
    assert.deepEqual(bad.slice(0, 5), [], `${bad.length} generated lines do not resolve`);
    const a = searchSpots('BB vs open cash 100', { route: home, game: 'deuce' });
    assert.ok(a.length > 0);
    assert.ok(a.some((r) => r.to?.area === 'study' && r.to.sol.depth === 100 && r.to.q.line.join('-') === 'r'));
    const b = searchSpots('SB vs BTN open 6-max a5', { route: home, game: 'deuce' });
    assert.ok(b.length > 0 && b.every((r) => r.to?.area === 'study' && r.to.sol.game === 'a5' && r.to.sol.seats === 6));
    assert.deepEqual(b[0].to?.area === 'study' && b[0].to.q.line, ['@BTN', 'r2.2', '@SB'], 'a5 6-max cash 25: BTN opens 2.2 / 2');
    // two iso sizes (ADR-0020): the small and the big iso are both findable, sized like the trees (l-a at the stack)
    const iso = searchSpots('iso 2-7 mtt 40', { route: home, game: 'deuce' }).map((r) => r.to?.area === 'study' ? `${r.title.split(' · ')[0]} ${r.to.q.line.join('-')}` : '');
    assert.ok(iso.includes('LP vs small iso l-r5') && iso.includes('LP vs big iso l-r9'), iso.join(', '));
    const iso20 = searchSpots('big iso 2-7 mtt 20', { route: home, game: 'deuce' }).map((r) => r.to?.area === 'study' ? r.to.q.line.join('-') : '');
    assert.ok(iso20.length > 0 && iso20.every((l) => l === 'l-a'), iso20.join(', '));
    const c = searchSpots('td badugi draw 1 BB', { route: home, game: 'deuce' });
    assert.ok(c.length > 0 && c[0].to?.area === 'study' && c[0].to.sol.family === 'td' && c[0].to.sol.game === 'badugi');
  } finally { globalThis.fetch = orig; }
});

test('mw dead-spot index matches the trees (MIXWIZ_WRITE=1 rewrites mwSpotIndex.json)', () => {
  const RANGES_DIR = new URL('../../../public/ranges/', import.meta.url);
  const INDEX = new URL('./mwSpotIndex.json', import.meta.url);
  const dead: Record<string, string> = {};
  const files = readdirSync(RANGES_DIR).filter((f) => /^sixmax_[a-z0-9]+_\d+max_(cash|mtt)_\d+bb\.json$/.test(f)).sort();
  assert.equal(files.length, 223);
  let spots = 0;
  for (const f of files) {
    const m = /^sixmax_([a-z0-9]+)_(\d+)max_(cash|mtt)_(\d+)bb\.json$/.exec(f)!;
    const sol: SolutionId = { family: 'mw', game: m[1] as GameSlug, seats: Number(m[2]), fmt: m[3] as 'cash' | 'mtt', depth: Number(m[4]) };
    const raw = JSON.parse(readFileSync(new URL(f, RANGES_DIR), 'utf8'));
    const ad = makeMwAdapter(raw, { sol });
    // same per-solution spot list as the Omnibox (catalog caps come from data/fileCaps.ts too)
    const caps = capsOf(f, raw);
    const off: number[] = [];
    for (const sp of mwSpots(sol.seats ?? 6, { opens: caps?.openSizesBySeat ?? null, limp: !!caps?.limp })) {
      const r = ad.resolve(sp.line);
      const n = ad.node(r.nodeId);
      const ok = r.status === 'ok' && !!n && n.kind !== 'terminal';
      if (sp.threeBetIdx == null) { assert.ok(ok, `${f}: ${sp.name} (${sp.line.join('-')}) must resolve`); continue; }
      spots++;
      if (!ok) off.push(sp.threeBetIdx);
    }
    if (off.length) dead[solutionKey(sol)] = encodeDead(off);
  }
  const doc = { v: 1, note: 'Dead multiway 3-bet spots per solution (search/spot.ts mwSpots threeBetIdx bitmask). Generated by search.test.ts.', dead };
  const text = `${JSON.stringify(doc, null, 1)}\n`;
  if (process.env.MIXWIZ_WRITE === '1') writeFileSync(INDEX, text);
  assert.ok(spots > 10000);
  assert.equal(readFileSync(INDEX, 'utf8'), text, 'mwSpotIndex.json is stale: run MIXWIZ_WRITE=1 node --test src/data/search/search.test.ts');
});
