// WP6: Mix Wiz text format round trip (§2.10.3, §7.1). No site hand-history fixtures exist (src/routes/review/fixtures/hh/),
// so only the Mix Wiz format is tested; any other text must come back "unsupported" without naming a site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { HandRecord } from '../contracts/practice.ts';
import { formatHandText, heroSteps, labelToToken, lineActors, parseCardList, parseHandHistory, seatLabels } from './hhParse.ts';
import { handLine, sameToken } from './lineFilter.ts';

const fixture = JSON.parse(readFileSync(new URL('../routes/review/fixtures/history.json', import.meta.url), 'utf8')) as { hands: HandRecord[] };

function sameLine(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => sameToken(t, b[i]) || sameToken(b[i], t));
}

test('every fixture hand round-trips: solution, seat, cards, line, draws and recorded grades', () => {
  assert.ok(fixture.hands.length >= 60);
  for (const h of fixture.hands) {
    const text = formatHandText(h);
    const parsed = parseHandHistory(text);
    assert.equal(parsed.length, 1, h.id);
    const p = parsed[0];
    assert.ok(p.ok, `${h.id}: ${p.reason}\n${text}`);
    const ph = p.hand!;
    assert.equal(ph.id, h.id);
    assert.deepEqual(ph.sol, h.sol);
    assert.equal(ph.heroSeat, h.heroSeat);
    assert.deepEqual(ph.heroCards, h.heroCards);
    assert.equal(ph.heroClassStart, h.heroClassStart);
    assert.ok(sameLine(p.line!, handLine(h)), `${h.id}: ${p.line!.join('-')} vs ${handLine(h).join('-')}`);
    assert.deepEqual(ph.draws, h.draws, h.id);
    assert.equal(ph.end?.kind, h.end.kind);
    if (h.end.heroNetBb != null) assert.ok(Math.abs((ph.end?.heroNetBb ?? NaN) - h.end.heroNetBb) < 0.006, h.id);
    const hs = heroSteps(p);
    assert.equal(hs.length, h.decisions.length, `${h.id}: hero steps`);
    hs.forEach((s, i) => {
      const d = h.decisions[i];
      assert.ok(sameLine(s.prefix, d.tokens), `${h.id} #${i} prefix ${s.prefix.join('-')} vs ${d.tokens.join('-')}`);
      assert.equal(s.street, d.street, `${h.id} #${i} street`);
      const a = s.annotation!;
      assert.ok(a, `${h.id} #${i} annotation`);
      assert.equal(a.grade, d.grade, `${h.id} #${i} grade`);
      assert.ok(a.score === d.score || Math.abs((a.score ?? NaN) - (d.score ?? NaN)) <= 0.005 + 1e-9, `${h.id} #${i} score`);
      if (d.lossBb != null) assert.ok(Math.abs((a.lossBb ?? NaN) - d.lossBb) <= 0.0005 + 1e-9, `${h.id} #${i} loss`);
      if (d.freqDiff != null) assert.ok(Math.abs((a.freqDiff ?? NaN) - d.freqDiff) <= 0.0005 + 1e-9, `${h.id} #${i} freqDiff`);
      if (d.grade == null) assert.equal(a.unscored, d.unscored);
    });
    // a second format of the parsed values is stable
    assert.equal(parseHandHistory(text)[0].line!.join('-'), p.line!.join('-'));
  }
});

test('multi-hand paste: one result per hand, in order', () => {
  const hs = fixture.hands.slice(0, 5);
  const text = hs.map(formatHandText).join('\n\n');
  const out = parseHandHistory(text);
  assert.equal(out.length, 5);
  out.forEach((p, i) => assert.equal(p.hand?.id, hs[i].id));
  assert.ok(out[1].firstLine! > out[0].firstLine!);
});

