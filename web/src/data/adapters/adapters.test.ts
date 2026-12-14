// Adapters (SPEC §7.1, §4.4): fixtures read from public/ranges with fs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SolutionId } from '../../contracts/ids.ts';
import { makeHuFullAdapter } from './huFull.ts';
import { makeTdWalkAdapter } from './tdWalk.ts';
import { makeHuPreAdapter } from './huPre.ts';
import { makeRcAdapter } from './rc.ts';
import { makeMwAdapter, mwFlat } from './mw.ts';
import { makeTdSummary } from './tdSummary.ts';
import { makeSnowReport } from './snow.ts';
import { flActionLabel } from './flLabels.ts';
import { mwInitialState, mwMissingChildState, mwPot } from './mwBetting.ts';
import type { FhTreeAdapter } from './fhTree.ts';

const RANGES = new URL('../../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));
const HU_FULL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };
const TD: SolutionId = { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 };

const spot = raw('cash_100bb.json');
const priors = spot.classes.map((c: { slug: string }) => spot.class_weights[c.slug]);
const full = makeHuFullAdapter(raw('fullhand_deuce_cash_100bb.json'), { sol: HU_FULL, priors }) as FhTreeAdapter;
const walkFile = raw('tdwalk_deuce_cash_100bb.json');
const walk = makeTdWalkAdapter(walkFile, { sol: TD, priors, priorsSource: 'borrowed' }) as FhTreeAdapter;

