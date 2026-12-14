// WP9: the worker handlers (equity, drawOutcomes, rankDiscards, cardMatrix, keyRanks, matchShare, blockers), run in
// node with the shipped tables read from public/ranges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EquityProgress, HandlerCtx, ReqOf, ReqType } from '../../protocol.ts';
import { cardId } from '../../../../domain/cards.ts';
import { setWorkerFileLoader } from './tables.ts';
import { equityHandler } from './index.ts';
import { drawOutcomesHandler } from '../drawOutcomes/index.ts';
import { rankDiscardsHandler } from '../rankDiscards/index.ts';
import { cardMatrixHandler } from '../cardMatrix/index.ts';
import { keyRanksHandler } from '../keyRanks/index.ts';
import { matchShareHandler } from '../matchShare/index.ts';
import { blockersHandler } from '../blockers/index.ts';

const RANGES = fileURLToPath(new URL('../../../../../public/ranges/', import.meta.url));
const ok = existsSync(`${RANGES}deuce_humc_pre.bin`);
setWorkerFileLoader(async (f) => {
  const p = `${RANGES}${f}`;
  if (!existsSync(p)) return null;
  const b = readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
});
function ctx<T extends ReqType>(progress: unknown[] = []): HandlerCtx<T> {
  return { progress: (p) => { progress.push(p); }, cancelled: () => false } as HandlerCtx<T>;
}
const ids = (s: string) => (s.match(/../g) as string[]).map(cardId);
const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0);

test('equity: streams progress and returns the final result', { skip: !ok }, async () => {
  const progress: unknown[] = [];
  const req: ReqOf<'equity'> = {
    t: 'equity', seed: 1, budget: { maxMs: 30_000, maxSamples: 150_000 },
    req: { game: 'deuce', drawsRemaining: 1, dead: [], method: 'mc', questions: ['equity'], budget: 200000,
      players: [{ kind: 'hand', cards: ['7s', '5d', '4c', '3h', '9s'], policy: { kind: 'fixed', k: 1 } }, { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }], policy: null }] },
  };
  const r = await equityHandler(req, ctx<'equity'>(progress));
  assert.equal(r.method, 'mc');
  assert.ok(r.samples > 0);
  assert.ok(Math.abs(r.players[0].equity + r.players[1].equity - 1) < 1e-9);
  for (const p of progress as EquityProgress[]) assert.equal(p.done, false);
});

test('equity: a cancel stops between slices', { skip: !ok }, async () => {
  let calls = 0;
  const c = { progress: () => undefined, cancelled: () => ++calls > 2 } as HandlerCtx<'equity'>;
  const r = await equityHandler({ t: 'equity', seed: 1, budget: { maxMs: 60_000, maxSamples: 5_000_000 },
    req: { game: 'deuce', drawsRemaining: 1, dead: [], method: 'mc', questions: ['equity'], budget: 1000000,
      players: [{ kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }, { kind: 'classes', classes: [{ key: 'draw1_7', weight: 1 }], policy: null }] } }, c);
  assert.ok(r.samples < 5_000_000);
});

test('equity: invalid input is rejected up front with the "Invalid input:" prefix (not an engine failure)', async () => {
  await assert.rejects(async () => equityHandler({ t: 'equity', seed: 1, budget: { maxMs: 1000, maxSamples: 1000 },
    req: { game: 'archie', drawsRemaining: 1, dead: [], method: 'auto', questions: ['equity'], budget: 50000,
      players: [{ kind: 'hand', cards: ['As', '2d', '3h', '4c', '9s'], policy: null }, { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }], policy: null }] } }, ctx<'equity'>()),
  /^Error: Invalid input: P2: "pat8" is not a class of this game/);
});

test('drawOutcomes: 26 keep sets (k ≤ 3), each an exact distribution', { skip: !ok }, async () => {
  const out = await drawOutcomesHandler({ t: 'drawOutcomes', game: 'deuce', hand: ids('7s5d4c3h9s'), dead: [] }, ctx());
  assert.equal(out.length, 26);
  for (const o of out) { assert.equal(o.tiers.length, 10); assert.ok(Math.abs(sum(o.tiers) - 1) < 1e-9); }
  const k1 = out.find((o) => o.k === 1 && !o.keep.includes(cardId('9s')));
  assert.ok(k1 && Math.abs(k1.tiers[0] - 4 / 47) < 1e-9);
  const pat = out.find((o) => o.k === 0);
  assert.equal(pat?.tiers[4], 1, '9-7-5-4-3 is a 9-low');
});

