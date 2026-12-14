// WP5 engine tests (SPEC §2.9.9 determinism, §2.9.3 dealing / hand ends, §2.9.5 grading in context) over a small
// synthetic heads-up tree shaped like the full-hand trees (LP = seat 0 / IP, BB = seat 1 / OOP).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActionView, NodeView, RowInfo, TreeAdapter } from '../../../contracts/node.ts';
import type { Drill } from '../../../contracts/practice.ts';
import { RANGE_UNRESOLVED, beginHand, heroAct, keptText, oppPostRange, resolveRangeText, skipHand, toHandRecord, withSuperseded } from './hand.ts';
import { PracticeSession } from './session.ts';
import { estimateAcceptance, heroSeatPool, scanEligible } from './sim.ts';
import { huPotType, mwPotType, tdPotType } from './potTypes.ts';
import { colexIndex, heuristicKeep, parseHand } from './cards.ts';
import type { DealSvc, EngineEnv } from './types.ts';
import { discardCheckText, feedbackDetail, honestTags, tableState } from './view.ts';
import { heuristicNote } from './notes.ts';

// ── synthetic tree ──
const PRE: RowInfo[] = ['pat8', 'draw1', 'draw2'].map((k) => ({ key: k, label: k, short: k, space: 'pre' }));
const POST: RowInfo[] = ['m0', 'm1', 'm2'].map((k, i) => ({ key: k, label: `tier ${i}`, short: `T${i}`, space: 'post' }));
const A = (key: string, label: string, family: ActionView['family'], level: number, to: string | null, state: ActionView['child']['state'] = 'node', token = key[0]): ActionView =>
  ({ key, token, label, short: label.slice(0, 3), family, level, sizeBb: null, potPct: null, srcIdx: 0, child: { state, id: to } });
const draws = (to: string, prefix: string): ActionView[] => [
  A('pat', 'Pat', 'draw', 0, to, 'node', 'p'), A('d1', 'Draw 1', 'draw', 1, to, 'node', 'd1'), A('d2', 'Draw 2', 'draw', 2, to, 'node', 'd2'), A('d3', 'Draw 3', 'draw', 3, to, 'node', 'd3'),
].map((a) => ({ ...a, child: { state: 'node' as const, id: `${prefix}${a.level}` } }));

const nodes = new Map<string, NodeView>();
function N(id: string, p: Partial<NodeView> & Pick<NodeView, 'street' | 'kind' | 'actions' | 'strategy'>, seat: number | null, pot: number, post = false): void {
  const rows = post ? POST : PRE;
  nodes.set(id, { id, actor: seat == null ? null : { seat, label: seat === 0 ? 'LP' : 'BB' }, potBb: pot, toCallBb: null, rows, ev: null,
    rowStatus: p.strategy.map((r) => (Math.max(...r) > 0.005 ? 'on' : 'off')), notes: [], ...p });
}
N('root', { street: 'pre', kind: 'bet', actions: [A('open', 'Open 2.5', 'aggressive', 3, 'bb'), A('fold', 'Fold', 'fold', 0, 't0', 'terminal')], strategy: [[1, 0], [0.8, 0.2], [0.5, 0.5]] }, 0, 1.5);
N('bb', { street: 'pre', kind: 'bet', actions: [A('call', 'Call 2.5', 'passive', 0, 'bbd'), A('fold', 'Fold', 'fold', 0, 't1', 'terminal')], strategy: [[1, 0], [1, 0], [0.7, 0.3]] }, 1, 4);
N('bbd', { street: 'draw1', kind: 'draw', actions: draws('', 'lpd'), strategy: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0.6, 0.4]] }, 1, 5.5);
for (let k = 0; k < 4; k++) {
  N(`lpd${k}`, {
    street: 'draw1', kind: 'draw', actions: draws('', `post${k}_`), strategy: [[1, 0, 0, 0], [0.25, 0.75, 0, 0], [0, 0, 1, 0]],
    ev: [[3.25, 1.39, 0.31, -0.25], [0.4, 0.5, 0.1, -0.5], [-1, -0.8, 0.2, -0.4]],
  }, 0, 5.5);
  for (let m = 0; m < 4; m++) {
    N(`post${k}_${m}`, { street: 'bet1', kind: 'bet', actions: [A('bet:75', 'Bet 4.1 (75% pot)', 'aggressive', 3, `pc${k}${m}`, 'node', 'b75'), A('check', 'Check', 'passive', 0, `px${k}${m}`, 'node', 'x')], strategy: [[0.9, 0.1], [0.5, 0.5], [0.1, 0.9]] }, 1, 5.5, true);
    N(`pc${k}${m}`, { street: 'bet1', kind: 'bet', actions: [A('call', 'Call 4.1', 'passive', 0, 'sd', 'terminal'), A('fold', 'Fold', 'fold', 0, 'tf', 'terminal')], strategy: [[1, 0], [0.6, 0.4], [0.2, 0.8]] }, 0, 9.6, true);
    N(`px${k}${m}`, { street: 'bet1', kind: 'bet', actions: [A('check', 'Check', 'passive', 0, 'sd', 'terminal'), A('bet:50', 'Bet 2.8 (50% pot)', 'aggressive', 2, 'p2', 'pruned', 'b50')], strategy: [[0.7, 0.3], [0.8, 0.2], [1, 0]] }, 0, 5.5, true);
  }
}
for (const t of ['t0', 't1', 'tf']) nodes.set(t, { id: t, street: 'pre', kind: 'terminal', actor: null, potBb: 1.5, toCallBb: null, rows: PRE, actions: [], strategy: [], ev: null, rowStatus: [], notes: [], terminal: { reason: 'fold' } });
nodes.set('sd', { id: 'sd', street: 'bet1', kind: 'terminal', actor: null, potBb: 13.7, toCallBb: null, rows: POST, actions: [], strategy: [], ev: null, rowStatus: [], notes: [], terminal: { reason: 'showdown' } });
// LP draw node children all point to post nodes keyed by BB draw count k and LP count m
for (let k = 0; k < 4; k++) nodes.get(`lpd${k}`)?.actions.forEach((a) => { a.child = { state: 'node', id: `post${k}_${a.level}` }; });
nodes.get('bbd')?.actions.forEach((a) => { a.child = { state: 'node', id: `lpd${a.level}` }; });