test('full deuce cash 100: root order, resolve, all-off node, streets', () => {
  const root = full.node(full.rootId)!;
  assert.equal(full.rootId, '23333');
  assert.deepEqual(root.actions.map((a) => a.label), ['Open to 3', 'Limp', 'Fold'], 'ADR-0020: deuce cash 100 opens to 3 (the exporter\'s "3.0" reads "3")');
  assert.equal(root.potBb, 1.5);
  assert.equal(root.actions[2].child.state, 'terminal');
  assert.equal(root.actions[2].child.id, '0', 'to = 0 is a valid id');
  assert.equal(full.resolve(['r', 'c', 'd2']).nodeId, '1854');
  assert.equal(full.resolve(['r', 'c', 'd2', 'p']).nodeId, '1390');
  const r154 = full.resolve(['r', 'c', 'p', 'p']);
  assert.equal(r154.nodeId, '154');
  assert.ok(full.node('154')!.rowStatus.every((s) => s === 'off'));
  assert.equal(full.streetOf('2474'), 'draw1');
  assert.equal(full.streetOf('1854'), 'draw1');
  assert.equal(full.streetOf('1390'), 'bet1');
  const bbVsOpen = full.node(full.resolve(['r']).nodeId!)!;
  assert.equal(bbVsOpen.id, '11352');
  assert.equal(bbVsOpen.toCallBb, 2);
  assert.equal(bbVsOpen.potBb, 4.5);
  assert.deepEqual(bbVsOpen.actions.map((a) => a.label), ['All-in 100', '3-bet to 10.2', '3-bet to 7.5', 'Call 3', 'Fold'], 'the exporter\'s "Jam 100.0" reads "All-in 100", like the RangeFile tree');
  const n1390 = full.node('1390')!;
  assert.equal(n1390.rows.length, 10);
  assert.deepEqual(n1390.rows.map((r) => r.key), ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
  assert.ok(n1390.actions.some((a) => a.token === 'b75' && a.potPct === 75));
  const counts: Record<string, number> = {};
  for (const id of full.allIds()) { const n = full.node(id)!; if (n.kind !== 'terminal') counts[n.street] = (counts[n.street] ?? 0) + 1; }
  assert.deepEqual(counts, { pre: 16, draw1: 75, bet1: 7776 }, '7,867 decisions (verify-reach): the 3-bet lattice and two iso sizes add pre-draw nodes and their subtrees');
  // round trip: tokensOf(resolve(x).path) = x
  const p = full.resolve(['r', 'c', 'd2', 'p', 'b75']);
  assert.equal(p.status, 'ok');
  assert.deepEqual(full.tokensOf(p.path), ['r', 'c', 'd2', 'p', 'b75']);
  assert.deepEqual(full.parentOf('1854'), { parentId: '2474', actionIdx: 2 });
  assert.equal(full.resolve(['r', 'c', 'zz']).status, 'partial');
  assert.ok(full.capabilities.ev && full.capabilities.views.includes('loss'));
});

test('full deuce cash 100: post-draw NL bet / call labels say "to" (cumulative hand totals); pre-draw calls unchanged', () => {
  const facing = full.node(full.resolve(['r', 'r10.2', 'c', 'p', 'd2', 'b25']).nodeId!)!; // r r c | p d2 | b25: LP faces a 25% pot bet
  assert.equal(facing.street, 'bet1');
  const call = facing.actions.find((a) => a.key === 'call')!;
  assert.match(call.label, /^Call to \d/);
  const bettor = full.node(full.parentOf(facing.id)!.parentId)!;
  const b25 = bettor.actions.find((a) => a.potPct === 25)!;
  assert.match(b25.label, /^Bet to \d+(\.\d+)? \(25% pot\)$/);
  assert.equal(b25.token, 'b25');
  const pre = full.node(full.resolve(['r']).nodeId!)!;
  assert.equal(pre.actions.find((a) => a.key === 'call')!.label, 'Call 3');
  for (const id of full.allIds()) {
    const n = full.node(id)!;
    if (n.street === 'pre') continue;
    for (const a of n.actions) assert.ok(!/^(Bet|Call) \d/.test(a.label), `${id}: ${a.label}`);
  }
});

test('tdwalk deuce cash 100: pruned children, streets, synthesized FL labels', () => {
  let pruned = 0;
  let fullyPruned = 0;
  for (const n of Object.values(walkFile.nodes) as { actions: { to: number }[] }[]) {
    pruned += n.actions.filter((a) => a.to === -1).length;
  }
  for (const id of walk.allIds()) {
    const n = walk.node(id)!;
    if (n.kind !== 'terminal' && n.actions.length && n.actions.every((a) => a.child.state === 'pruned')) {
      fullyPruned++;
      assert.ok(n.notes.includes('all-actions-pruned'));
    }
  }
  assert.equal(pruned, 644);
  assert.equal(fullyPruned, 152);
  assert.equal(walk.resolve(['c', 'x', 'p']).nodeId, '5465');
  assert.equal(walk.streetOf('21865'), 'draw1');
  assert.equal(walk.streetOf('5465'), 'draw1');
  const counts: Record<string, number> = {};
  for (const id of walk.allIds()) {
    const n = walk.node(id)!;
    assert.ok(['pre', 'draw1', 'bet1', 'draw2', 'bet2', 'draw3', 'bet3'].includes(n.street));
    if (n.kind !== 'terminal') counts[n.street] = (counts[n.street] ?? 0) + 1;
    for (const a of n.actions) {
      assert.ok(!a.label.includes('% pot'), a.label);
      assert.equal(a.potPct, null);
    }
  }
  assert.deepEqual(counts, { pre: 8, draw1: 35, bet1: 182, draw2: 144, bet2: 312, draw3: 307, bet3: 689 });
  const root = walk.node(walk.rootId)!;
  assert.deepEqual(root.actions.map((a) => a.label), ['Raise to 2', 'Complete', 'Fold']);
  assert.deepEqual(root.actions.map((a) => a.short), ['R', 'C', 'F']);
  assert.ok(root.notes.includes('legacy-purified'));
  assert.ok(root.notes.includes('borrowed-priors'));
});

test('flActionLabel: bet / raise / 3-bet / cap per street unit', () => {
  const ctx = { street: 'bet2' as const, betsOnStreet: 0, unitBb: 2, toCallBb: null, isSbRoot: false, unit: 'bb' as const };
  assert.equal(flActionLabel('bet', ctx).label, 'Bet 2');
  assert.equal(flActionLabel('raise', { ...ctx, betsOnStreet: 1 }).label, 'Raise to 4');
  assert.equal(flActionLabel('raise', { ...ctx, betsOnStreet: 2 }).label, '3-bet to 6');
  assert.deepEqual(flActionLabel('raise', { ...ctx, betsOnStreet: 3 }), { label: 'Cap 8', short: 'CAP' });
  assert.equal(flActionLabel('call', { ...ctx, toCallBb: 2 }).label, 'Call 2');
  assert.equal(flActionLabel('bet', { ...ctx, unit: 'sb' }).label, 'Bet 2 SB');
});

test('td summary: streets read as an array of 14 in file order', () => {
  const f = raw('td_deuce_cash_100bb.json');
  const v = makeTdSummary(f);
  assert.equal(v.streets.length, 14);
  assert.deepEqual(v.streets.map((s) => s.key), f.streets.map((s: { key: string }) => s.key));
  assert.equal(v.streets[0].title, 'SB first action');
  assert.deepEqual(v.streets[0].actions.map((a) => a.label), ['Fold', 'Complete', 'Raise']);
  assert.equal(v.streets[5].rows[0].key, 'm0');
  assert.equal(v.streets[5].title, 'Bet round 2 · BB');
  for (const s of v.streets) for (const a of s.actions) assert.ok(!a.label.includes('% pot'));
  assert.deepEqual(v.omitted.map((o) => o.key), ['draw2', 'draw3']);
});

test('hu pre (RangeFile) synthetic tree: sizes, pots, limp branch, closed children', () => {
  const pre = makeHuPreAdapter(spot, { sol: { ...HU_FULL, src: 'pre' }, fullExists: true });
  const root = pre.node('root')!;
  assert.deepEqual(root.actions.map((a) => a.label), ['Open to 3', 'Limp', 'Fold']);
  assert.deepEqual(root.rows.map((r) => r.key), spot.classes.map((c: { slug: string }) => c.slug));
  assert.equal(pre.node('r')!.potBb, 4.5);
  assert.equal(pre.node('r-r')!.potBb, 13.7);
  assert.equal(pre.node('l-r')!.potBb, 5);
  assert.equal(pre.node('l-rb')!.potBb, 7.5);
  assert.equal(pre.node('r-c')!.kind, 'draw');
  assert.ok(pre.node('r-c-d2')!.notes.includes('ip-averaged-over-oop-draw'));
  assert.ok(pre.node('r-c-d2')!.actions.every((a) => a.child.state === 'closed'));
  assert.equal(pre.resolve(['r', 'c', 'd2']).nodeId, 'r-c-d2');
  const shallow = makeHuPreAdapter(raw('mtt_10bb.json'), { sol: { family: 'hu', game: 'deuce', fmt: 'mtt', depth: 10, src: 'pre' }, fullExists: false });
  assert.equal(shallow.node('root')!.potBb, 3);
  assert.deepEqual(shallow.node('root')!.actions.map((a) => a.token), ['a', 'r', 'l', 'f'], 'ADR-0020: limp at every depth, open-jam at ≤25bb');
  assert.equal(shallow.node('r-r')!.actions[0].family, 'allin');
});

test('rc: open / limp / fold, never purified, snow report', () => {
  const f = raw('humc_deuce_cash_100bb.json');
  const rc = makeRcAdapter(f, { sol: { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 } });
  assert.deepEqual(rc.node('root')!.actions.map((a) => a.key), ['open', 'limp', 'fold']);
  assert.equal(rc.node('root')!.strategy[7][2], f.ranges.rfi.draw1_10.fold, 'raw value kept');
  assert.equal(rc.capabilities.oppDrawSelector, 'partial');
  const s = makeSnowReport(f);
  assert.equal(s.byVsDraw.length, 11);
  assert.equal(s.ipByBlocker[0].length, 5);
  assert.equal(s.blkRegion, '2–7');
  assert.equal(s.hasBluff, true);
});

test('mw deuce 6-max cash 100: actor, @CO-r2.3 → 588, betting state, missing-child split, pot, flat order', () => {
  const f = raw('sixmax_deuce_6max_cash_100bb.json');
  const mw = makeMwAdapter(f, { sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 } });
  assert.equal(mw.node(mw.rootId)!.actor!.label, 'UTG2');
  const r = mw.resolve(['@CO', 'r2.3']);
  assert.equal(r.status, 'ok');
  assert.equal(r.nodeId, '588');
  const n = mw.node('588')!;
  assert.equal(n.actor!.label, 'BTN');
  assert.equal(n.actions.length, 4);
  assert.deepEqual(n.actions.map((a) => a.label), ['Raise to 8.05bb', 'Raise to 5.75bb', 'Call 2.3', 'Fold'], 'CO opens 2.3 / 2 (ADR-0021)');
  const lv = n.actions.filter((a) => a.family === 'aggressive').map((a) => a.level);
  assert.equal(new Set(lv).size, lv.length, 'raise levels distinct');
  assert.equal(n.potBb, 3.8);
  assert.deepEqual(mw.tokensOf(r.path), ['@CO', 'r2.3']);
  assert.deepEqual(mw.betToMismatches(), []);
  assert.deepEqual(mw.missingCounts(), { terminal: 1228, closed: 116, pruned: 573 }, 'SB complete + blind-vs-blind post-draw subtree (857 post nodes: fold / showdown terminals)');
  const flat = mwFlat(f);
  const pos = f.positions as string[];
  const order = flat.vsOpen.map((t) => [pos.indexOf(t.opener!), pos.indexOf(t.hero)]);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1][0] < order[i][0] || (order[i - 1][0] === order[i][0] && order[i - 1][1] < order[i][1]));
  assert.ok(flat.vs3bet.every((t) => t.key.endsWith('_v_BB')));
});

