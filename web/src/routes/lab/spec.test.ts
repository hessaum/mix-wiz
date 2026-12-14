// Lab situation grammar (SPEC §1.3.1, §2.8; acceptance S14 and the WP8 card).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePlayer, formatPlayer, parseLabParams, labParams, policyHeader, policyText, effectivePolicy, parseClauses, formatClauses,
  predictExact, buildRequest, queryText, parseCardList, rankString, parseNodeRef, runBlocker, autoRunOn,
  labBlocker, isInputError, engineResolvedKeep,
} from './spec.ts';

test('S14: p1=h:7s5d4c3h9s~f1 & p2=c:pat8,pat9~pat → "P1 fixed D1 · P2 pat"', () => {
  const { state, issues } = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s~f1', p2: 'c:pat8,pat9~pat', dr: '1', seed: '1' }, 'deuce');
  assert.deepEqual(issues, []);
  assert.equal(policyHeader(state), 'P1 fixed D1 · P2 pat');
  assert.deepEqual(labParams(state), { g: 'deuce', p1: 'h:7s5d4c3h9s~f1', p2: 'c:pat8,pat9~pat', dr: '1', seed: '1' });
});

test('kept/discards form: P1 "keep 7-5-4-3", P2 "natural (pat)"', () => {
  const { state } = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h/9s', p2: 'c:pat8,pat9', dr: '1' }, 'deuce');
  const p1 = state.players[0];
  assert.equal(p1.kind, 'hand');
  assert.deepEqual(p1.kind === 'hand' && p1.discards, ['9s']);
  assert.equal(policyHeader(state), 'P1 keep 7-5-4-3 · P2 natural (pat)');
  // the "/" form round-trips without an explicit policy
  assert.equal(formatPlayer(p1), 'h:7s5d4c3h/9s');
  // its discards join the dead cards in the request
  assert.deepEqual(buildRequest(state).dead, ['9s']);
  // pat via "/" with nothing after it
  const pat = parsePlayer('h:7s5d4c3h2s/', 'deuce');
  assert.ok(pat.ok && policyText('deuce', pat.spec, pat.spec.policy) === 'pat');
  assert.equal(queryText(state), '2-7 · 1 draw · P1 7s5d4c3h keep, discard 9s · P2 #pat8,#pat9 natural (pat)');
});

test('defaults: lone exact hand → max, two exact hands → pat, classes → natural, dr=0 → no draw', () => {
  const one = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s', p2: 'c:draw1_7' }, 'deuce').state;
  assert.equal(policyHeader(one), 'P1 max equity · P2 natural (D1)');
  const two = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s', p2: 'h:8s6d5c4h2d' }, 'deuce').state;
  assert.equal(policyHeader(two), 'P1 pat · P2 pat');
  const none = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s', p2: 'c:pat8', dr: '0' }, 'deuce').state;
  assert.equal(effectivePolicy(none, 0), null);
  assert.equal(policyHeader(none), 'P1 no draw · P2 no draw');
  const high = parseLabParams({ g: 'high', p1: 'c:trips', p2: 'c:two_pair' }, 'high').state;
  assert.equal(policyHeader(high), 'P1 natural (solver σ, borrowed) · P2 natural (solver σ, borrowed)');
  const mixed = parseLabParams({ g: 'deuce', p1: 'r:#pat8,#draw1_7@0.5', p2: 'c:pat9' }, 'deuce').state;
  assert.equal(policyText('deuce', mixed.players[0], effectivePolicy(mixed, 0)), 'natural (pat / D1)');
});

test('player grammar round trips (§7.1 router samples)', () => {
  for (const s of ['h:7s5d4c3h9s~f1', 'c:pat8,pat9~pat;hist=2.1', 'c:pat8@0.5,draw1_7', 'r:#pat8,#pat9!8s7d6c5h4s~max',
    'n:mw:deuce:cash:100:6:@CO-r3:3', 'n:hu:deuce:cash:100:full:r-c:1~s:hu:deuce:cash:100:full:r-c:1', 'h:2s3d4h7c/Kd',
    'n:rc:high:cash:100:r-c:0', 'c:pat9~h:break9', 'h:7s5d4c3h2s~k:7s5d4c3h']) {
    const r = parsePlayer(s, 'deuce');
    assert.ok(r.ok, `${s}: ${r.ok ? '' : r.error}`);
    assert.equal(formatPlayer(r.spec), s);
  }
  const node = parseNodeRef('mw:deuce:cash:100:6:@CO-r3:3');
  assert.deepEqual(node, { sol: 'mw:deuce:cash:100:6', tokens: ['@CO-r3'.split('-')[0], 'r3'], seat: 3 });
  assert.ok(!parsePlayer('x:7s', 'deuce').ok);
  assert.ok(!parsePlayer('h:7s5d4c3h7s', 'deuce').ok);
  assert.ok(!parsePlayer('h:7s5d4c3h/9s8s', 'deuce').ok);
  assert.ok(!parsePlayer('c:pat8~zzz', 'deuce').ok);
  assert.ok(!parsePlayer('c:pat8;hist=4', 'deuce').ok);
});