const adapter: TreeAdapter = {
  sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, key: 'hu:deuce:cash:100:full', file: 'fixture', rootId: 'root',
  seats: [{ idx: 0, label: 'LP', stackBb: 100 }, { idx: 1, label: 'BB', stackBb: 100 }],
  rowsFor: (s) => (s === 'pre' ? PRE : POST), priors: () => [0.2, 0.3, 0.5], node: (id) => nodes.get(id) ?? null,
  children: (id) => (nodes.get(id)?.actions ?? []).map((a) => ({ action: a, childId: a.child.id })), parentOf: () => null,
  resolve: (tokens) => {
    let id = 'root';
    const path = [];
    for (const t of tokens) {
      const n = nodes.get(id);
      const i = n?.actions.findIndex((a) => a.token === t) ?? -1;
      if (!n || i < 0) return { path, nodeId: id, consumed: path.length, status: 'partial' as const };
      path.push({ nodeId: id, actionIdx: i, token: t });
      id = n.actions[i].child.id ?? id;
    }
    return { path, nodeId: id, consumed: path.length, status: 'ok' as const };
  },
  tokensOf: (p) => p.map((s) => s.token), certificates: [],
  capabilities: { ev: true, priors: 'file', postModel: true, equity: 'model', views: [], tabs: [], reports: [], grading: 'ev', oppDrawSelector: 'full' },
};
const cardModel = { pre_prior: [0.2, 0.3, 0.5], transition: { t: [0, 1, 2].map(() => [0, 1, 2, 3].map(() => [0.3, 0.4, 0.3])) }, equity: { share: [[0.5, 0.7, 0.9], [0.3, 0.5, 0.7], [0.1, 0.3, 0.5]] }, abstraction_version: 2 };

// fake real-card services: deterministic hands per class / tier
const HANDS: Record<string, string[]> = { 'pre0': ['8s5d4c3h2s', '8c6d4h3s2c'], 'pre1': ['7s5d4c3hKs', '8s6d5c3hQd'], 'pre2': ['7s5d4cKhQs', '9s7dJcKhQs'], post0: ['7s5d4c3h2s'], post1: ['8s6d4c3h2s'], post2: ['KsQdJc9h8s'] };
const deal: DealSvc = {
  sampleHand: async (_g, kind, row, seed) => { const l = HANDS[`${kind}${row}`]; return l ? parseHand(l[seed % l.length]) : null; },
  classify: async (_g, cards) => ({ pre: 0, post: cards.some((c) => c[0] === 'K') ? 2 : cards.some((c) => c[0] === '8') ? 1 : 0 }),
  rankKeeps: async (game, hand) => [0, 1, 2, 3].map((k) => { const keep = heuristicKeep(game, hand, k); return { keep, discard: hand.filter((c) => !keep.includes(c)), k, equity: 0.5 - k / 10 }; }),
};
const env: EngineEnv = { solKey: adapter.key, family: 'hu', game: 'deuce', adapter, derive: null, cardModel, cardModelBorrowed: false, realCards: true, deal, examples: null };

