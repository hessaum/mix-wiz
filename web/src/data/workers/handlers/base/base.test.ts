// Base worker handlers (SPEC §4.6): loadBin → classify / sampleClassHands / classIndex on the real deuce tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseHandlers } from './index.ts';
import { cardId } from '../../../../domain/cards.ts';
import { classifyFirstGuess } from '../../../../domain/lookup.ts';
import { CLASS_CATALOG } from '../../../../domain/classes.ts';
import type { HandlerCtx } from '../../protocol.ts';

const RANGES = new URL('../../../../../public/ranges/', import.meta.url);
const ctx: HandlerCtx = { progress: () => {}, cancelled: () => false };
const bin = (f: string) => { const b = readFileSync(new URL(f, RANGES)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

test('loadBin + classify: deuce pre bytes map to display classes and agree with the JS first guess', async () => {
  await baseHandlers.loadBin!({ t: 'loadBin', game: 'deuce', kind: 'pre', buf: bin('deuce_humc_pre.bin') }, ctx);
  await baseHandlers.loadBin!({ t: 'loadBin', game: 'deuce', kind: 'post', buf: bin('deuce_humc_post.bin') }, ctx);
  const hands = [['8s', '7d', '4h', '3s', '2c'], ['7s', '5d', '4c', '3h', '2s'], ['Ks', 'Kd', '9c', '5h', '2s']];
  const ids = Uint8Array.from(hands.flat().map(cardId));
  const r = await baseHandlers.classify!({ t: 'classify', game: 'deuce', hands: ids }, ctx);
  const slugs = CLASS_CATALOG.deuce.map((c) => c.slug);
  hands.forEach((h, i) => assert.equal(slugs[r.pre[i]], classifyFirstGuess('deuce', h), h.join('')));
  assert.equal(r.post.length, 3);
});

test('sampleClassHands: every sample is in the requested class and avoids dead cards; deterministic per seed', async () => {
  await baseHandlers.classIndex!({ t: 'classIndex', game: 'deuce' }, ctx);
  const dead = [cardId('2c'), cardId('3d')];
  const a = await baseHandlers.sampleClassHands!({ t: 'sampleClassHands', game: 'deuce', kind: 'pre', row: 1, n: 20, seed: 7, dead }, ctx);
  const b = await baseHandlers.sampleClassHands!({ t: 'sampleClassHands', game: 'deuce', kind: 'pre', row: 1, n: 20, seed: 7, dead }, ctx);
  assert.equal(a.length, 100);
  assert.deepEqual(a, b);
  const r = await baseHandlers.classify!({ t: 'classify', game: 'deuce', hands: a }, ctx);
  assert.ok([...r.pre].every((c) => c === 1));
  assert.ok(![...a].some((c) => dead.includes(c)));
});