test('clauses: req=drew(2,1,2)+classAt(2,draw2_strong|draw2_weak)+tierAfter(1,1,m3)+contains(1,7)', () => {
  const text = 'drew(2,1,2)+classAt(2,draw2_strong|draw2_weak)+tierAfter(1,1,m3)+contains(1,7)';
  const r = parseClauses(text);
  assert.ok(r.ok);
  assert.deepEqual(r.clauses, [
    { p: 1, pred: 'drew', round: 1, k: 2 },
    { p: 1, pred: 'classAt', classes: ['draw2_strong', 'draw2_weak'] },
    { p: 0, pred: 'tierAfter', round: 1, tierAtMost: 3 },
    { p: 0, pred: 'contains', rank: 7 },
  ]);
  assert.equal(formatClauses(r.clauses), text);
  const bad = parseClauses('drew(2,1,2)+nope(1)');
  assert.ok(!bad.ok && bad.at === 12);
  const { state, issues } = parseLabParams({ g: 'deuce', p1: 'c:pat8', p2: 'c:pat9', req: text }, 'deuce');
  assert.deepEqual(issues, []);
  assert.equal(labParams(state).req, text);
  assert.equal(buildRequest(state).require?.length, 4);
});

test('engine prediction: exact vs MC', () => {
  const ex = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s~f1', p2: 'h:8s6d5c4h2d~pat' }, 'deuce').state;
  const p = predictExact(ex);
  assert.equal(p.exact, true);
  assert.equal(p.outcomes, 42);
  assert.equal(autoRunOn(ex), true);
  const mc = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s~f1', p2: 'c:pat8~pat' }, 'deuce').state;
  assert.equal(predictExact(mc).exact, false);
  assert.equal(autoRunOn(mc), false);
  const big = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s~f3', p2: 'h:8s6d5c4h2d~f3', dr: '1' }, 'deuce').state;
  assert.equal(predictExact(big).exact, false);
  assert.match(runBlocker(parseLabParams({ g: 'deuce', p1: 'h:7s5d4c' }, 'deuce').state, {}) ?? '', /two players/);
  assert.match(runBlocker(parseLabParams({ g: 'deuce', p1: 'h:7s5d4c', p2: 'c:pat8' }, 'deuce').state, {}) ?? '', /P1: pick 5 cards/);
  assert.match(runBlocker(parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s', p2: 'h:7s6d5c4h2d' }, 'deuce').state, {}) ?? '', /7s used twice/);
});

test('cards and rank strings', () => {
  assert.deepEqual(parseCardList('7♠ 5♦,4♣ 3♥ 2♠'), ['7s', '5d', '4c', '3h', '2s']);
  assert.deepEqual(parseCardList('10s9d'), ['Ts', '9d']);
  assert.equal(parseCardList('7z'), null);
  assert.equal(rankString('deuce', ['3h', '7s', '4c', '5d']), '7-5-4-3');
  assert.equal(rankString('a5', ['As', '5d', '4c', '3h']), '5-4-3-A');
  assert.equal(rankString('high', ['As', 'Kd']), 'A-K');
});

test('params: defaults omitted, unknown values reported', () => {
  const { state, issues } = parseLabParams({ g: 'zzz', dr: '9', q: 'equity,nope', ns: '1m', m: 'mc', auto: '1', dead: 'KdQs' }, 'a5');
  assert.equal(state.game, 'a5');
  assert.equal(issues.length, 3);
  assert.equal(state.budget, 1000000);
  assert.deepEqual(state.dead, ['Kd', 'Qs']);
  assert.deepEqual(labParams(state), { g: 'a5', dr: '1', dead: 'KdQs', q: 'equity', seed: '1', m: 'mc', ns: '1m', auto: '1' });
});

test('empty class list parses; badugi gated on the evaluator', () => {
  const r = parsePlayer('c:', 'deuce');
  assert.ok(r.ok && r.spec.kind === 'classes' && r.spec.classes.length === 0);
  const st = parseLabParams({ g: 'badugi', p1: 'h:As2d3h4c', p2: 'r:100%', dr: '1' }, 'deuce').state;
  assert.equal(runBlocker(st, {}, true), null);
  assert.match(runBlocker(st, {}, false) ?? '', /Badugi/);
});

test('library $macros are inlined into the request (the engine only knows built-ins)', () => {
  const { state } = parseLabParams({ g: 'deuce', p1: 'r:$mine', p2: 'c:draw1_7', dr: '1' }, 'deuce');
  const req = buildRequest(state, { mine: '#pat8,#pat9' });
  const p1 = req.players[0];
  assert.ok(p1.kind === 'range' && p1.text === '(#pat8,#pat9)');
  // built-ins stay as they are; without macros the text is unchanged
  const { state: s2 } = parseLabParams({ g: 'deuce', p1: 'r:$wheel,$mine', p2: 'c:draw1_7', dr: '1' }, 'deuce');
  const r2 = buildRequest(s2, { mine: '#pat8' }).players[0];
  assert.ok(r2.kind === 'range' && r2.text === '$wheel,(#pat8)');
  const r3 = buildRequest(s2).players[0];
  assert.ok(r3.kind === 'range' && r3.text === '$wheel,$mine');
});

test('labBlocker: the engine\'s validateEquityRequest blocks Run with its reason (WP9 R11)', () => {
  const ok = parseLabParams({ g: 'deuce', p1: 'h:7s5d4c3h9s', p2: 'c:pat8,pat9', dr: '1' }, 'deuce').state;
  assert.equal(labBlocker(ok, {}), null);
  // runBlocker's own checks still come first
  assert.match(labBlocker(parseLabParams({ g: 'deuce', p1: 'h:7s5d4c' }, 'deuce').state, {}) ?? '', /two players/);
  // a class slug that is not one of the game's (no range error reported by the caller): the engine check names it
  const badClass = { ...ok, players: [ok.players[0], { kind: 'classes' as const, classes: [{ key: 'nope', weight: 1 }], policy: null }] };
  assert.equal(runBlocker(badClass, {}), null);
  assert.match(labBlocker(badClass, {}) ?? '', /P2: "nope" is not a class/);
  // a keep policy with a card the hand does not hold
  const p1 = ok.players[0];
  const badKeep = { ...ok, players: [{ ...p1, policy: { kind: 'keep' as const, keep: ['As', '5d', '4c', '3h'] } }, ok.players[1]] };
  assert.match(labBlocker(badKeep, {}) ?? '', /P1: kept card As is not in the hand/);
  assert.equal(isInputError('Invalid input: P2: no class selected'), true);
  assert.equal(isInputError('Worker crashed'), false);
});

test('engineResolvedKeep: the keep the engine printed for fixed-k / max-equity on an exact hand (WP9 R12)', () => {
  const hand = { kind: 'hand' as const, cards: ['9s', '5d', '4c', '3h', 'Kd'], policy: null };
  assert.equal(engineResolvedKeep(hand, { kind: 'fixed', k: 1 }, 'P1 fixed D1 (keep 9-5-4-3)'), 'keep 9-5-4-3');
  assert.equal(engineResolvedKeep(hand, { kind: 'maxEquity' }, 'P1 max equity (pat)'), 'pat');
  assert.equal(engineResolvedKeep(hand, { kind: 'fixed', k: 1 }, 'P1 fixed D1'), null);
  // other policies and non-hand players: the Lab's own text already says it ("natural (pat)")
  assert.equal(engineResolvedKeep({ kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }, { kind: 'natural' }, 'P2 natural (pat)'), null);
  assert.equal(engineResolvedKeep(hand, { kind: 'keep', keep: ['9s', '5d', '4c', '3h'] }, 'P1 keep 9-5-4-3'), null);
  assert.equal(engineResolvedKeep(hand, { kind: 'fixed', k: 1 }, undefined), null);
});