const baseDrill = (p: Partial<Drill> = {}): Drill => ({
  id: 'preset:hu-draw-srp', version: 1, name: 'SRP draws', tags: [], createdAt: 0, updatedAt: 0, builtIn: true,
  sol: { family: 'hu', game: 'deuce', fmt: 'cash', depths: [100], src: 'full' },
  start: { kind: 'street', street: 'draw1', potTypes: ['srp'] }, hero: { seats: ['LP', 'BB'], alternate: true },
  hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
  mode: { game: 'spot', difficulty: 'grouped', drawInput: 'count', input: 'actions', rng: 'off', pauseAfter: 'mistake', learning: false, autoNext: 'off', timebank: 0, handsPerSession: 25 },
  display: { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false }, ...p,
});

const sig = (h: Awaited<ReturnType<typeof beginHand>>) => (h.ok ? `${h.hand.heroSeat}|${h.hand.nodeId}|${h.hand.heroCards?.join('')}|${h.hand.seats.map((s) => `${s.preRow}/${s.postRow}/${s.draws.join('')}`).join(',')}` : 'x');

test('determinism: seed 42 gives identical first 10 hands, seat alternation included', async () => {
  const d = baseDrill();
  const a: string[] = [];
  const b: string[] = [];
  for (let i = 0; i < 10; i++) a.push(sig(await beginHand(env, d, { idx: i, sessionSeed: 42, depth: 100 })));
  for (let i = 0; i < 10; i++) b.push(sig(await beginHand(env, d, { idx: i, sessionSeed: 42, depth: 100 })));
  assert.deepEqual(a, b);
  assert.deepEqual(a.map((s) => s.split('|')[0]), ['0', '1', '0', '1', '0', '1', '0', '1', '0', '1']);
  // a different seed deals differently
  const c: string[] = [];
  for (let i = 0; i < 10; i++) c.push(sig(await beginHand(env, d, { idx: i, sessionSeed: 43, depth: 100 })));
  assert.notDeepEqual(a, c);
  // every start is a draw1 decision of the hero in a single-raised pot
  for (const s of a) { const node = s.split('|')[1]; assert.ok(node === 'bbd' || node.startsWith('lpd'), node); }
});

test('same drill + seed + answers ⇒ identical hands through a session', async () => {
  const run = async () => {
    let t = 0;
    const out: string[] = [];
    const s = new PracticeSession(baseDrill({ mode: { ...baseDrill().mode, handsPerSession: 6 } }), 42, { loadEnv: async () => env, now: () => (t += 1000), newId: (p) => `${p}-${t}` });
    await s.start();
    for (let i = 0; i < 6; i++) {
      await s.act({ kind: 'drawCount', k: 1 });
      const v = s.getSnapshot();
      out.push(`${v.hand?.heroCards?.join('')}|${v.feedback?.grade}|${v.hand?.end?.kind}`);
      await s.next();
    }
    return { out, rec: s.getSnapshot().record };
  };
  const x = await run();
  const y = await run();
  assert.deepEqual(x.out, y.out);
  assert.equal(x.rec.hands, 6);
  assert.equal(x.rec.decisions, 6);
});

test('count mode: pressing 1 at the LP draw grades "Draw 1" with a card-model keep', async () => {
  const d = baseDrill({ hero: { seats: ['LP'], alternate: false } });
  const h = await beginHand(env, d, { idx: 0, sessionSeed: 42, depth: 100 });
  assert.ok(h.ok);
  assert.ok(h.hand.nodeId.startsWith('lpd'));
  const after = await heroAct(env, h.hand, { kind: 'drawCount', k: 1 }, { ms: 1200 });
  const dec = after.decisions[0];
  assert.equal(dec.gradedAs, 'Draw 1');
  assert.equal(dec.chosen, 'd1');
  assert.equal(dec.decisionType, 'draw');
  assert.equal(dec.basis, 'ev');
  assert.ok(dec.grade != null);
  assert.match(keptText(env, after, 0) ?? '', /^kept .+ \(card-model pick\)$/);
  assert.equal(after.status, 'ended'); // spot mode: one decision
  assert.equal(after.heroDraws[0].discarded.length, 1);
  assert.equal(after.heroCards?.length, 5);
});

