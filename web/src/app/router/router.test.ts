// WP0a: router assertions of SPEC §7.1 (legacy table, globals carry-over, unknown → Study, bare areas, 50+ canonical
// round trips, query join, `#/triple/trainer` without HU state, `@CO-r3` ⇄ `f-f-r3`, history guard, snapUndo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Route, StudyQuery } from '../../contracts/route.ts';
import type { CatalogApi, SnapChange } from '../../contracts/data.ts';
import type { SolutionId } from '../../contracts/ids.ts';
import { compressFoldRuns, expandAtTokens, joinLine, splitLine } from '../../domain/units.ts';
import { parseLocation } from './parse.ts';
import { serialize } from './serialize.ts';
import { appendQuery, decodeValue, encodeValue, parseQuery } from './query.ts';
import { RouterCore, dropFromPractice, shouldPush, type HistoryEnv, type RouterState } from './history.ts';
import { withGame, hopGame } from './game.ts';

const canon = (h: string, ctx?: Parameters<typeof parseLocation>[1]) => { const p = parseLocation(h, ctx); return serialize(p.route, p.global); };

// ───────────── §1.3.5 legacy table ─────────────
const LEGACY: [string, string][] = [
  ['', '#/'],
  ['#', '#/'],
  ['#/', '#/'],
  ['#/hu', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/strategy', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/draws', '#/study/hu/deuce/cash-100?src=pre&n=r-c'],
  ['#/hu/equity', '#/lab/classeq?g=deuce'],
  ['#/hu/trainer', '#/practice/play?d=preset:hu-preflop'],
  ['#/hu/trainer/full', '#/study/hu/deuce/cash-100?src=full'],
  ['#/multiway', '#/study/mw/deuce/cash-100/6max'],
  ['#/sixmax', '#/study/mw/deuce/cash-100/6max'],
  ['#/snow', '#/study/rc/deuce/cash-100?tab=snow'],
  ['#/triple', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/triple/summary', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/triple/walk', '#/study/td/deuce/cash-100?tab=strategy'],
  ['#/triple/trainer', '#/practice/play?d=preset:td-deuce'],
  // unknown sub-paths → that first segment's base row
  ['#/hu/x', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/x/y', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/x/y/z', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/Strategy', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/triple/x', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/triple/walk/x', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/multiway/x', '#/study/mw/deuce/cash-100/6max'],
  ['#/sixmax/foo/bar', '#/study/mw/deuce/cash-100/6max'],
  ['#/snow/x', '#/study/rc/deuce/cash-100?tab=snow'],
];

test('every legacy hash lands on its canonical hash (§1.3.5)', () => {
  for (const [legacy, expected] of LEGACY) {
    assert.equal(canon(legacy), expected, legacy);
    const p = parseLocation(legacy);
    if (legacy.length > 2) assert.equal(p.unknown, undefined, legacy);
  }
});

test('legacy hashes ignore memory (D7)', () => {
  const memory = { game: 'a5' as const, lastByFamily: { hu: '#/study/hu/a5/mtt-30?src=pre' } };
  for (const [legacy, expected] of LEGACY) assert.equal(canon(legacy, { memory }), expected, legacy);
});

test('legacy query is stripped; globals are carried over, other params dropped', () => {
  assert.equal(canon('#/hu/strategy?freeze=1'), '#/study/hu/deuce/cash-100?src=pre&freeze=1');
  assert.equal(canon('#/triple/walk?freeze=1'), '#/study/td/deuce/cash-100?tab=strategy&freeze=1');
  assert.equal(canon('#/multiway?foo=bar&seed=9&freeze=1'), '#/study/mw/deuce/cash-100/6max?seed=9&freeze=1');
  assert.equal(canon('#/snow?gallery=1&kit=read'), '#/study/rc/deuce/cash-100?tab=snow&gallery=1&kit=read');
  assert.equal(canon('#/hu/draws?fixture=history&freeze=1'), '#/study/hu/deuce/cash-100?src=pre&n=r-c&fixture=history&freeze=1');
  assert.equal(parseLocation('#/hu/strategy?freeze=1').legacy, '#/hu/strategy?freeze=1');
});

test('#/triple/trainer sets no HU state (gotcha 3)', () => {
  const p = parseLocation('#/triple/trainer');
  assert.deepEqual(p.route, { area: 'practice', page: 'play', drill: 'preset:td-deuce' });
  const state = JSON.stringify({ route: p.route, global: p.global });
  assert.equal(state.includes('"hu"'), false);
  assert.equal(state.includes('trainer'), false);
  assert.deepEqual(p.global, {});
});