test('mw deuce 4-max MTT 20: 69 / 121 / 126 and root pot 3.0', () => {
  const mw = makeMwAdapter(raw('sixmax_deuce_4max_mtt_20bb.json'), { sol: { family: 'mw', game: 'deuce', fmt: 'mtt', depth: 20, seats: 4 } });
  assert.deepEqual(mw.missingCounts(), { terminal: 69, closed: 121, pruned: 126 }, 'in-band opens 2.2 / 2 + open-jam');
  assert.equal(mw.node(mw.rootId)!.potBb, 3);
  assert.deepEqual(mw.betToMismatches(), []);
});

test('archie mw: pre1 impossible (not fallback)', () => {
  const f = raw('sixmax_archie_6max_cash_100bb.json');
  const mw = makeMwAdapter(f, { sol: { family: 'mw', game: 'archie', fmt: 'cash', depth: 100, seats: 6 } });
  const i = mw.rowsFor('pre').findIndex((r) => r.key === 'pre1');
  assert.ok(i >= 0);
  let seen = 0;
  for (const id of mw.allIds()) {
    const n = mw.node(id)!;
    assert.equal(n.rowStatus[i], 'impossible');
    seen++;
  }
  assert.ok(seen > 0);
});

test('mwBetting: fold to one seat → terminal; last call → closed; pot = ante + Σ invested', () => {
  const s = mwInitialState(3, 20, 1.5, 0);
  assert.equal(mwPot(s), 3);
  assert.equal(mwMissingChildState(s, 'fold', 0), 'pruned');
  assert.equal(mwMissingChildState({ ...s, numActive: 2, numToAct: 1, toAct: 1, folded: [true, false, false] }, 'fold', 0), 'terminal');
  assert.equal(mwMissingChildState({ ...s, numActive: 2, numToAct: 1, toAct: 2, folded: [true, false, false] }, 'call', 1), 'closed');
});

