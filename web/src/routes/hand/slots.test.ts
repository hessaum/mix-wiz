import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handSlots, readableCards } from './slots.ts';

test('readableCards: keeps every card past a duplicate, any notation', () => {
  assert.deepEqual(readableCards('8s8s4h3s2c'), ['8s', '8s', '4h', '3s', '2c']);
  assert.deepEqual(readableCards('10s 9d,4♥ 3♠ 2c'), ['Ts', '9d', '4h', '3s', '2c']);
  assert.deepEqual(readableCards(''), []);
});

test('handSlots: duplicates flagged (first copy twin, later copy repeat), all five cards drawn', () => {
  const s = handSlots('8s8s4h3s2c', 5);
  assert.equal(s.length, 5);
  assert.deepEqual(s.map((x) => x.card), ['8s', '8s', '4h', '3s', '2c']);
  assert.deepEqual(s.map((x) => x.dup), ['twin', 'repeat', null, null, null]);
});

test('handSlots: sized by the game hand size (Badugi 4), padded with empty slots', () => {
  const b = handSlots('As2d3c4h', 4);
  assert.equal(b.length, 4);
  assert.ok(b.every((x) => x.card != null && x.dup == null));
  const short = handSlots('8s7d', 5);
  assert.deepEqual(short.map((x) => x.card), ['8s', '7d', null, null, null]);
  assert.equal(handSlots('', 4).length, 4);
});