test('acceptance numbers in context: Pat-class row choosing D1 at the LP draw is a Blunder (−100)', async () => {
  const d = baseDrill({ hero: { seats: ['LP'], alternate: false }, hands: { ...baseDrill().hands, classes: ['pat8'] } });
  const h = await beginHand(env, d, { idx: 0, sessionSeed: 7, depth: 100 });
  assert.ok(h.ok);
  const after = await heroAct(env, h.hand, { kind: 'drawCount', k: 1 }, { ms: 0 });
  const dec = after.decisions[0];
  assert.equal(dec.rowKey, 'pat8');
  assert.equal(dec.grade, 'blunder');
  assert.equal(dec.score, -100);
  assert.equal(dec.lossBb, 1.86);
  assert.equal(dec.freqDiff, 1);
});

test('skip and reveal are unscored; full-hand mode plays to showdown or fold; pruned lines end the hand', async () => {
  const d = baseDrill();
  const h = await beginHand(env, d, { idx: 0, sessionSeed: 42, depth: 100 });
  assert.ok(h.ok);
  const sk = skipHand(env, h.hand, 10);
  assert.equal(sk.decisions[0].unscored, 'skipped');
  assert.equal(sk.end?.kind, 'skipped');
  const rv = await heroAct(env, h.hand, { kind: 'drawCount', k: 0 }, { ms: 0, revealed: true });
  assert.equal(rv.decisions[0].unscored, 'revealed');
  assert.equal(rv.decisions[0].grade, null);

  const full = baseDrill({ start: { kind: 'root' }, hero: { seats: ['LP'], alternate: false }, mode: { ...baseDrill().mode, game: 'full', difficulty: 'standard' } });
  const kinds = new Set<string>();
  for (let i = 0; i < 30; i++) {
    const r = await beginHand(env, full, { idx: i, sessionSeed: 5, depth: 100 });
    assert.ok(r.ok);
    let st = r.hand;
    for (let g = 0; g < 10 && st.status === 'hero'; g++) {
      const node = adapter.node(st.nodeId) as NodeView;
      const pick = node.kind === 'draw' ? { kind: 'drawCount' as const, k: 0 as const } : { kind: 'action' as const, key: node.actions[node.actions.length - 1].key === 'fold' && g === 0 ? node.actions[0].key : node.actions[node.actions.length - 1].key };
      st = await heroAct(env, st, pick, { ms: 0 });
    }
    assert.equal(st.status, 'ended');
    kinds.add(st.end?.kind ?? '');
    if (st.end?.kind === 'showdown') assert.ok(st.end.heroNetBb != null && /card-model share/.test(st.end.text));
    if (st.end?.kind === 'pruned') assert.match(st.end.text, /pruned below 0\.4% reach/);
    assert.ok(st.villainText[0].startsWith('Opponent (solver, class-level): '));
  }
  assert.ok(kinds.has('showdown') || kinds.has('fold') || kinds.has('pruned'));
});

test('builder scan and acceptance estimate', () => {
  const scan = scanEligible(env, baseDrill());
  assert.equal(scan.eligible, 5); // bbd + lpd0..3
  assert.deepEqual(scan.bySeat, { BB: 1, LP: 4 });
  const acc = estimateAcceptance(env, baseDrill(), 400);
  assert.ok(acc > 0.3 && acc < 1, String(acc));
  const none = scanEligible(env, baseDrill({ start: { kind: 'street', street: 'draw1', potTypes: ['3bet'] } }));
  assert.equal(none.eligible, 0);
});

test('pot types', () => {
  assert.equal(huPotType(['r', 'c']), 'srp');
  assert.equal(huPotType(['l', 'x']), 'limp');
  assert.equal(huPotType(['l', 'r', 'c']), 'limp-iso');
  assert.equal(huPotType(['r', 'r', 'c']), '3bet');
  assert.equal(huPotType(['l', 'r', 'r', 'c']), 'limp-3bet');
  assert.equal(huPotType(['r', 'r', 'r', 'c']), '4bet');
  assert.equal(huPotType(['r', 'a', 'c']), 'allin');
  assert.equal(tdPotType(['c', 'x']), 'c-x');
  assert.equal(tdPotType(['c', 'r', 'c']), 'c-r-c');
  assert.equal(tdPotType(['r', 'c']), 'r-c');
  assert.equal(tdPotType(['r', 'r', 'c']), 'r-r-c');
  assert.equal(tdPotType(['r', 'r', 'r', 'c']), 'capped');
  assert.equal(mwPotType([{ seat: 0, family: 'fold' }, { seat: 1, family: 'fold' }], 2), 'unopened');
  assert.equal(mwPotType([{ seat: 0, family: 'aggressive' }, { seat: 1, family: 'fold' }], 2), 'vs-open');
  assert.equal(mwPotType([{ seat: 0, family: 'aggressive' }, { seat: 1, family: 'passive' }], 2), 'squeeze');
  assert.equal(mwPotType([{ seat: 0, family: 'aggressive' }, { seat: 1, family: 'aggressive' }], 2), 'cold-4bet');
  assert.equal(mwPotType([{ seat: 2, family: 'aggressive' }, { seat: 5, family: 'aggressive' }], 2), 'vs-3bet');
});