test('tdwalk: raisesLeft = cap − aggressive actions on the street (pre-draw blind not counted); 0 wherever no raise is offered', () => {
  const sum = raw('td_deuce_cash_100bb.json');
  const td = makeTdWalkAdapter(walkFile, { sol: TD, priors, priorsSource: 'borrowed', summary: sum }) as FhTreeAdapter;
  const rl = (toks: string[]) => { const r = td.resolve(toks); assert.equal(r.status, 'ok', toks.join('-')); return td.node(r.nodeId)!.raisesLeft; };
  assert.equal(rl([]), 3);
  assert.equal(rl(['r', 'r', 'r']), 0);
  assert.equal(rl(['c', 'x', 'd3', 'p']), 3, 'fresh street: bet + raise + raise');
  assert.equal(rl(['c', 'x', 'd3', 'd3', 'b', 'r']), 1, 'last possible raise');
  assert.equal(rl(['c', 'x', 'd3', 'd3', 'x', 'b', 'r', 'r']), 0, 'post-draw capped at b, r, r');
  let betting = 0;
  for (const id of td.allIds()) {
    const n = td.node(id);
    if (!n || n.kind !== 'bet') continue;
    betting++;
    const aggressive = n.actions.some((a) => a.family === 'aggressive' || a.family === 'allin');
    const facing = n.actions.some((a) => a.key === 'call' || a.family === 'fold');
    if (facing && !aggressive) assert.equal(n.raisesLeft, 0, `node ${id}: only call / fold but raisesLeft ${n.raisesLeft}`);
    if (aggressive) assert.ok((n.raisesLeft ?? 0) >= 1, `node ${id}: a raise is offered but raisesLeft ${n.raisesLeft}`);
    assert.equal(n.betUnitBb, n.street === 'bet2' || n.street === 'bet3' ? 2 : 1);
  }
  assert.ok(betting > 1000);
  // draw nodes: no raisesLeft; bet unit of the round they lead into
  assert.equal(td.node(td.resolve(['c', 'x']).nodeId)!.betUnitBb, 1);
  const d2 = td.node(td.resolve(['c', 'x', 'd3', 'd1', 'x', 'x']).nodeId)!;
  assert.equal(d2.street, 'draw2');
  assert.equal(d2.raisesLeft, undefined);
  assert.equal(d2.betUnitBb, 2);
});

