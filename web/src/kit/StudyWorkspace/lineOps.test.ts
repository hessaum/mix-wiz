import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huFixture, makeDerive, mwFixture } from '../nav/__fixtures__/tree.ts';
import { mixAlong } from '../nav/reach.ts';
import { backTokens, foldWinner, lastSeatAfter, lineEnd, offPathReason, onPathSiblings, popRedo, potNoun, previewSpot, pushRedo, randomLine, startAtSeat, stepPlace, stepsText, takeAt, trainDrill } from './lineOps.ts';

const hu = huFixture();
const d = makeDerive(hu);

test('takeAt re-branches at any step and keeps canonical tokens', () => {
  const r = hu.resolve(['r', 'c', 'd2']);
  assert.equal(r.status, 'ok');
  const cur = r.nodeId;
  const t1 = takeAt(hu, r.path, cur, 2, 3);
  assert.deepEqual(t1 && t1.kind === 'go' ? t1.tokens : null, ['r', 'c', 'd3']); // Shift+↓ style rewrite of BB's draw
  const t2 = takeAt(hu, r.path, cur, 0, 1);
  assert.deepEqual(t2 && t2.kind === 'go' ? t2.tokens : null, ['l']);
  const t3 = takeAt(hu, r.path, cur, 3, 0);
  assert.deepEqual(t3 && t3.kind === 'go' ? t3.tokens : null, ['r', 'c', 'd2', 'p']);
});

test('pruned children are blocked; closed children end the line', () => {
  const r = hu.resolve(['r', 'c', 'd2', 'p']);
  const blocked = takeAt(hu, r.path, r.nodeId, r.path.length, 0);
  assert.equal(blocked?.kind, 'blocked');
  const l = hu.resolve(['l']);
  const closed = takeAt(hu, l.path, l.nodeId, 1, 1);
  assert.equal(closed?.kind, 'end');
});

test('back / redo stack', () => {
  const r = hu.resolve(['r', 'c', 'd2']);
  assert.deepEqual(backTokens(hu, r.path), ['r', 'c']);
  assert.equal(backTokens(hu, []), null);
  const st = pushRedo([], ['r', 'c', 'd2']);
  const p = popRedo(st);
  assert.deepEqual(p.tokens, ['r', 'c', 'd2']);
  assert.equal(p.stack.length, 0);
});

test('random line is seeded, never pruned, never ends on a terminal', () => {
  const mixAt = (path: Parameters<typeof mixAlong>[1], node: Parameters<typeof mixAlong>[2]) => mixAlong(d, path, node);
  const a = randomLine(hu, mixAt, 42);
  const b = randomLine(hu, mixAt, 42);
  assert.deepEqual(a, b);
  for (let s = 1; s < 60; s++) {
    const p = randomLine(hu, mixAt, s);
    const end = hu.resolve(hu.tokensOf(p));
    assert.equal(end.status, 'ok');
    assert.notEqual(hu.node(end.nodeId)?.kind, 'terminal');
    for (const st of p) assert.notEqual(hu.node(st.nodeId)?.actions[st.actionIdx].child.state, 'pruned');
  }
});

test('@POS start folds to the seat', () => {
  const mw = mwFixture();
  const p = startAtSeat(mw, [], mw.rootId, 2);
  assert.deepEqual(p?.map((x) => x.token), ['f', 'f']);
  assert.equal(startAtSeat(mw, [], mw.rootId, 0)?.length, 0);
});

test('off-path reason names the never-taken action', () => {
  const r = hu.resolve(['r', 'c', 'p']);
  const why = offPathReason(hu, d, r.path);
  assert.equal(why, 'BB never stands pat in a single-raised pot');
  assert.equal(offPathReason(hu, d, hu.resolve(['r', 'c', 'd2']).path), null);
});

test('on-path siblings exclude the taken and never-taken actions', () => {
  const r = hu.resolve(['r', 'c', 'p']);
  const parent = hu.node(r.path[2].nodeId)!;
  const sib = onPathSiblings(hu, r.path, mixAlong(d, r.path.slice(0, 2), parent));
  assert.deepEqual(sib.map((x) => x.key), ['d2', 'd3']);
});