test('cards: colex vectors (§0.3) and heuristic keep', () => {
  assert.equal(colexIndex(parseHand('7c5d4h3s2c') ?? []), 16360);
  assert.equal(colexIndex(parseHand('8c7d4h3s2c') ?? []), 48630);
  assert.equal(colexIndex(parseHand('Kc7d4h3s2c') ?? []), 1092134);
  assert.equal(colexIndex(parseHand('AcAdAhAsKc') ?? []), 2598956);
  assert.deepEqual(heuristicKeep('deuce', parseHand('9s7d5c4h2c') ?? [], 1).sort(), ['2c', '4h', '5c', '7d']);
  assert.deepEqual(heuristicKeep('a5', parseHand('Kc4d3h2sAc') ?? [], 1).sort(), ['2s', '3h', '4d', 'Ac']);
  assert.deepEqual(heuristicKeep('high', parseHand('AsAd7c4h2c') ?? [], 3).sort(), ['Ad', 'As']);
});

test('multiway: a pruned child stops the hand "Line continues — not exported" with end kind pruned (decision graded)', async () => {
  const rows = PRE;
  const mwNodes = new Map<string, NodeView>();
  mwNodes.set('r', { id: 'r', street: 'pre', kind: 'bet', actor: { seat: 0, label: 'UTG' }, potBb: 1.5, toCallBb: 1, rows, ev: null, rowStatus: ['on', 'on', 'on'], notes: [],
    actions: [A('fold', 'Fold', 'fold', 0, 't', 'terminal'), A('raise:2', 'Raise 2.5', 'aggressive', 2, null, 'pruned', 'r2')], strategy: [[0.3, 0.7], [0.5, 0.5], [0.9, 0.1]],
    betting: { invested: [0, 0, 0.5, 1], betTo: 1, active: [true, true, true, true], toAct: 0, anteBb: 0 } });
  mwNodes.set('t', { id: 't', street: 'pre', kind: 'terminal', actor: null, potBb: 1.5, toCallBb: null, rows, actions: [], strategy: [], ev: null, rowStatus: [], notes: [], terminal: { reason: 'fold' } });
  const mwAdapter: TreeAdapter = { ...adapter, sol: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 4 }, key: 'mw:deuce:cash:100:4', rootId: 'r',
    seats: ['UTG', 'BTN', 'SB', 'BB'].map((label, idx) => ({ idx, label, stackBb: 100 })), node: (id) => mwNodes.get(id) ?? null,
    capabilities: { ...adapter.capabilities, grading: 'freq', ev: false } };
  const mwEnv: EngineEnv = { ...env, solKey: mwAdapter.key, family: 'mw', adapter: mwAdapter, cardModel: null, realCards: false, deal: null };
  const d = baseDrill({ sol: { family: 'mw', game: 'deuce', fmt: 'cash', depths: [100], seats: 4 }, start: { kind: 'street', street: 'pre', potTypes: ['unopened'] }, hero: { seats: ['UTG'], alternate: false }, mode: { ...baseDrill().mode, game: 'full', difficulty: 'standard' } });
  const h = await beginHand(mwEnv, d, { idx: 0, sessionSeed: 3, depth: 100 });
  assert.ok(h.ok);
  const after = await heroAct(mwEnv, h.hand, { kind: 'action', key: 'raise:2' }, { ms: 0 });
  assert.equal(after.status, 'ended');
  assert.equal(after.end?.kind, 'pruned');
  assert.match(after.end?.text ?? '', /^Line continues — not exported \(public reach below 0\.03%\); the practice hand stops here \(no showdown\)/);
  assert.deepEqual(after.unscoredExtra, ['pruned']);
  assert.equal(after.decisions[0].basis, 'freq');
  assert.ok(after.decisions[0].grade != null, 'the decision that led to the pruned line is graded');
});

