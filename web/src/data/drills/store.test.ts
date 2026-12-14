// WP5: drills store (memory fallback under node): normalize defaults, base64url round trip, CRUD, Mistakes deck.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeDrill, deleteDrill, encodeDrill, getDrill, listDrills, mistakesSpots, newDrillId, normalizeDrill, saveDrill, setMistakesSpots } from './store.ts';

const raw = {
  id: 'my-1', name: 'SRP draws · 2-7 ✓', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depths: [100] },
  start: { kind: 'street', street: 'draw1', potTypes: ['srp'] }, hero: { seats: ['LP', 'BB'], alternate: true },
  mode: { difficulty: 'grouped', drawInput: 'count' },
};

test('normalizeDrill fills §2.9.10 defaults and rejects broken shapes', () => {
  const d = normalizeDrill(raw);
  assert.ok(d);
  assert.equal(d.sol.src, 'full');
  assert.equal(d.mode.handsPerSession, 25);
  assert.equal(d.mode.pauseAfter, 'mistake');
  assert.equal(d.hands.showClassLabel, false);
  assert.equal(d.hands.closeBb, 0.05);
  assert.equal(d.display.showStreak, true);
  assert.equal(normalizeDrill({ ...raw, sol: { ...raw.sol, game: 'nope' } }), null);
  assert.equal(normalizeDrill({ ...raw, start: { kind: 'street', street: 'flop' } }), null);
  // draw input default follows difficulty when absent
  assert.equal(normalizeDrill({ ...raw, mode: { difficulty: 'standard' } })?.mode.drawInput, 'cards');
  assert.equal(normalizeDrill({ ...raw, mode: { difficulty: 'simple' } })?.mode.drawInput, 'count');
});

test('encode/decode base64url round trip (unicode safe, no padding)', () => {
  const d = normalizeDrill(raw);
  assert.ok(d);
  const s = encodeDrill(d);
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeDrill(s), d);
  assert.equal(decodeDrill('%%%'), null);
  assert.deepEqual(decodeDrill(JSON.stringify(d)), d);
});

test('CRUD and the Mistakes deck', () => {
  const d = normalizeDrill(raw);
  assert.ok(d);
  saveDrill(d);
  assert.equal(getDrill('my-1')?.name, 'SRP draws · 2-7 ✓');
  assert.equal(newDrillId('SRP draws'), 'srp-draws-1');
  setMistakesSpots([{ solKey: 'hu:deuce:cash:100:full', tokens: ['r', 'c', 'd2'], rowKey: 'pat9' }]);
  assert.equal(mistakesSpots().length, 1);
  assert.equal(getDrill('mistakes')?.builtIn, true);
  deleteDrill('my-1');
  assert.deepEqual(listDrills().map((x) => x.id), ['mistakes']);
});
