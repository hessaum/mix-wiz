// WP0b: domain/lookup.ts: JS first guesses agree with the §0.3 `.bin` vectors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEUCE_PRE_BUCKET_TO_CLASS, classifyFirstGuess, postTierFirstGuess, preByteToClass } from './lookup.ts';

const h = (s: string) => s.match(/../g)!;

test('deuce / a5 first guesses match the .bin vectors', () => {
  assert.equal(classifyFirstGuess('deuce', h('7c5d4h3s2c')), 'pat7');
  assert.equal(classifyFirstGuess('deuce', h('8c7d4h3s2c')), 'pat8');
  assert.equal(classifyFirstGuess('deuce', h('8s5d4c3h2s')), 'pat8');
  assert.equal(classifyFirstGuess('deuce', h('8s5d4c3hKs')), 'draw1_8');
  assert.equal(classifyFirstGuess('deuce', h('7s5d4c3h9s')), 'pat9');
  assert.equal(classifyFirstGuess('high', h('7s5d4c3h9s')), null);
  assert.equal(postTierFirstGuess('deuce', h('7c5d4h3s2c')), 0);
  assert.equal(postTierFirstGuess('deuce', h('8c7d4h3s2c')), 3);
  assert.equal(postTierFirstGuess('deuce', h('Kc7d4h3s2c')), 7);
  assert.equal(postTierFirstGuess('a5', h('Kc4d3h2sAc')), 7);
  assert.equal(classifyFirstGuess('deuce', h('7c5d4h3s')), null);
});

test('deuce refined pre buckets map to display classes', () => {
  assert.equal(DEUCE_PRE_BUCKET_TO_CLASS.length, 13);
  assert.equal(preByteToClass('deuce', 2), 1); // pat8 rough
  assert.equal(preByteToClass('deuce', 7), 5); // draw1_8
  assert.equal(preByteToClass('a5', 7), 7);
});