test('Badugi Triple Draw: class-level dealing (no real cards, no card model)', async () => {
  const tdAdapter: TreeAdapter = { ...adapter, sol: { family: 'td', game: 'badugi', fmt: 'cash', depth: 100 }, key: 'td:badugi:cash:100', seats: [{ idx: 0, label: 'SB', stackBb: 100 }, { idx: 1, label: 'BB', stackBb: 100 }] };
  const tdEnv: EngineEnv = { ...env, solKey: tdAdapter.key, family: 'td', game: 'badugi', adapter: tdAdapter, cardModel: null, realCards: false, deal: null, examples: null };
  const d = baseDrill({ sol: { family: 'td', game: 'badugi', fmt: 'cash', depths: [100] }, start: { kind: 'root' }, hero: { seats: ['SB', 'BB'], alternate: true }, mode: { ...baseDrill().mode, game: 'full' } });
  const h = await beginHand(tdEnv, d, { idx: 0, sessionSeed: 1, depth: 100 });
  assert.ok(h.ok);
  assert.equal(h.hand.cardsKind, 'none');
  assert.equal(h.hand.heroCards, null);
  assert.ok(h.hand.heroClassStart.length > 0);
});

// ── fixes after verification (WP5) ──
test('a hero seat with no eligible start is skipped at deal time (every hand deals)', async () => {
  // LP's draw nodes are off-path: only BB can start at the draw
  const offEnv: EngineEnv = {
    ...env,
    derive: {
      offPath: (path: { nodeId: string }[]) => (path.some((p) => p.nodeId === 'bbd') ? 'A' : 'on'),
      reachAlong: () => ({ pre: new Float64Array([1, 1, 1]), post: null, model: false }),
    } as unknown as EngineEnv['derive'],
  };
  const d = baseDrill();
  const scan = scanEligible(offEnv, d);
  assert.equal(scan.bySeat.LP ?? 0, 0);
  assert.ok((scan.bySeat.BB ?? 0) > 0);
  assert.deepEqual(heroSeatPool(offEnv, d), ['BB']);
  for (const seed of [1, 42]) for (let i = 0; i < 4; i++) {
    const r = await beginHand(offEnv, d, { idx: i, sessionSeed: seed, depth: 100 });
    assert.ok(r.ok, r.ok ? '' : r.reason);
    assert.equal(r.hand.heroSeat, 1);
  }
});

test('a $saved: range filter fails the deal with a reason instead of being ignored', async () => {
  const d = baseDrill({ hands: { ...baseDrill().hands, range: '$saved:abc' } });
  const r = await beginHand(env, d, { idx: 0, sessionSeed: 1, depth: 100 });
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /saved/i);
});

test('$saved:<id> resolves through env.savedRange (same game only) and deals like the pasted text', async () => {
  const lib: Record<string, { game: string; text: string }> = { r1: { game: 'deuce', text: '#pat8' }, r2: { game: 'a5', text: '#pat8' }, r3: { game: 'deuce', text: '$saved:r1' } };
  const savedRange = (id: string, game: string) => (lib[id] && lib[id].game === game ? lib[id].text : null);
  const withLib: EngineEnv = { ...env, savedRange };
  assert.equal(resolveRangeText(withLib, '  $saved:r1 '), '#pat8');
  assert.equal(resolveRangeText(withLib, '#pat9'), '#pat9');
  assert.equal(resolveRangeText(withLib, '  '), null);
  assert.equal(resolveRangeText(withLib, '$saved:r2'), RANGE_UNRESOLVED, 'another game\'s range');
  assert.equal(resolveRangeText(withLib, '$saved:r3'), RANGE_UNRESOLVED, 'no nested references');
  assert.equal(resolveRangeText(withLib, '$saved:nope'), RANGE_UNRESOLVED);
  const saved = await beginHand(withLib, baseDrill({ hands: { ...baseDrill().hands, range: '$saved:r1' } }), { idx: 0, sessionSeed: 5, depth: 100 });
  const pasted = await beginHand(withLib, baseDrill({ hands: { ...baseDrill().hands, range: '#pat8' } }), { idx: 0, sessionSeed: 5, depth: 100 });
  assert.ok(pasted.ok, pasted.ok ? '' : pasted.reason);
  assert.equal(saved.ok, pasted.ok);
  if (saved.ok && pasted.ok) assert.deepEqual(saved.hand.heroCards, pasted.hand.heroCards);
  const missing = await beginHand(withLib, baseDrill({ hands: { ...baseDrill().hands, range: '$saved:r2' } }), { idx: 0, sessionSeed: 5, depth: 100 });
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? '' : missing.reason, /saved Lab range/);
});

