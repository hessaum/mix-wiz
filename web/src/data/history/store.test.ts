// WP5: HistoryStore memory backend (IndexedDB is absent under node): put / list / filters / star / delete /
// export-import round trip / LRU cap with warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HandRecord, SessionRecord } from '../../contracts/practice.ts';
import { createMemoryHistoryStoreForTests, onHistoryPrune, solutionHash } from './store.ts';

const hand = (id: string, at: number, p: Partial<HandRecord> = {}): HandRecord => ({
  id, source: 'practice', sessionId: 's1', idx: 0, sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, seed: 1,
  heroSeat: 0, heroCards: null, heroClassStart: 'pat9', draws: [], villains: [], decisions: [], end: { kind: 'partial', heroNetBb: null, text: '' }, at, ...p,
});

test('history store: CRUD, filters, export/import', async () => {
  const s = createMemoryHistoryStoreForTests();
  assert.equal(await s.available(), false);
  await s.putHand(hand('a', 1));
  await s.putHand(hand('b', 3, { sessionId: 's2', sol: { family: 'hu', game: 'a5', fmt: 'cash', depth: 100, src: 'full' } }));
  await s.putHand(hand('c', 2));
  assert.deepEqual((await s.listHands({})).map((h) => h.id), ['b', 'c', 'a']);
  assert.deepEqual((await s.listHands({ sessionId: 's1' })).map((h) => h.id), ['c', 'a']);
  assert.deepEqual((await s.listHands({ game: 'a5' })).map((h) => h.id), ['b']);
  assert.deepEqual((await s.listHands({ limit: 1 })).map((h) => h.id), ['b']);
  await s.setStarred('a', true);
  assert.deepEqual((await s.listHands({ starred: true })).map((h) => h.id), ['a']);
  await s.deleteHands(['c']);
  assert.equal(await s.count(), 2);
  await s.putSession({ id: 's1', startedAt: 5 } as SessionRecord);
  await s.putSession({ id: 's2', startedAt: 9 } as SessionRecord);
  assert.deepEqual((await s.listSessions()).map((x) => x.id), ['s2', 's1']);
  const json = await s.exportAll();
  const t = createMemoryHistoryStoreForTests();
  assert.equal(await t.importAll(json), 4);
  assert.equal(await t.count(), 2);
  assert.equal((await t.getHand('a'))?.starred, true);
  assert.equal(await t.importAll(JSON.stringify([hand('z', 7)])), 1);
});

test('history store: LRU cap prunes the oldest unstarred hands with a warning', async () => {
  const s = createMemoryHistoryStoreForTests(3);
  const warned: number[] = [];
  const off = onHistoryPrune((m) => warned.push(m.pruned));
  for (let i = 0; i < 5; i++) await s.putHand(hand(`h${i}`, i, { starred: i === 0 }));
  off();
  const ids = (await s.listHands({})).map((h) => h.id).sort();
  assert.deepEqual(ids, ['h0', 'h3', 'h4']);
  assert.deepEqual(warned, [1, 1]);
});

test('solutionHash: file-prefixed, stable, and changes when the certificates or root change', () => {
  const cert = (value: string) => ({ id: 'expl', label: 'x', value, tooltip: '', scope: 'solution' as const });
  const a = { file: 'fullhand_deuce_cash_100bb.json', rootId: '14360', certificates: [cert('1.2 mbb')] };
  const h = solutionHash(a);
  assert.match(h, /^fullhand_deuce_cash_100bb\.json#[0-9a-z]+$/);
  assert.equal(solutionHash({ ...a, certificates: [cert('1.2 mbb')] }), h);
  assert.notEqual(solutionHash({ ...a, certificates: [cert('0.9 mbb')] }), h);
  assert.notEqual(solutionHash({ ...a, rootId: '1' }), h);
});
