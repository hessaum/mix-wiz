// WP0a: domain/rng.ts (SPEC §7.1): sfc32 golden sequence; hashSeed stable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashSeed, parseSeed, randInt, sfc32, sfc32u } from './rng.ts';

test('sfc32u matches the reference sfc32 recurrence (golden)', () => {
  const u = sfc32u(1, 2, 3, 4);
  assert.deepEqual(Array.from({ length: 5 }, () => u()), [7, 34, 56623200, 188882296, 3431242869]);
});

test('sfc32(seed) golden floats for seed 42', () => {
  const r = sfc32(42);
  assert.deepEqual(Array.from({ length: 5 }, () => r()), [0.4318885391112417, 0.4581744223833084, 0.20653736079111695, 0.7228580883238465, 0.294395147357136]);
});

test('sfc32 is deterministic per seed and in [0, 1)', () => {
  const a = sfc32(7);
  const b = sfc32(7);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  assert.notEqual(sfc32(1)(), sfc32(2)());
});

test('hashSeed is stable and order-sensitive', () => {
  assert.equal(hashSeed(42, 0), 1730373231);
  assert.equal(hashSeed(42, 1), 3796878425);
  assert.equal(hashSeed('a'), 552021377);
  assert.equal(hashSeed(), 164558732);
  assert.notEqual(hashSeed(1, 2), hashSeed(2, 1));
  assert.notEqual(hashSeed(1), hashSeed('1'));
  assert.ok(Number.isInteger(hashSeed(5)) && hashSeed(5) >= 0 && hashSeed(5) <= 0xffffffff);
});

test('randInt and parseSeed', () => {
  const r = sfc32(3);
  for (let i = 0; i < 200; i++) { const k = randInt(r, 6); assert.ok(k >= 0 && k < 6 && Number.isInteger(k)); }
  assert.equal(parseSeed('42'), 42);
  assert.equal(parseSeed('4294967295'), 4294967295);
  assert.equal(parseSeed('4294967296'), null);
  assert.equal(parseSeed('-1'), null);
  assert.equal(parseSeed('x'), null);
  assert.equal(parseSeed(undefined), null);
});