test('tdwalk with the summary: all five §5.1 td certificates; committed chips add up to the pot', () => {
  const sum = raw('td_deuce_cash_100bb.json');
  const td = makeTdWalkAdapter(walkFile, { sol: TD, priors, priorsSource: 'borrowed', summary: sum }) as FhTreeAdapter;
  assert.deepEqual(td.certificates.map((c) => c.label), ['Nash gap (exploitability)', 'SB EV', 'CFR iterations', 'Cap 3 raises', 'Draw model: 1 draw (later draws pat)']);
  assert.equal(walk.certificates.length, 3, 'without the summary only the walk fields');
  for (const [f, ante] of [['tdwalk_deuce_cash_100bb.json', 0], ['tdwalk_badugi_mtt_10bb.json', 1.5]] as const) {
    const sol: SolutionId = { family: 'td', game: f.includes('badugi') ? 'badugi' : 'deuce', fmt: ante ? 'mtt' : 'cash', depth: ante ? 10 : 100 };
    const ad = makeTdWalkAdapter(raw(f), { sol, priors: null, priorsSource: 'none' }) as FhTreeAdapter;
    for (const id of ad.allIds()) {
      const n = ad.node(id)!;
      const c = ad.committedOf(id)!;
      assert.ok(Math.abs((n.potBb ?? 0) - ante - c[0] - c[1]) < 1e-6, `${f} node ${id}: pot ${n.potBb} vs committed ${c}`);
    }
  }
  for (const id of full.allIds()) {
    const n = full.node(id)!;
    const c = full.committedOf(id)!;
    assert.ok(Math.abs((n.potBb ?? 0) - 0.5 - c[0] - c[1]) < 1e-6, `full node ${id}: pot ${n.potBb} vs committed ${c} (+ the LP's dead 0.5)`);
  }
});

test('mw rows are normalized display copies (Σ σ = 1 at every node)', () => {
  const mw = makeMwAdapter(raw('sixmax_deuce_6max_cash_100bb.json'), { sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 } });
  const n = mw.node('588')!;
  for (const row of n.strategy) {
    const t = row.reduce((s, v) => s + v, 0);
    assert.ok(t === 0 || Math.abs(t - 1) < 1e-12, `row sums to ${t}`);
  }
});

test('priors are normalized to sum to 1 (shipped class_weights are rounded: deuce cash-100 sums to 1.0001)', async () => {
  const { priorsFrom } = await import('./common.ts');
  const spot = raw('cash_100bb.json');
  const rawSum = Object.values(spot.class_weights as Record<string, number>).reduce((a, b) => a + b, 0);
  const pre = makeHuPreAdapter(spot, { sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' }, fullExists: true });
  const p = pre.priors();
  assert.ok(p);
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-12, `pre priors sum to 1 (raw ${rawSum})`);
  // proportions are kept; impossible (0) and missing classes stay 0; absent weights → null
  const q = priorsFrom([{ slug: 'a' }, { slug: 'b' }, { slug: 'z' }], { a: 0.3, b: 0.7001 });
  assert.ok(q && Math.abs(q[0] / q[1] - 0.3 / 0.7001) < 1e-12 && q[2] === 0);
  assert.equal(priorsFrom([{ slug: 'a' }], null), null);
  const mw = makeMwAdapter(raw('sixmax_deuce_6max_cash_100bb.json'), { sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 } });
  const mp = mw.priors();
  assert.ok(mp && Math.abs(mp.reduce((a, b) => a + b, 0) - 1) < 1e-12, 'mw priors sum to 1');
});