test('rankDiscards: 32 keep sets sorted by model equity', { skip: !ok }, async () => {
  const cm = JSON.parse(readFileSync(`${RANGES}card_model.json`, 'utf8')) as { equity: { share: number[][] } };
  const opp = new Float64Array(10); opp[2] = 1;
  const r = await rankDiscardsHandler({ t: 'rankDiscards', game: 'deuce', hand: ids('7s5d4c3h9s'), dead: [], oppPost: opp, share: cm.equity.share }, ctx());
  assert.equal(r.length, 32);
  assert.ok(r.every((x, i) => i === 0 || x.equity <= r[i - 1].equity));
  assert.deepEqual(r[0].discard, ['9s']);
  assert.ok(r[0].pAtMost != null && r[0].pAtMost > 0);
});

test('cardMatrix: 13 × 13 × classes, each class sums to 1; 7-5 cell holds Pat 7 hands', { skip: !ok }, async () => {
  const m = await cardMatrixHandler({ t: 'cardMatrix', game: 'deuce' }, ctx());
  const C = 11;
  assert.equal(m.length, 169 * C);
  for (let c = 0; c < C; c++) { let s = 0; for (let cell = 0; cell < 169; cell++) s += m[cell * C + c]; assert.ok(Math.abs(s - 1) < 1e-4, `class ${c}: ${s}`); }
  // Pat 7 (class 0) only lives in 7-x cells: hi = 7 (index 5)
  let in7 = 0;
  for (let lo = 0; lo < 13; lo++) in7 += m[(5 * 13 + lo) * C];
  assert.ok(Math.abs(in7 - 1) < 1e-4);
});

test('keyRanks: share of class hands holding every rank', { skip: !ok }, async () => {
  const k = await keyRanksHandler({ t: 'keyRanks', game: 'deuce', ranks: [5] }, ctx()); // a 7
  assert.equal(k.length, 11);
  assert.ok(Math.abs(k[0] - 1) < 1e-6, 'every Pat 7 holds a 7');
  const none = await keyRanksHandler({ t: 'keyRanks', game: 'deuce', ranks: [] }, ctx());
  assert.ok(Array.from(none).every((x) => Math.abs(x - 1) < 1e-6));
});

test('matchShare: a pattern re-weights classes; post space uses tiers', { skip: !ok }, async () => {
  const pre = await matchShareHandler({ t: 'matchShare', game: 'deuce', space: 'pre', pattern: '#pat7' }, ctx());
  assert.equal(pre.length, 11);
  assert.ok(Math.abs(pre[0] - 1) < 1e-6 && pre.slice(1).every((x) => x === 0));
  const post = await matchShareHandler({ t: 'matchShare', game: 'deuce', space: 'post', pattern: '75432' }, ctx());
  assert.equal(post.length, 10);
  // every tier-0 hand is 7-5-4-3-2 offsuit; the suited ones are flushes (last tier)
  assert.ok(Math.abs(post[0] - 1) < 1e-6 && post[9] > 0 && post.slice(1, 9).every((x) => x === 0), String(Array.from(post)));
  await assert.rejects(() => Promise.resolve(matchShareHandler({ t: 'matchShare', game: 'deuce', space: 'pre', pattern: '#nope' }, ctx())), /Pattern/);
});

test('blockers: holding a 7 removes Pat 7 reach; the hand row applies every card', { skip: !ok }, async () => {
  const reach = new Float64Array(11).fill(1);
  const b = await blockersHandler({ t: 'blockers', game: 'deuce', space: 'pre', oppReach: reach, heroCards: ids('7s5d4c3h2s'), bySuit: false }, ctx());
  assert.equal(b.length, 14 * 11);
  assert.ok(b[5 * 11] < 1 && b[5 * 11] > 0.5, 'a 7 blocks part of Pat 7');
  assert.ok(b[12 * 11 + 0] > b[5 * 11 + 0], 'an ace blocks less Pat 7 than a 7');
  assert.ok(b[13 * 11] < b[5 * 11], 'five cards block more than one');
  const s = await blockersHandler({ t: 'blockers', game: 'deuce', space: 'post', oppReach: new Float64Array(10).fill(1), bySuit: true }, ctx());
  assert.equal(s.length, 52 * 10);
});

test('Badugi: tables are refused with a reason', async () => {
  await assert.rejects(() => Promise.resolve(cardMatrixHandler({ t: 'cardMatrix', game: 'badugi' }, ctx())), /Badugi/);
  const out = await drawOutcomesHandler({ t: 'drawOutcomes', game: 'badugi', hand: ids('As2d3hKh'), dead: [] }, ctx());
  assert.equal(out.length, 15);
});