test('toHandRecord writes env.fileHash (Review stale-solution notice) and omits it when unknown', async () => {
  const r = await beginHand(env, baseDrill(), { idx: 0, sessionSeed: 2, depth: 100 });
  assert.ok(r.ok);
  if (!r.ok) return;
  const sol = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' } as const;
  assert.equal(toHandRecord({ ...env, fileHash: 'f.json#abc' }, r.hand, 's', sol, 1, 'h').fileHash, 'f.json#abc');
  assert.equal('fileHash' in toHandRecord(env, r.hand, 's', sol, 1, 'h'), false);
});

test('the opponent post-draw range comes from reach and the draw model, never from the dealt tier', async () => {
  const withDerive: EngineEnv = { ...env, derive: { offPath: () => 'on', reachAlong: () => ({ pre: new Float64Array([0.2, 0.3, 0.5]), post: null, model: false }) } as unknown as EngineEnv['derive'] };
  const d = baseDrill({ hero: { seats: ['BB'], alternate: false } });
  const h = await beginHand(withDerive, d, { idx: 0, sessionSeed: 3, depth: 100 });
  assert.ok(h.ok);
  const node = adapter.node(h.hand.nodeId) as NodeView;
  const r = oppPostRange(withDerive, h.hand, node.actions.findIndex((a) => a.level === 1));
  assert.ok(r);
  assert.ok((r as number[]).filter((x) => x > 0).length > 1, `not one-hot: ${JSON.stringify(r)}`);
  assert.ok(Math.abs((r as number[]).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('hinted decisions keep grade and score (flagged hinted); Rewind keeps the replaced decision in the record', async () => {
  const d = baseDrill({ hero: { seats: ['LP'], alternate: false } });
  const h = await beginHand(env, d, { idx: 0, sessionSeed: 42, depth: 100 });
  assert.ok(h.ok);
  const hinted = await heroAct(env, h.hand, { kind: 'drawCount', k: 1 }, { ms: 0, hinted: true });
  assert.equal(hinted.decisions[0].unscored, 'hinted');
  assert.ok(hinted.decisions[0].grade != null && hinted.decisions[0].score != null);

  let t = 0;
  const s = new PracticeSession(d, 42, { loadEnv: async () => env, now: () => (t += 1000), newId: (p) => `${p}-${t}` });
  await s.start();
  const cards0 = s.getSnapshot().hand?.heroCards?.join('');
  await s.act({ kind: 'drawCount', k: 1 });
  const first = s.getSnapshot().hand?.decisions[0];
  assert.ok(first?.grade != null);
  assert.equal(s.getSnapshot().hand?.decInfo[0]?.cards?.join(''), cards0, 'decision-time cards are the pre-draw hand');
  assert.ok(s.rewind());
  await s.act({ kind: 'drawCount', k: 0 });
  const st = s.getSnapshot().hand;
  assert.ok(st);
  const all = withSuperseded(st);
  assert.equal(all.length, 2);
  assert.equal(all[0], first);
  assert.equal(all[1].unscored, 'retried');
});

test('close decisions store action keys, so the heuristic note shows (§2.9.4)', async () => {
  const saved = [0, 1, 2, 3].map((k) => nodes.get(`lpd${k}`)?.ev);
  // draw1 row: Pat 0.48 vs Draw 1 0.50 → Δ 0.02 < INDIFF_BB, both in support (25% / 75%)
  for (let k = 0; k < 4; k++) { const n = nodes.get(`lpd${k}`) as NodeView; n.ev = [[3.25, 1.39, 0.31, -0.25], [0.48, 0.5, 0.1, -0.5], [-1, -0.8, 0.2, -0.4]]; }
  try {
    const d = baseDrill({ hero: { seats: ['LP'], alternate: false }, hands: { ...baseDrill().hands, classes: ['draw1'] } });
    const h = await beginHand(env, d, { idx: 0, sessionSeed: 3, depth: 100 });
    assert.ok(h.ok);
    const after = await heroAct(env, h.hand, { kind: 'drawCount', k: 1 }, { ms: 0 });
    const dec = after.decisions[0];
    assert.equal(dec.rowKey, 'draw1');
    assert.deepEqual(dec.close, { a: 'd1', b: 'pat', deltaBb: 0.02 });
    const fd = feedbackDetail(env, after, 0);
    assert.ok(fd.note && /made hand|one-card draw/.test(fd.note), `note: ${fd.note}`);
    // records stored before the fix hold labels: the note still resolves
    const legacy = { ...after, decisions: [{ ...dec, close: { a: 'Draw 1', b: 'Pat', deltaBb: 0.02 } }] };
    assert.equal(feedbackDetail(env, legacy, 0).note, fd.note);
  } finally {
    for (let k = 0; k < 4; k++) (nodes.get(`lpd${k}`) as NodeView).ev = saved[k] ?? null;
  }
});

test('table HUD: an unopened LP decision with a Limp prices the limp even when the node stores toCallBb 0', async () => {
  const h = await beginHand(env, baseDrill(), { idx: 0, sessionSeed: 42, depth: 100 });
  assert.ok(h.ok);
  nodes.set('limproot', { id: 'limproot', street: 'pre', kind: 'bet', actor: { seat: 0, label: 'LP' }, potBb: 1.5, toCallBb: 0, rows: PRE, ev: null, rowStatus: ['on', 'on', 'on'], notes: [],
    actions: [A('open', 'Open to 2.5', 'aggressive', 3, 'bb'), A('limp', 'Limp', 'passive', 0, 'bb'), A('fold', 'Fold', 'fold', 0, 't0', 'terminal')], strategy: [[1, 0, 0], [0.5, 0.5, 0], [0, 0.5, 0.5]] });
  try {
    const seats = h.hand.seats.map((x) => ({ ...x, invested: x.seat === 0 ? 0 : 1, folded: false, draws: [], postRow: null }));
    const st = { ...h.hand, nodeId: 'limproot', status: 'hero' as const, heroSeat: 0, seats, pot: 1.5 };
    assert.equal(tableState(env, st, { discards: [], paused: false, showClassLabel: false }).toCall, 1);
    // a check-or-bet node (no call / limp) keeps its 0
    const bbNode = nodes.get('limproot') as NodeView;
    bbNode.actions = [A('bet', 'Bet', 'aggressive', 3, 'bb'), A('check', 'Check', 'passive', 0, 'bb')];
    assert.equal(tableState(env, { ...st, seats: seats.map((x) => ({ ...x, invested: 1 })) }, { discards: [], paused: false, showClassLabel: false }).toCall, 0);
  } finally {
    nodes.delete('limproot');
  }
});

test('TD borrowed tags apply only to class-level (illustrative) dealing', () => {
  const td = { ...env, family: 'td' as const };
  const post = { street: 'bet1' as const, rowKey: 'm1' };
  assert.deepEqual(honestTags(td, post, 'illustrative').map((t) => t.caption), ['class priors', 'post-draw tiers']);
  assert.deepEqual(honestTags(td, post, 'real'), []);
  assert.deepEqual(honestTags(td, { street: 'pre', rowKey: 'pat8' }, 'illustrative').map((t) => t.caption), ['class priors']);
});

test('Discard check: same ranks with other suits prints both keeps with suits', () => {
  const base = { k: 3, bestK: 3, source: 'model' as const, bestDiscard: ['8c', 'Tc', 'As'] };
  const sameRanks = discardCheckText({ ...base, userKeep: ['8c', 'Tc'], bestKeep: ['Ts', '8h'], userEq: 0.393, bestEq: 0.399 }, 'deuce');
  assert.match(sameRanks, /^same ranks, different suits: best D3 keeps T♠ 8♥, you kept T♣ 8♣ · suit choice: \+0\.6% equity/);
  assert.doesNotMatch(sameRanks, /\(keep T-8\)/);
  const other = discardCheckText({ ...base, userKeep: ['8c', 'Kc'], bestKeep: ['Ts', '8h'], userEq: 0.3, bestEq: 0.4 }, 'deuce');
  assert.match(other, /^best D3 throws 8♣ T♣ A♠ \(keep T-8\) · equity 40\.0% vs yours 30\.0%$/);
  assert.match(discardCheckText({ ...base, userKeep: ['Ts', '8h'], bestKeep: ['8h', 'Ts'], userEq: 0.4, bestEq: 0.4 }, 'deuce'), /^your keep T-8 is the best Draw 3$/);
});

test('heuristic note: raise vs call and bet vs check get their own sentence', () => {
  const raiseCall = heuristicNote('deuce', 'bet', { key: 'r8.5', family: 'aggressive' }, { key: 'call', family: 'passive' });
  assert.ok(raiseCall && /Raising and flatting/.test(raiseCall), `raise/call: ${raiseCall}`);
  assert.doesNotMatch(raiseCall ?? '', /checking/);
  const betCheck = heuristicNote('deuce', 'bet', { key: 'check', family: 'passive' }, { key: 'b100', family: 'aggressive' });
  assert.ok(betCheck && /checking behind/.test(betCheck), `bet/check: ${betCheck}`);
  assert.equal(heuristicNote('deuce', 'bet', { key: 'fold', family: 'fold' }, { key: 'call', family: 'passive' })?.startsWith('Calling and folding'), true);
});
