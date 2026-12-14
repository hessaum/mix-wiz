// WP0b: domain/cards.ts (SPEC §7.1): blockerTier vectors, parsing, rank orders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockerRegion, blockerTier, cardFromId, cardGlyph, cardId, parseCards, parseCardsDetailed, parseHandLoose, rankOrder, sortForDisplay } from './cards.ts';

const hand = (s: string) => s.match(/../g)!;

test('blockerTier (§7.1 vectors)', () => {
  assert.equal(blockerTier('deuce', hand('9s7d5c4h2c')), 4);
  assert.equal(blockerTier('high', hand('AcKdQhJsTc')), 4); // 5 in region, capped
  assert.equal(blockerTier('a5', hand('Kc4d3h2sAc')), 4);
  assert.equal(blockerTier('deuce', hand('KcQdJhTs9c')), 0);
  assert.equal(blockerTier('badeucy', hand('8c7d4h3s2c')), 4);
  assert.equal(blockerTier('archie', hand('KcQd9h8sAc')), 1);
  assert.equal(blockerRegion('deuce').label, '2–7');
  assert.equal(blockerRegion('badacey').label, 'A–5');
  assert.equal(blockerRegion('high').label, 'T–A');
});

test('card ids follow the .bin convention', () => {
  assert.equal(cardId('2c'), 0);
  assert.equal(cardId('2s'), 3);
  assert.equal(cardId('As'), 51);
  assert.equal(cardId('10h'), cardId('Th'));
  assert.equal(cardId('7♠'), cardId('7s'));
  assert.equal(cardFromId(20), '7c');
  assert.equal(cardGlyph('8s'), '8♠');
  assert.throws(() => cardId('1x'));
});

test('parseCards: loose input, duplicates rejected', () => {
  assert.deepEqual(parseCards('7♠5♦4♣3♥2♠'), ['7s', '5d', '4c', '3h', '2s']);
  assert.deepEqual(parseCards('10s9d8c7h6s'), ['Ts', '9d', '8c', '7h', '6s']);
  assert.deepEqual(parseCards('7s 5d,4c 3h 2s'), ['7s', '5d', '4c', '3h', '2s']);
  assert.deepEqual(parseCards('ks qD'), ['Ks', 'Qd']);
  assert.equal(parseCards('7s7s'), null);
  assert.equal(parseCards('7x'), null);
  assert.equal(parseCards(''), null);
  const d = parseCardsDetailed('7s5d7s');
  assert.equal(d.dupIndex, 2);
  assert.match(d.error ?? '', /Duplicate/);
});

test('rank orders and display sort', () => {
  assert.equal(rankOrder('deuce')[0], 2);
  assert.equal(rankOrder('a5')[0], 14);
  assert.equal(rankOrder('high')[0], 14);
  assert.equal(rankOrder('high')[12], 2);
  assert.deepEqual(sortForDisplay('deuce', ['2c', '8s', '4h', '7d', '3s']), ['8s', '7d', '4h', '3s', '2c']);
  assert.deepEqual(sortForDisplay('a5', ['Ac', 'Kc', '4d', '3h', '2s']), ['Kc', '4d', '3h', '2s', 'Ac']);
});

// parseHandLoose (moved here from ds/CardPicker so there is one hand parser; same cases as CardPicker's tests)
test('parseHandLoose: the three spec forms give the same five cards', () => {
  assert.deepEqual(parseHandLoose('7♠5♦4♣3♥2♠').cards, ['7s', '5d', '4c', '3h', '2s']);
  assert.deepEqual(parseHandLoose('10s9d8c7h6s').cards, ['Ts', '9d', '8c', '7h', '6s']);
  assert.deepEqual(parseHandLoose('7s 5d,4c 3h 2s').cards, ['7s', '5d', '4c', '3h', '2s']);
});

test('parseHandLoose: any case, outline glyphs, separators, emoji selectors', () => {
  assert.deepEqual(parseHandLoose('aS kD qh JC tc').cards, ['As', 'Kd', 'Qh', 'Jc', 'Tc']);
  assert.deepEqual(parseHandLoose('7♤ 5♢ 4♧ 3♡').cards, ['7s', '5d', '4c', '3h']);
  assert.deepEqual(parseHandLoose('8s-5d-4c-3h-2s').cards, ['8s', '5d', '4c', '3h', '2s']);
  const empty = parseHandLoose('');
  assert.deepEqual([empty.cards, empty.error, empty.errorAt], [[], null, null]);
  const e = parseHandLoose('7♠️5♦️4♣️3♥️2♠️');
  assert.deepEqual(e.cards, ['7s', '5d', '4c', '3h', '2s']);
  assert.equal(e.error, null);
  assert.deepEqual(parseHandLoose('7♠︎ 5♦️, 4c').cards, ['7s', '5d', '4c']);
});

test('parseHandLoose: token positions, duplicate / dead / invalid / extra errors', () => {
  const r = parseHandLoose('7s5d7s3h2s');
  assert.deepEqual(r.cards, ['7s', '5d', '3h', '2s']);
  assert.deepEqual(r.offending, ['7s']);
  assert.equal(r.errorAt, 4);
  assert.match(r.error ?? '', /7s appears twice/);
  assert.deepEqual([r.tokens[2].start, r.tokens[2].end, r.tokens[2].error], [4, 6, 'duplicate']);
  const d = parseHandLoose('7s5d', { dead: ['5D'] });
  assert.deepEqual(d.cards, ['7s']);
  assert.equal(d.tokens[1].error, 'dead');
  assert.match(d.error ?? '', /5d is already used/);
  const bad = parseHandLoose('7s 5x 4c');
  assert.deepEqual(bad.cards, ['7s', '4c']);
  assert.equal(bad.errorAt, 3);
  assert.equal(bad.tokens[1].text, '5x');
  assert.equal(bad.tokens[1].card, null);
  const junk = parseHandLoose('zz 4c');
  assert.deepEqual([junk.tokens[0].text, junk.tokens[0].error, junk.cards], ['zz', 'invalid', ['4c']]);
  const extra = parseHandLoose('2c3c4c5c6c7c', { max: 5 });
  assert.equal(extra.cards.length, 5);
  assert.equal(extra.tokens[5].error, 'extra');
  const four = parseHandLoose('Ac2d3h4s5c', { max: 4 });
  assert.equal(four.cards.length, 4);
  assert.match(four.error ?? '', /at most 4/);
});

test('parseHandLoose agrees with parseCardsDetailed on valid hands', () => {
  for (const t of ['7s5d4c3h2s', '10h 9h,8h 7h 6h', 'A♠K♦Q♣J♥T♠', 'as 2d 3c 4h']) {
    assert.deepEqual(parseHandLoose(t).cards, parseCardsDetailed(t).cards, t);
  }
});