test('unknown hash → Study default + unknown flag (D8)', () => {
  for (const raw of ['#/nope', '#/HU', '#/study-hu', '#/foo/bar?x=1']) {
    const p = parseLocation(raw);
    assert.equal(p.unknown, raw);
    assert.equal(serialize(p.route, p.global), '#/study/hu/deuce/cash-100?src=full');
  }
  assert.equal(canon('#/nope?freeze=1'), '#/study/hu/deuce/cash-100?src=full&freeze=1');
});

test('bare area hashes canonicalize (§1.1)', () => {
  assert.equal(canon('#/review'), '#/review/hands');
  assert.equal(canon('#/review/'), '#/review/hands');
  assert.equal(canon('#/lab'), '#/lab/equity');
  assert.equal(canon('#/reports'), '#/reports/pots?a=hu:deuce:cash:100:full');
  assert.equal(canon('#/hand'), '#/lab/equity');
  assert.equal(canon('#/practice'), '#/practice');
  assert.equal(canon('#/library'), '#/library');
  assert.equal(canon('#/study'), '#/study/hu/deuce/cash-100?src=full');
  assert.equal(parseLocation('#/review').bare, '#/review');
  // #/reports follows memory's last Study solution for the current game (never for legacy)
  const memory = { game: 'deuce' as const, lastByFamily: { mw: '#/study/mw/deuce/mtt-20/4max' } };
  assert.equal(canon('#/reports', { memory }), '#/reports/positions?a=mw:deuce:mtt:20:4');
  const pre = { game: 'a5' as const, lastByFamily: { hu: '#/study/hu/a5/mtt-30?src=pre' } };
  assert.equal(canon('#/reports', { memory: pre }), '#/reports/depth?a=hu:a5:mtt:30:pre');
  const td = { game: 'badugi' as const, lastByFamily: { td: '#/study/td/badugi/cash-100?tab=summary' } };
  assert.equal(canon('#/reports', { memory: td }), '#/reports/streets?a=td:badugi:cash:100');
});

// ───────────── canonical round trips ─────────────
const CANONICAL = [
  '#/',
  '#/settings',
  '#/study/hu/deuce/cash-100?src=full',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=pat9',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-p-p',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-p',
  '#/study/hu/a5/mtt-30?src=pre&n=r',
  '#/study/mw/deuce/cash-100/6max?n=@CO-r3',
  '#/study/mw/deuce/mtt-20/4max',
  '#/study/mw/archie/cash-100/6max',
  '#/study/rc/deuce/cash-25?tab=snow',
  '#/study/rc/deuce/cash-100?n=r-c-d2',
  '#/study/td/deuce/cash-100?tab=strategy&n=c-x-p',
  '#/study/td/badugi/cash-100?tab=summary',
  '#/study/hu/deuce/cash-100?src=full&tab=reports&r=pots',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&dt=blockers&h=9s7d5c4h2c',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=draw1_8&h=8s5d4c3hKs',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp&cmp=raise:7.5~call',
  '#/study/hu/high/cash-100?src=full',
  '#/study/hu/archie/cash-100?src=full&n=r-c-d2-p',
  '#/study/hu/badeucy/cash-100?src=full&n=r-c-d2-p',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&v=imp&tgt=m3',
  '#/study/hu/deuce/cash-25?src=pre&w=t&sc=nm',
  '#/study/mw/deuce/cash-100/6max?tab=ranges&seat=3',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=diff&base=r-c-d3-p',
  '#/study/hu/deuce/cash-100?src=full&a=bet:75,check&g=grouped&u=pot&f=made',
  '#/study/hu/deuce/cash-125?src=pre',
  '#/reports/depth?a=hu:deuce:cash:100:pre&n=r&fmtset=both',
  '#/reports/positions?a=mw:deuce:cash:100:6',
  '#/reports/avr?a=hu:deuce:cash:100:pre&b=rc:deuce:cash:100',
  '#/reports/pots?a=hu:deuce:cash:100:full&hl=bg',
  '#/reports/streets?a=td:deuce:cash:100',
  '#/practice',
  '#/practice/drills',
  '#/practice/drills/new?d=eyJhIjoxfQ',
  '#/practice/drills/my-drill-1',
  '#/practice/drills/my-drill-1/edit',
  '#/practice/play?d=preset:hu-draw-srp&seed=42',
  '#/practice/play?d=preset:td-badugi&seed=1',
  '#/practice/sessions',
  '#/practice/stats?fixture=history&freeze=1',
  '#/review/hands',
  '#/review/hands?fixture=history',
  '#/review/hands/h_123?step=2',
  '#/review/leaks?stat=vpip&fixture=history',
  '#/review/new?tab=wizard',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s~f1&p2=c:pat8,pat9~pat&dr=1&seed=1',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h/9s&p2=c:pat8,pat9&dr=1&seed=1',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s&p2=c:pat8,pat9~pat;hist=2.1&dr=2',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s&p2=n:mw:deuce:cash:100:6:@CO-r3:3&dr=1',
  '#/lab/equity?g=deuce&p1=r:%23pat8@0.42,%23pat9@0.88&req=drew(2,1,2)+classAt(2,draw2_strong|draw2_weak)',
  '#/lab/classeq?g=high&opp=1',
  '#/lab/outcomes?g=deuce&c=draw1_7',
  '#/lab/library',
  '#/hand/deuce/8s7d4h3s2c',
  '#/hand/deuce/8s7d4h3s2c?sol=hu:deuce:cash:100:full',
  '#/hand/badugi/As2d3h4c',
  '#/library/about',
  '#/library/grading',
  '#/library/quality',
  '#/library/quality?file=hu_deuce_cash_100.json',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&w=c',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=pat9&from=practice',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=pat9&from=practice&ps=42.preset:hu-start@deuce',
  '#/?gallery=1',
  '#/?gallery=1&kit=read',
  '#/study/hu/deuce/cash-100?src=full&freeze=1',
  '#/study/hu/deuce/cash-100?src=full&seed=7&freeze=1',
  '#/settings?freeze=1',
];

