import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPTH_KEY, depthOf, resetPracticeReturn, trackPracticeReturn, type HistoryLike } from './practiceReturn.ts';

/** Minimal browser history: entries with state, push truncates forward, replace keeps the slot. */
function fakeHistory(initialLength: number) {
  const entries: unknown[] = Array.from({ length: initialLength }, () => null);
  let i = initialLength - 1;
  const h: HistoryLike & { push(): void; back(n?: number): void; forward(): void; idx(): number } = {
    get state() { return entries[i]; },
    get length() { return entries.length; },
    replaceState(data: unknown) { entries[i] = data; },
    push() { entries.splice(i + 1); entries.push(null); i += 1; },
    back(n = 1) { i -= n; },
    forward() { i += 1; },
    idx: () => i,
  };
  return h;
}

test('from=practice: each Study entry is stamped with its depth behind the Practice page', () => {
  resetPracticeReturn();
  const h = fakeHistory(3);         // …, Practice play
  h.push();                          // Study (from=practice), navigated to by Practice in this page
  assert.equal(trackPracticeReturn(true, h, true), 1);
  assert.equal(depthOf(h.state), 1);
  assert.equal(trackPracticeReturn(true, h), 1, 'a re-render / replace keeps the depth');
  h.push();                          // a new line
  assert.equal(trackPracticeReturn(true, h), 2);
  h.push();
  assert.equal(trackPracticeReturn(true, h), 3);
  h.back();                          // browser Back inside Study
  assert.equal(trackPracticeReturn(true, h), 2);
  h.push();                          // a new line from there (forward entries dropped)
  assert.equal(trackPracticeReturn(true, h), 3);
  // Back to session = history.go(-3) → the Practice entry
  assert.equal(h.idx() - 3, 2);
});

test('the trip ends without from=practice; a cold open has nothing behind it (depth 0)', () => {
  resetPracticeReturn();
  const h = fakeHistory(2);
  h.push();
  assert.equal(trackPracticeReturn(true, h, true), 1);
  h.push();
  assert.equal(trackPracticeReturn(false, h), null, 'another solution dropped from=');
  assert.equal(depthOf(h.state), null);
  resetPracticeReturn();
  const cold = fakeHistory(1);
  assert.equal(trackPracticeReturn(true, cold), 0);
  // a pasted link in a tab with other sites behind it: not entered from Practice, so Back must not history.go(-1)
  resetPracticeReturn();
  const pasted = fakeHistory(4);
  assert.equal(trackPracticeReturn(true, pasted), 0);
  pasted.push();                     // a line walked from there
  assert.equal(trackPracticeReturn(true, pasted), 0, 'still nothing of ours behind the trip');
});

test('a new trip from Practice restarts the count even after an earlier one in this page', () => {
  resetPracticeReturn();
  const h = fakeHistory(1);
  h.push();
  assert.equal(trackPracticeReturn(true, h, true), 1);
  h.push();
  assert.equal(trackPracticeReturn(true, h), 2);
  h.back(2);                         // Back to session → Practice; then Study this spot again
  h.push();
  assert.equal(trackPracticeReturn(true, h, true), 1);
});

test('existing history state is kept when stamping; junk stamps are ignored', () => {
  resetPracticeReturn();
  const h = fakeHistory(2);
  h.replaceState({ other: 'x' }, '');
  assert.equal(trackPracticeReturn(true, h, true), 1);
  assert.deepEqual(h.state, { other: 'x', [DEPTH_KEY]: 1 });
  assert.equal(depthOf({ [DEPTH_KEY]: -1 }), null);
  assert.equal(depthOf({ [DEPTH_KEY]: 1.5 }), null);
  assert.equal(depthOf('x'), null);
});
