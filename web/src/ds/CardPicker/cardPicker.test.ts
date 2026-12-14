import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHandLoose, rankColumns } from './parse.ts';
import { archieHighQualifies, bestBadugi, describeHand, describeHigh } from './describe.ts';
import { cardName, cardParts, cardText, normCard } from '../PlayingCard/card.ts';

test('card helpers', () => {
  assert.deepEqual(cardParts('7s'), { rank: '7', suit: 's' });
  assert.deepEqual(cardParts('10d'), { rank: 'T', suit: 'd' });
  assert.equal(normCard('td'), 'Td');
  assert.equal(normCard('1d'), null);
  assert.equal(cardText('Ah'), 'A♥');
  assert.equal(cardName('Qc'), 'queen of clubs');
});

test('parse: the three spec forms give the same five cards', () => {
  assert.deepEqual(parseHandLoose('7♠5♦4♣3♥2♠').cards, ['7s', '5d', '4c', '3h', '2s']);
  assert.deepEqual(parseHandLoose('10s9d8c7h6s').cards, ['Ts', '9d', '8c', '7h', '6s']);
  assert.deepEqual(parseHandLoose('7s 5d,4c 3h 2s').cards, ['7s', '5d', '4c', '3h', '2s']);
});

test('parse: any case, outline glyphs, separators', () => {
  assert.deepEqual(parseHandLoose('aS kD qh JC tc').cards, ['As', 'Kd', 'Qh', 'Jc', 'Tc']);
  assert.deepEqual(parseHandLoose('7♤ 5♢ 4♧ 3♡').cards, ['7s', '5d', '4c', '3h']);
  assert.deepEqual(parseHandLoose('8s-5d-4c-3h-2s').cards, ['8s', '5d', '4c', '3h', '2s']);
  const r = parseHandLoose('');
  assert.deepEqual(r.cards, []);
  assert.equal(r.error, null);
});

test('parse: emoji suit forms (glyph + U+FE0F) and text-style selectors', () => {
  const e = parseHandLoose('7\u2660\uFE0F5\u2666\uFE0F4\u2663\uFE0F3\u2665\uFE0F2\u2660\uFE0F');
  assert.deepEqual(e.cards, ['7s', '5d', '4c', '3h', '2s']);
  assert.equal(e.error, null);
  assert.deepEqual(parseHandLoose('7\u2660\uFE0E 5\u2666\uFE0F, 4c').cards, ['7s', '5d', '4c']);
});

test('parse: duplicates are rejected with the offending card and position', () => {
  const r = parseHandLoose('7s5d7s3h2s');
  assert.deepEqual(r.cards, ['7s', '5d', '3h', '2s']);
  assert.deepEqual(r.offending, ['7s']);
  assert.equal(r.errorAt, 4);
  assert.match(r.error ?? '', /7s appears twice/);
  assert.equal(r.tokens[2].error, 'duplicate');
});

test('parse: dead, invalid and extra cards', () => {
  const d = parseHandLoose('7s5d', { dead: ['5d'] });
  assert.deepEqual(d.cards, ['7s']);
  assert.equal(d.tokens[1].error, 'dead');
  const bad = parseHandLoose('7s 5x 4c');
  assert.deepEqual(bad.cards, ['7s', '4c']);
  assert.equal(bad.errorAt, 3);
  assert.equal(bad.tokens[1].text, '5x');
  const extra = parseHandLoose('2c3c4c5c6c7c', { max: 5 });
  assert.equal(extra.cards.length, 5);
  assert.equal(extra.tokens[5].error, 'extra');
  const four = parseHandLoose('Ac2d3h4s5c', { max: 4 });
  assert.equal(four.cards.length, 4);
  assert.match(four.error ?? '', /at most 4/);
});

test('rank orders follow the game (§2.6)', () => {
  assert.equal(rankColumns('deuce').join(''), '23456789TJQKA');
  assert.equal(rankColumns('badeucy').join(''), '23456789TJQKA');
  assert.equal(rankColumns('a5').join(''), 'A23456789TJQK');
  assert.equal(rankColumns('badacey').join(''), 'A23456789TJQK');
  assert.equal(rankColumns('archie').join(''), 'A23456789TJQK');
  assert.equal(rankColumns('high').join(''), 'AKQJT98765432');
  assert.equal(rankColumns().join(''), '23456789TJQKA');
});