test(`serialize(parse(x)) === x for ${CANONICAL.length} canonical samples`, () => {
  assert.ok(CANONICAL.length >= 50);
  for (const h of CANONICAL) {
    const p = parseLocation(h);
    assert.equal(p.unknown, undefined, h);
    assert.equal(p.legacy, undefined, h);
    assert.deepEqual(p.fixes, [], h);
    assert.equal(serialize(p.route, p.global), h, h);
  }
});

test('parsed study query fields', () => {
  const p = parseLocation('#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp&cmp=raise:7.5~call').route as Extract<Route, { area: 'study' }>;
  assert.deepEqual(p.sol, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' });
  assert.deepEqual(p.q.line, ['r', 'c', 'd2', 'p']);
  assert.equal(p.q.view, 'cmp');
  assert.deepEqual(p.q.cmp, ['raise:7.5', 'call']);
  const mw = parseLocation('#/study/mw/deuce/cash-100/6max?n=@CO-r3').route as Extract<Route, { area: 'study' }>;
  assert.equal(mw.sol.seats, 6);
  assert.deepEqual(mw.q.line, ['@CO', 'r3']);
  const lab = parseLocation('#/lab/equity?g=deuce&p1=h:7s5d4c3h9s~f1&p2=c:pat8,pat9~pat;hist=2.1&dr=1&seed=1');
  assert.deepEqual((lab.route as Extract<Route, { area: 'lab' }>).params, { g: 'deuce', p1: 'h:7s5d4c3h9s~f1', p2: 'c:pat8,pat9~pat;hist=2.1', dr: '1', seed: '1' });
  assert.equal(lab.global.seed, 1);
  const pr = parseLocation('#/practice/play?d=preset:hu-draw-srp&seed=42');
  assert.deepEqual(pr.route, { area: 'practice', page: 'play', drill: 'preset:hu-draw-srp', seed: 42 });
  assert.equal(pr.global.seed, 42);
});

test('hu src defaults per D3 and is always written', () => {
  assert.equal(canon('#/study/hu/deuce/cash-100'), '#/study/hu/deuce/cash-100?src=full');
  assert.equal(canon('#/study/hu/deuce/cash-25'), '#/study/hu/deuce/cash-25?src=pre');
  assert.equal(canon('#/study/hu/a5/mtt-75'), '#/study/hu/a5/mtt-75?src=full');
  assert.equal(canon('#/study/hu/deuce/mtt-30'), '#/study/hu/deuce/mtt-30?src=pre');
});

test('malformed params inside a known area are repaired with reasons (D6), not redirected', () => {
  const p = parseLocation('#/study/hu/badugi/cash-100?src=full');
  assert.equal(serialize(p.route, p.global), '#/study/hu/deuce/cash-100?src=full');
  assert.equal(p.unknown, undefined);
  assert.deepEqual(p.fixes.map((f: SnapChange) => f.reason), ['Badugi is solved only for Triple Draw']);
  const q = parseLocation('#/study/mw/deuce/cash-100');
  assert.equal(serialize(q.route, q.global), '#/study/mw/deuce/cash-100/6max');
  assert.equal(q.fixes.length, 1);
  const r = parseLocation('#/study/hu/deuce/cash-100?src=full&tab=nope&v=zz&zz=1');
  assert.equal(serialize(r.route, r.global), '#/study/hu/deuce/cash-100?src=full');
  assert.equal(r.fixes.length, 2);
  assert.equal(canon('#/study/hu/deuce/cash-100?n=r-c&src=full'), '#/study/hu/deuce/cash-100?src=full&n=r-c'); // key order
  assert.equal(canon('#/hand/deuce/8S7D4H3S2C'), '#/hand/deuce/8s7d4h3s2c');
  assert.equal(canon('#/hand/deuce/xx'), '#/lab/equity?g=deuce');
});

test('query join uses ? then & (§1.3.1)', () => {
  assert.equal(appendQuery('#/settings', 'freeze=1'), '#/settings?freeze=1');
  assert.equal(appendQuery('#/hu/strategy', 'freeze=1'), '#/hu/strategy?freeze=1');
  assert.equal(appendQuery('#/study/hu/deuce/cash-100?src=full', 'freeze=1'), '#/study/hu/deuce/cash-100?src=full&freeze=1');
  assert.equal(appendQuery('#/x', ''), '#/x');
  const s = serialize({ area: 'study', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, q: { line: ['r'], tab: 'strategy', view: 's', mode: null, scale: null } }, { freeze: true });
  assert.equal(s, '#/study/hu/deuce/cash-100?src=full&n=r&freeze=1');
  assert.equal(s.split('?').length, 2);
  // values keep their punctuation; reserved characters are escaped
  assert.equal(encodeValue('raise:7.5~call'), 'raise:7.5~call');
  assert.equal(encodeValue('a&b #c%'), 'a%26b%20%23c%25');
  assert.equal(decodeValue(encodeValue('≤86 & x')), '≤86 & x');
  assert.deepEqual(parseQuery('p2=c:pat8~pat;hist=2.1&x=1'), [['p2', 'c:pat8~pat;hist=2.1'], ['x', '1']]);
});

test('@CO-r3 ⇄ f-f-r3 round trip (6-max)', () => {
  const POS = ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const actorAt = (prefix: readonly string[]) => (prefix.every((t) => t === 'f') && prefix.length < POS.length ? POS[prefix.length] : null);
  const route = parseLocation('#/study/mw/deuce/cash-100/6max?n=@CO-r3').route as Extract<Route, { area: 'study' }>;
  const explicit = expandAtTokens(route.q.line, actorAt);
  assert.deepEqual(explicit, ['f', 'f', 'r3']);
  const compact = compressFoldRuns(explicit!, actorAt);
  assert.equal(joinLine(compact), '@CO-r3');
  assert.deepEqual(splitLine(joinLine(compact)), route.q.line);
  const back = serialize({ ...route, q: { ...route.q, line: compact } });
  assert.equal(back, '#/study/mw/deuce/cash-100/6max?n=@CO-r3');
});

// ───────────── history policy (§1.3.3) ─────────────
interface MockEnv extends HistoryEnv { entries: string[]; index: number; pushes: number; replaces: number; go(n: number): void }
function mockEnv(initial: string): MockEnv {
  const env: MockEnv = {
    entries: [initial], index: 0, pushes: 0, replaces: 0,
    hash() { return this.entries[this.index]; },
    push(h) { this.entries.splice(this.index + 1); this.entries.push(h); this.index++; this.pushes++; },
    replace(h) { this.entries[this.index] = h; this.replaces++; },
    go(n) { this.index = Math.max(0, Math.min(this.entries.length - 1, this.index + n)); },
  };
  return env;
}
const sol = (o: Partial<SolutionId> = {}): SolutionId => ({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full', ...o });
const q = (line: string[] = [], o: Partial<StudyQuery> = {}): StudyQuery => ({ line, tab: 'strategy', view: 's', mode: null, scale: null, ...o });
const studyRoute = (s: SolutionId, line: string[] = [], o: Partial<StudyQuery> = {}): Route => ({ area: 'study', sol: s, q: q(line, o) });

/** Catalog double: hu deuce cash depths 25..200; snaps 125 → 150 with the §1.3.4 reason. */
function snapDeps(ready = true) {
  const cat: CatalogApi = {
    loaded: () => true, list: () => [], has: () => true, games: () => [], fmts: () => ['cash', 'mtt'],
    depths: () => [25, 50, 100, 150, 200], seats: () => [],
  };
  return {
    ready: () => ready,
    catalog: () => cat,
    resolve: (_c: CatalogApi, s: SolutionId) => {
      const depths = [25, 50, 100, 150, 200];
      if (depths.includes(s.depth)) return { sol: s, changes: [] as SnapChange[] };
      const best = depths.reduce((b, d) => {
        const x = Math.abs(Math.log(d) - Math.log(s.depth));
        const y = Math.abs(Math.log(b) - Math.log(s.depth));
        return x < y || (x === y && d > b) ? d : b;
      });
      return { sol: { ...s, depth: best }, changes: [{ field: 'depth' as const, from: s.depth, to: best, reason: `No 2-7 Cash ${s.depth}bb; nearest is ${best}bb` }] };
    },
  };
}

test('history guard: 100 rapid navigates → 100 entries, 0 re-dispatch', () => {
  const env = mockEnv('#/');
  let states = 0;
  const core = new RouterCore(env, snapDeps(false), { onState: () => { states++; } });
  core.start();
  const base = env.entries.length;
  let redispatch = 0;
  for (let i = 0; i < 100; i++) {
    core.navigate(studyRoute(sol(), ['r', 'c', `d${(i % 3) + 1}`, ...Array.from({ length: Math.floor(i / 3) }, () => 'x')]));
    // a spurious hashchange / popstate for the entry we just wrote must not re-dispatch
    if (core.applyLocation()) redispatch++;
  }
  assert.equal(env.entries.length - base, 100);
  assert.equal(env.pushes, 100);
  assert.equal(redispatch, 0);
  assert.equal(states, 1 + 100);
});

test('push vs replace policy (D5)', () => {
  const a = studyRoute(sol(), ['r']);
  assert.equal(shouldPush(a, studyRoute(sol(), ['r', 'c'])), true); // line
  assert.equal(shouldPush(a, studyRoute(sol({ depth: 50 }), ['r'])), true); // solution
  assert.equal(shouldPush(a, studyRoute(sol(), ['r'], { view: 'ev' })), false); // view → replace
  assert.equal(shouldPush(a, studyRoute(sol(), ['r'], { pinnedRow: 'pat9' })), false); // pin → replace
  assert.equal(shouldPush(a, { area: 'lab', page: 'equity', params: {} }), true); // area
  assert.equal(shouldPush({ area: 'practice', page: 'play', drill: 'preset:x' }, { area: 'practice', page: 'play', drill: 'preset:x', seed: 5 }), false); // seed write-back
  assert.equal(shouldPush({ area: 'review', page: 'hands', params: {} }, { area: 'review', page: 'leaks', params: {} }), true);
  assert.equal(shouldPush({ area: 'review', page: 'hands', params: {} }, { area: 'review', page: 'hands', params: { sort: 'ev' } }), false);

  const env = mockEnv('#/study/hu/deuce/cash-100?src=full');
  const core = new RouterCore(env, snapDeps(false), { onState: () => {} });
  core.start();
  core.navigate(studyRoute(sol(), ['r']));
  core.navigate(studyRoute(sol(), ['r'], { view: 'ev' }));
  core.navigate(studyRoute(sol(), ['r'], { view: 'ev' }));        // identical → no-op
  core.navigate(studyRoute(sol(), ['r', 'c'], { view: 'ev' }), { replace: true });
  assert.deepEqual(env.entries, ['#/study/hu/deuce/cash-100?src=full', '#/study/hu/deuce/cash-100?src=full&n=r-c&v=ev']);
  assert.equal(env.pushes, 1);
  assert.equal(env.replaces, 2);
});

test('location changes: legacy and non-canonical hashes are canonicalized with replaceState; Back re-dispatches', () => {
  const env = mockEnv('#/hu/strategy?freeze=1');
  const routes: Route[] = [];
  const core = new RouterCore(env, snapDeps(false), { onState: (s) => routes.push(s.route) });
  core.start();
  assert.deepEqual(env.entries, ['#/study/hu/deuce/cash-100?src=pre&freeze=1']);
  assert.equal(env.pushes, 0);
  core.navigate(studyRoute(sol({ src: 'pre' }), ['r']));
  assert.equal(env.hash(), '#/study/hu/deuce/cash-100?src=pre&n=r&freeze=1'); // freeze is carried
  env.go(-1);
  assert.equal(core.applyLocation(), true);
  assert.deepEqual((core.route as Extract<Route, { area: 'study' }>).q.line, []);
  assert.equal(core.applyLocation(), false);
});

test('unknown link → Study + toast flag via onUnknown', () => {
  const env = mockEnv('#/nope');
  const unknown: string[] = [];
  const core = new RouterCore(env, snapDeps(false), { onState: () => {}, onUnknown: (r) => unknown.push(r) });
  core.start();
  assert.deepEqual(unknown, ['#/nope']);
  assert.equal(env.hash(), '#/study/hu/deuce/cash-100?src=full');
});

test('snapUndo is lastApplied (same area) and null on a cold load (§1.3.4, S36)', () => {
  // cold deep link to cash-125: snaps to 150, toast without Undo
  const cold = mockEnv('#/study/hu/deuce/cash-125?src=pre');
  const coldSnaps: { changes: SnapChange[]; undo: Route | null }[] = [];
  const c0 = new RouterCore(cold, snapDeps(), { onState: () => {}, onSnap: (changes, undo) => coldSnaps.push({ changes, undo }) });
  c0.start();
  assert.equal(cold.hash(), '#/study/hu/deuce/cash-150?src=pre');
  assert.equal(coldSnaps.length, 1);
  assert.equal(coldSnaps[0].undo, null);
  assert.equal(coldSnaps[0].changes[0].reason, 'No 2-7 Cash 125bb; nearest is 150bb');
  assert.equal(cold.entries.length, 1);

  // warm: cash-100 → ↑↑ → cash-200; edit the hash to cash-125 → 150 with Undo = cash-200; Undo returns to cash-200
  const env = mockEnv('#/study/hu/deuce/cash-100?src=full');
  const snaps: { changes: SnapChange[]; undo: Route | null }[] = [];
  const core = new RouterCore(env, snapDeps(), { onState: () => {}, onSnap: (changes, undo) => snaps.push({ changes, undo }) });
  core.start();
  assert.equal(core.lastApplied && serialize(core.lastApplied), '#/study/hu/deuce/cash-100?src=full');
  core.navigate(studyRoute(sol({ depth: 150 })));
  core.navigate(studyRoute(sol({ depth: 200 })));
  assert.equal(env.hash(), '#/study/hu/deuce/cash-200?src=full');
  env.push('#/study/hu/deuce/cash-125?src=full'); // the user edits the hash (a new entry + hashchange)
  core.applyLocation();
  assert.equal(env.hash(), '#/study/hu/deuce/cash-150?src=full');
  assert.equal(snaps.length, 1);
  assert.ok(snaps[0].undo);
  assert.equal(serialize(snaps[0].undo!), '#/study/hu/deuce/cash-200?src=full');
  assert.equal(serialize(core.lastApplied!), '#/study/hu/deuce/cash-150?src=full');
  core.navigate(snaps[0].undo!);
  assert.equal(env.hash(), '#/study/hu/deuce/cash-200?src=full');
  assert.equal(snaps.length, 1); // a valid Undo target never snaps again

  // the previous route belonged to another area → no Undo
  const env2 = mockEnv('#/lab/equity');
  const snaps2: (Route | null)[] = [];
  const c2 = new RouterCore(env2, snapDeps(), { onState: () => {}, onSnap: (_c, undo) => snaps2.push(undo) });
  c2.start();
  assert.equal(c2.lastApplied?.area, 'lab');
  c2.navigate(studyRoute(sol({ depth: 125 })));
  assert.equal(env2.hash(), '#/study/hu/deuce/cash-150?src=full');
  assert.deepEqual(snaps2, [null]);
});

test('pending snap waits for the family catalog, then resnap() applies it', () => {
  let ready = false;
  const deps = { ...snapDeps(), ready: () => ready };
  const env = mockEnv('#/study/hu/deuce/cash-125?src=pre');
  const need: string[] = [];
  const core = new RouterCore(env, deps, { onState: () => {}, onNeedFamily: (f) => need.push(f) });
  core.start();
  assert.deepEqual(need, ['hu']);
  assert.equal(core.lastApplied, null);
  assert.equal(env.hash(), '#/study/hu/deuce/cash-125?src=pre');
  ready = true;
  core.resnap();
  assert.equal(env.hash(), '#/study/hu/deuce/cash-150?src=pre');
  assert.equal(serialize(core.lastApplied!), '#/study/hu/deuce/cash-150?src=pre');
});

test('GameChip: withGame per area; game hop skips unsupported games', () => {
  const s = studyRoute(sol(), ['r']);
  assert.equal(serialize(withGame(s, 'a5')), '#/study/hu/a5/cash-100?src=full&n=r');
  assert.equal(serialize(withGame({ area: 'lab', page: 'equity', params: { g: 'deuce', p1: 'h:7s5d4c3h2s' } }, 'high')), '#/lab/equity?g=high&p1=h:7s5d4c3h2s');
  assert.equal(serialize(withGame({ area: 'reports', kind: 'depth', params: { a: 'hu:deuce:cash:100:pre' } }, 'a5')), '#/reports/depth?a=hu:a5:cash:100:pre');
  assert.equal(hopGame('archie', 1, 'hu'), 'deuce');
  assert.equal(hopGame('a5', 1, 'td'), 'badugi');
  assert.equal(hopGame('deuce', -1), 'badugi');
});

test('family tab 5: snow only for rc, summary only for td (repaired with a reason)', () => {
  const td = parseLocation('#/study/td/deuce/cash-100?tab=snow');
  assert.equal(td.route.area === 'study' && td.route.q.tab, 'strategy');
  assert.equal(td.fixes.length, 1);
  assert.match(td.fixes[0].reason, /Snow report exists only for Real-card HU/);
  const rc = parseLocation('#/study/rc/deuce/cash-25?tab=summary');
  assert.equal(rc.route.area === 'study' && rc.route.q.tab, 'strategy');
  assert.match(rc.fixes[0].reason, /Summary tab exists only for Triple Draw/);
  assert.equal(canon('#/study/hu/deuce/cash-100?src=full&tab=snow'), '#/study/hu/deuce/cash-100?src=full');
  assert.equal(parseLocation('#/study/rc/deuce/cash-25?tab=snow').fixes.length, 0);
  assert.equal(parseLocation('#/study/td/deuce/cash-100?tab=summary').fixes.length, 0);
});

test('one emit per dispatch; pending study routes are flagged; lastApplied is current when emitted', () => {
  let ready = false;
  const deps = { ...snapDeps(), ready: () => ready };
  const env = mockEnv('#/study/hu/deuce/cash-125?src=pre');
  const states: { route: Route; lastApplied: Route | null; pending?: boolean }[] = [];
  const core = new RouterCore(env, deps, { onState: (s) => states.push(s) });
  core.start();
  assert.equal(states.length, 1);
  assert.equal(states[0].pending, true);
  ready = true;
  core.resnap();
  assert.equal(states.length, 2);
  assert.equal(states[1].pending, undefined);
  assert.equal(serialize(states[1].route), '#/study/hu/deuce/cash-150?src=pre');
  assert.equal(serialize(states[1].lastApplied!), '#/study/hu/deuce/cash-150?src=pre');
  core.navigate(studyRoute(sol({ src: 'pre' }), ['r']));
  assert.equal(states.length, 3);
  assert.equal(serialize(states[2].lastApplied!), serialize(states[2].route));
});

test('parser fixes and catalog snapping of one location → one onSnap', () => {
  const env = mockEnv('#/study/hu/deuce/cash-125?src=pre&tab=summary');
  const snaps: SnapChange[][] = [];
  const core = new RouterCore(env, snapDeps(), { onState: () => {}, onSnap: (c) => snaps.push(c) });
  core.start();
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].length, 2);
  assert.equal(env.hash(), '#/study/hu/deuce/cash-150?src=pre');
});

test('w=c (Card Matrix), from=practice and the Library › Quality row parse into the route', () => {
  const st = parseLocation('#/study/hu/deuce/cash-100?src=full&w=c&from=practice').route as Extract<Route, { area: 'study' }>;
  assert.equal(st.q.mode, 'c');
  assert.equal(st.q.from, 'practice');
  assert.equal((parseLocation('#/study/hu/deuce/cash-100?src=full&from=review').route as Extract<Route, { area: 'study' }>).q.from, undefined);
  assert.deepEqual(parseLocation('#/library/quality?file=a.json').route, { area: 'library', page: 'quality', params: { file: 'a.json' } });
  // the row parameter belongs to Quality only; other Library pages drop it
  assert.equal(canon('#/library/about?file=a.json'), '#/library/about');
  // changing only the highlighted row replaces (it is not a page change)
  assert.equal(shouldPush({ area: 'library', page: 'quality' }, { area: 'library', page: 'quality', params: { file: 'a.json' } }), false);
});

test('from=practice is carried within Study and dropped when the solution changes', () => {
  const a = parseLocation('#/study/hu/deuce/cash-100?src=full&n=r-c-d2&from=practice').route as Extract<Route, { area: 'study' }>;
  const sameSol: Route = { ...a, q: { ...a.q, line: ['r', 'c', 'd3'] } };
  assert.equal((dropFromPractice(a, sameSol) as typeof a).q.from, 'practice');
  const other: Route = { ...a, sol: { ...a.sol, depth: 50 } };
  assert.equal((dropFromPractice(a, other) as typeof a).q.from, undefined);
  const fromPractice: Route = { area: 'practice', page: 'play' };
  assert.equal((dropFromPractice(fromPractice, a) as typeof a).q.from, 'practice', 'entering Study from Practice keeps it');
  const env = mockEnv('#/study/hu/deuce/cash-100?src=full&n=r-c-d2&from=practice&ps=7.mistakes');
  const core = new RouterCore(env, snapDeps(false), { onState: () => {} });
  core.start();
  core.navigate(other);
  assert.equal(env.hash(), '#/study/hu/deuce/cash-50?src=full&n=r-c-d2');
});

test('ps= names the Practice session Study was opened from (drill ref + seed); malformed refs are dropped', () => {
  const q = (h: string) => (parseLocation(h).route as Extract<Route, { area: 'study' }>).q;
  assert.deepEqual(q('#/study/hu/deuce/cash-100?src=full&from=practice&ps=42.preset:hu-start@deuce').session, { seed: 42, drill: 'preset:hu-start@deuce' });
  // the drill ref may itself contain dots: the seed is everything before the first one
  assert.deepEqual(q('#/study/hu/deuce/cash-100?src=full&from=practice&ps=3.a.b').session, { seed: 3, drill: 'a.b' });
  for (const bad of ['x.mistakes', '42', '42.', '.mistakes', '99999999999.mistakes']) assert.equal(q(`#/study/hu/deuce/cash-100?src=full&ps=${bad}`).session, undefined, bad);
  const a: Route = { area: 'study', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, q: { line: [], tab: 'strategy', view: 's', mode: null, scale: null, from: 'practice', session: { drill: 'mistakes', seed: 7 } } };
  const same = dropFromPractice(a, { ...a, q: { ...a.q, line: ['r'] } }) as typeof a;
  assert.deepEqual(same.q.session, { drill: 'mistakes', seed: 7 }, 'kept within the solution');
  const other = dropFromPractice(a, { ...a, sol: { ...a.sol, depth: 50 } }) as typeof a;
  assert.equal(other.q.session, undefined, 'dropped with from=practice when the solution changes');
});

test('entry: bare hashes and nav-item navigations are bare; a fresh object per dispatch; same-route nav still emits', () => {
  const states: RouterState[] = [];
  const env = mockEnv('#/study');
  const core = new RouterCore(env, snapDeps(false), { onState: (s) => states.push(s) });
  core.start();
  assert.deepEqual(states.at(-1)?.entry, { bare: true });
  const target = states.at(-1)!.route as Extract<Route, { area: 'study' }>;
  core.navigate({ area: 'home' });
  assert.deepEqual(states.at(-1)?.entry, { bare: false });
  core.navigate(target, { entry: 'nav' });
  assert.deepEqual(states.at(-1)?.entry, { bare: true, from: 'nav' });
  const n = states.length;
  const before = states.at(-1)!.entry;
  core.navigate(target, { entry: 'nav' });   // a nav click on Study while on that very route
  assert.equal(states.length, n + 1);
  assert.notEqual(states.at(-1)!.entry, before, 'a new entry object, so consumers act again');
  core.navigate(target);                      // an unmarked no-op navigation emits nothing
  assert.equal(states.length, n + 1);
  core.navigate({ ...target, q: { ...target.q, line: ['r'] } }, { entry: 'start-here' });
  assert.deepEqual(states.at(-1)?.entry, { bare: false, from: 'start-here' });
  core.navigate({ area: 'lab', page: 'equity', params: {} }, { entry: 'nav' });
  assert.deepEqual(states.at(-1)?.entry, { bare: false, from: 'nav' }, 'only Study is "bare" on a nav click');
});