test('statuses: parse errors carry the line number; other formats are unsupported', () => {
  const h = fixture.hands.find((x) => x.sol.family === 'hu' && x.decisions.length >= 2)!;
  const lines = formatHandText(h).split('\n');
  const bad = [...lines];
  const actionRow = bad.findIndex((l) => l.includes('(hero):'));
  bad[actionRow] = bad[actionRow].replace(/\(hero\): [^[]+/, '(hero): Teleport ');
  const r = parseHandHistory(bad.join('\n'))[0];
  assert.equal(r.status, 'unsupported');
  assert.match(r.reason!, new RegExp(`^Parse error at line ${actionRow + 1}: unknown action`));

  const other = parseHandHistory('Hand #123: Seat 1 posts small blind\n*** HOLE CARDS ***\nDealt to Hero [7s 5d 4c 3h 2s]')[0];
  assert.equal(other.status, 'unsupported');
  assert.match(other.reason!, /only the Mix Wiz text format/);

  const mwDraw = parseHandHistory([
    'Mix Wiz hand x1 · 2026-12-06 10:00 UTC', 'Solution: mw:deuce:cash:100:6', 'Hero: CO · 7s 5d 4c 3h 2s',
    'Table: Folds to CO', 'CO (hero): Raise to 3bb', 'BTN: Call', 'SB: Fold', 'BB: Fold', 'CO (hero): Pat', 'BTN: Draw 1',
  ].join('\n'))[0];
  assert.equal(mwDraw.status, 'unsupported');
  assert.match(mwDraw.reason!, /multiway post-draw not solved/);

  const badugiHu = parseHandHistory(['Mix Wiz hand x2', 'Solution: hu:badugi:cash:100:full', 'Hero: LP · class-level', 'LP (hero): Fold'].join('\n'))[0];
  assert.equal(badugiHu.status, 'unsupported');
  assert.match(badugiHu.reason!, /game not solved for this family/);
});

test('hand-written Mix Wiz text (no annotations, description instead of key)', () => {
  const text = [
    'Mix Wiz hand my_hand',
    'Game: 2-7 · HU · Cash 100bb · Full tree',
    'Hero: LP · 9s7d5c4h2c',
    'LP (hero): Open to 2.5',
    'BB: Call',
    'BB: Draw 2',
    'LP (hero): Pat',
    'BB: Check',
    'LP (hero): Bet 70% pot',
    'BB: Fold',
  ].join('\n');
  const [p] = parseHandHistory(text);
  assert.ok(p.ok, p.reason);
  assert.deepEqual(p.hand!.sol, { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' });
  assert.deepEqual(p.line, ['r2.5', 'c', 'd2', 'p', 'x', 'b70', 'f']);
  assert.deepEqual(p.hand!.heroCards, ['9s', '7d', '5c', '4h', '2c'], 'stood pat: the final hand is the dealt hand');
  assert.deepEqual(p.hand!.villains, [{ seat: 1, classLabel: '', drawCounts: [2] }]);
  assert.equal(heroSteps(p).length, 3);
  // out-of-turn rows are caught
  const [q] = parseHandHistory(text.replace('BB: Call\nBB: Draw 2', 'BB: Call\nLP (hero): Pat'));
  assert.equal(q.status, 'unsupported');
  assert.match(q.reason!, /acts out of turn/);
});

test('labels, cards and actors', () => {
  assert.equal(labelToToken('Bet 6.6 (75% pot)', 'hu'), 'b75');
  assert.equal(labelToToken('Bet 1', 'td'), 'b');
  assert.equal(labelToToken('3-bet to 8.5', 'hu'), 'r8.5');
  assert.equal(labelToToken('Raise to 3bb', 'mw'), 'r3');
  assert.equal(labelToToken('Stand pat', 'hu'), 'p');
  assert.equal(labelToToken('Draw 0', 'hu'), 'p');
  assert.equal(labelToToken('Folds to CO', 'mw'), '@CO');
  assert.deepEqual(parseCardList('9♠ 7♦ 5♣ 4♥ 2♣'), ['9s', '7d', '5c', '4h', '2c']);
  assert.deepEqual(parseCardList('10s9d8c7h6s'), ['Ts', '9d', '8c', '7h', '6s']);
  assert.equal(parseCardList('9s 9s 5c 4h 2c'), null);
  assert.deepEqual(seatLabels({ family: 'mw', seats: 6 }), ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB']);
  assert.deepEqual(lineActors({ family: 'hu' }, ['r', 'c', 'd2', 'p', 'x', 'b75', 'f']), [0, 1, 1, 0, 1, 0, 1]);
  assert.deepEqual(lineActors({ family: 'mw', seats: 6 }, ['@CO', 'r3', 'c', 'f', 'f']), [-1, 2, 3, 4, 5]);
  assert.deepEqual(lineActors({ family: 'mw', seats: 6 }, ['r3', 'f', 'f', 'r7.5', 'f', 'f', 'c']), [0, 1, 2, 3, 4, 5, 0]);
});

test('site hand-history fixtures parse when present', () => {
  const dir = new URL('../routes/review/fixtures/hh/', import.meta.url);
  if (!existsSync(dir)) return; // none ship (§0.4): WP6 reports partial
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.txt'))) {
    const out = parseHandHistory(readFileSync(new URL(f, dir), 'utf8'));
    assert.ok(out.length > 0 && out.every((p) => p.status !== 'unsupported'), f);
  }
});

test('pre-rename "MixWiz hand" header still parses', () => {
  const header = (h: string) => [
    h,
    'Game: 2-7 · HU · Cash 100bb · Full tree',
    'Hero: LP · 9s7d5c4h2c',
    'LP (hero): Fold',
  ].join('\n');
  const [oldP] = parseHandHistory(header('MixWiz hand old_id'));
  const [newP] = parseHandHistory(header('Mix Wiz hand old_id'));
  assert.ok(oldP.ok, oldP.reason);
  assert.equal(oldP.hand!.id, newP.hand!.id);
  assert.deepEqual(oldP.line, newP.line);
});