test('train drill and preview spots', () => {
  const dr = trainDrill({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, ['r', 'c'], 'BB', 0, {
    hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
    mode: { game: 'full', difficulty: 'standard', drawInput: 'count', input: 'actions', rng: 'off', pauseAfter: 'each', learning: false, autoNext: 'off', timebank: 0, handsPerSession: null },
    display: { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false },
  });
  assert.deepEqual(dr.start, { kind: 'line', tokens: ['r', 'c'] });
  assert.equal(dr.mode.game, 'spot');
  assert.deepEqual(dr.sol.depths, [100]);
  assert.equal(previewSpot([]), 'rfi');
  assert.equal(previewSpot(['r']), 'bb_3bet');
  assert.equal(previewSpot(['r', 'r']), 'opener_vs_3bet');
  assert.equal(previewSpot(['l', 'r']), 'opener_vs_iso');
  assert.equal(previewSpot(['r', 'c']), null);
});

test('random line always takes at least one step from the root (terminal children get no weight)', () => {
  const mixAt = (path: Parameters<typeof mixAlong>[1], node: Parameters<typeof mixAlong>[2]) => mixAlong(d, path, node);
  for (let s = 1; s < 200; s++) assert.ok(randomLine(hu, mixAt, s).length >= 1, `seed ${s}`);
});

test('readable steps, place words and fold winners', () => {
  assert.deepEqual(stepsText(hu, hu.resolve(['r', 'c', 'd2']).path), ['LP Open 2.5', 'BB Call', 'BB D2']);
  assert.equal(potNoun('Single-raised'), 'a single-raised pot');
  assert.equal(potNoun('All-in pre (raised)'), 'an all-in pot');
  assert.equal(potNoun('3-bet pot'), 'a 3-bet pot');
  const r = hu.resolve(['r', 'c', 'd2', 'p']);
  assert.equal(stepPlace(hu, r.path, 0), 'first in');
  assert.equal(stepPlace(hu, r.path, 1), 'vs open');
  assert.equal(stepPlace(hu, r.path, 3), 'in a single-raised pot');
  assert.equal(foldWinner(hu, hu.resolve(['r', 'f']).path), 'LP');
  const mw = mwFixture();
  const m2 = mw.node('m2')!;
  assert.equal(lastSeatAfter(mw, m2, m2.actions[2]), null); // 5 seats remain after CO folds
});

test('random line never takes an action the range plays 0% of the time, and stops when nothing played continues', () => {
  const mixAt = (path: Parameters<typeof mixAlong>[1], node: Parameters<typeof mixAlong>[2]) => mixAlong(d, path, node);
  for (let s = 1; s < 200; s++) {
    const p = randomLine(hu, mixAt, s);
    p.forEach((st, i) => {
      const n = hu.node(st.nodeId)!;
      const f = mixAt(p.slice(0, i), n)[st.actionIdx];
      assert.ok(f >= 0.0005, `seed ${s}: step ${i} (${st.token}) is played ${f}`);
    });
  }
  // every child rejected as off-path: the walk ends at the root instead of picking uniformly
  assert.deepEqual(randomLine(hu, mixAt, 7, 8, () => false), []);
  // no weight anywhere (a range that never reaches the node): no uniform fallback
  assert.deepEqual(randomLine(hu, (_p, n) => n.actions.map(() => 0), 7), []);
  // the predicate sees the candidate path: refusing 'r' leaves only limp at the root
  for (let s = 1; s < 40; s++) {
    const p = randomLine(hu, mixAt, s, 8, (path) => path[0]?.token !== 'r');
    if (p.length) assert.equal(p[0].token, 'l');
  }
});

test('lineEnd: a last token into a closed / terminal child without a node is an end, not a partial line', () => {
  const mw = mwFixture();
  const closed = lineEnd(mw, ['r3', 'c', 'c']);
  assert.equal(closed?.state, 'closed');
  assert.deepEqual(closed?.tokens, ['r3', 'c', 'c']);
  assert.equal(closed?.parent.length, 2);
  assert.equal(closed?.action.key, 'call');
  const over = lineEnd(mw, ['r3', 'c', 'f']);
  assert.equal(over?.state, 'terminal');
  assert.equal(lineEnd(mw, ['r3', 'c', 'r12']), null);          // pruned: not an end
  assert.equal(lineEnd(mw, ['r3', 'c']), null);                 // resolves fully
  assert.equal(lineEnd(mw, ['r3', 'zz', 'c']), null);           // stops short earlier
  assert.equal(lineEnd(mw, []), null);
  const hc = lineEnd(hu, ['l', 'x']);
  assert.equal(hc?.state, 'closed');
  assert.deepEqual(hc?.tokens, ['l', 'x']);
});