test('live labels (§2.6 examples)', () => {
  assert.equal(describeHand('deuce', ['7s', '5d', '4c', '3h', '2s']), '7-5-4-3-2 · number one');
  assert.equal(describeHand('deuce', ['8s', '7d', '4h', '3s', '2c']), '8-7-4-3-2 · 8-low');
  assert.equal(describeHand('deuce', ['As', '5d', '4c', '3h', '2s']), 'A-5-4-3-2 · A-low');
  assert.equal(describeHand('deuce', ['6s', '5d', '4c', '3h', '2s']), 'straight (counts against the low)');
  assert.equal(describeHand('deuce', ['7s', '5s', '4s', '3s', '2s']), 'flush (counts against the low)');
  assert.equal(describeHand('deuce', ['7s', '7d', '4c', '3h', '2s']), 'pair of 7s (no 2-7 low)');
  assert.equal(describeHand('a5', ['5s', '4d', '3c', '2h', 'As']), 'wheel (A-5)');
  assert.equal(describeHand('a5', ['Kc', '4d', '3h', '2s', 'Ac']), 'K-4-3-2-A · K-low');
  assert.equal(describeHand('badeucy', ['5c', '4d', '3h', '2s', '7c']), 'badugi 5-4-3-2 + 7-low');
  assert.equal(describeHand('badacey', ['5c', '4d', '3h', 'As', '2c']), 'badugi 4-3-2-A + wheel');
  assert.equal(describeHand('badugi', ['Kc', '4d', '3h', '2s']), 'badugi K-4-3-2');
  assert.equal(describeHand('badugi', ['Kc', '4c', '3h', '2s']), '3-card 4-3-2');
  assert.equal(describeHand('deuce', ['7s', '5d']), null);
});

test('high hand names', () => {
  assert.equal(describeHigh(['As', 'Ad', 'Ah', 'Ac', 'Kc']), 'four aces');
  assert.equal(describeHigh(['As', '2d', '3h', '4c', '5c']), 'straight, 5 high');
  assert.equal(describeHigh(['As', 'Ks', 'Qs', 'Js', 'Ts']), 'royal flush');
  assert.equal(describeHigh(['Ks', 'Kd', '7h', '7c', '2c']), 'two pair, kings and 7s');
  assert.equal(describeHigh(['Ks', 'Kd', 'Kh', '7c', '7d']), 'full house, kings full of 7s');
  assert.equal(describeHigh(['Ks', 'Jd', '9h', '7c', '2c']), 'K high');
});

test('archie qualifiers (crates/deuce-eval rules)', () => {
  assert.equal(archieHighQualifies(['6s', '6d', '3h', '2c', 'Ad']), true);
  assert.equal(archieHighQualifies(['5s', '5d', '3h', '2c', 'Ad']), false);
  assert.equal(archieHighQualifies(['3s', '3d', '2h', '2c', 'Ad']), true);
  assert.equal(describeHand('archie', ['6c', '4d', '3h', '2s', 'Ac']), 'A high (no high: needs 66+) · 6-low');
  assert.equal(describeHand('archie', ['9c', '9d', '3h', '2s', 'Ac']), 'pair of 9s · no 6-low');
});

test('best badugi picks the largest, then the lowest set', () => {
  assert.deepEqual(bestBadugi(['Kc', '4d', '3h', '2s', '5c']), [5, 4, 3, 2]);
  assert.deepEqual(bestBadugi(['2c', '2d', '2h', '2s', '3c']), [3, 2]);
});

test('sampleFromClass: commits a checked hand, explains null and bad answers (§2.6 Random from class)', async () => {
  const { sampleFromClass, NO_CLASS_HAND } = await import('./classSample.ts');
  const calls: [string, string[]][] = [];
  const sampler = (answer: string[] | null | Error) => ({
    options: [{ key: 'wheel', label: 'Wheel' }, { key: 'eight', label: '8-low' }],
    sample: (key: string, dead: string[]) => { calls.push([key, dead]); return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); },
  });
  assert.deepEqual(await sampleFromClass(sampler(['7s', '5d', '4c', '3h', '2s']), 'wheel', ['Ah'], 5), { ok: true, cards: ['7s', '5d', '4c', '3h', '2s'] });
  assert.deepEqual(calls[0], ['wheel', ['Ah']]);
  // lower-case / "10" spellings are normalised
  assert.deepEqual(await sampleFromClass(sampler(['7S', '10d', '4c', '3h', '2s']), 'wheel', [], 5), { ok: true, cards: ['7s', 'Td', '4c', '3h', '2s'] });
  assert.deepEqual(await sampleFromClass(sampler(null), 'eight', [], 5), { ok: false, notice: `${NO_CLASS_HAND} (8-low)` });
  assert.deepEqual(await sampleFromClass(sampler([]), 'eight', [], 5), { ok: false, notice: `${NO_CLASS_HAND} (8-low)` });
  assert.equal(NO_CLASS_HAND, 'No hand of this class with these dead cards');
  const failed = { ok: false, notice: 'Could not deal a hand of this class (Wheel)' };
  assert.deepEqual(await sampleFromClass(sampler(new Error('worker gone')), 'wheel', [], 5), failed);
  assert.deepEqual(await sampleFromClass(sampler(['7s', '5d', '4c', '3h', 'Ah']), 'wheel', ['ah'], 5), failed); // dead card
  assert.deepEqual(await sampleFromClass(sampler(['7s', '7s', '4c', '3h', '2s']), 'wheel', [], 5), failed); // duplicate
  assert.deepEqual(await sampleFromClass(sampler(['7s', '5d', '4c', '3h', 'xx']), 'wheel', [], 5), failed); // unreadable
  assert.deepEqual(await sampleFromClass(sampler(['7s', '5d', '4c', '3h', '2s']), 'wheel', [], 4), failed); // too many
  assert.deepEqual(await sampleFromClass(sampler(null), 'gone', [], 5), { ok: false, notice: `${NO_CLASS_HAND} (gone)` }); // unknown key: the key
});
