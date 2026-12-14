import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ECHO_DEPTH, echoKey, initSplit, moveDivider, normalizeSizes, parseStoredSizes, rememberSent, syncSplit, type SplitModel } from './math.ts';

const close = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9);

test('normalizeSizes: any positive weights to fractions summing to 1', () => {
  assert.ok(close(normalizeSizes([1, 3], 2), [0.25, 0.75]));
  assert.ok(close(normalizeSizes([30, 70], 2), [0.3, 0.7]));
  assert.ok(close(normalizeSizes([200, 0, NaN], 3), [200 / 202, 1 / 202, 1 / 202])); // bad weights count as 1
  assert.ok(close(normalizeSizes([], 2), [0.5, 0.5]));
  assert.ok(close(normalizeSizes([1, 1, 1, 1], 3), [1 / 3, 1 / 3, 1 / 3]));
});

test('moveDivider: only the two neighbours change, minimums hold', () => {
  assert.ok(close(moveDivider([0.3, 0.3, 0.4], 0, 0.1, []), [0.4, 0.2, 0.4]));
  assert.ok(close(moveDivider([0.3, 0.3, 0.4], 1, -0.5, []), [0.3, 0, 0.7]));
  assert.ok(close(moveDivider([0.5, 0.5], 0, 0.4, [0.1, 0.2]), [0.8, 0.2]));
  assert.ok(close(moveDivider([0.5, 0.5], 0, -0.9, [0.1, 0.2]), [0.1, 0.9]));
  // minimums that cannot both hold: the first pane's wins, the pair still sums to what it was
  const m = moveDivider([0.5, 0.5], 0, 0, [0.7, 0.7]);
  assert.ok(Math.abs(m[0] + m[1] - 1) < 1e-9 && m[0] >= 0.7 - 1e-9);
  assert.deepEqual(moveDivider([0.5, 0.5], 3, 0.1, []), [0.5, 0.5]); // no such divider
});

test('parseStoredSizes: validates arity and values', () => {
  assert.ok(close(parseStoredSizes('[1,3]', 2) ?? [], [0.25, 0.75]));
  assert.equal(parseStoredSizes(null, 2), null);
  assert.equal(parseStoredSizes('[0.5,0.5]', 3), null);
  assert.equal(parseStoredSizes('[0.5,-1]', 2), null);
  assert.equal(parseStoredSizes('{"a":1}', 1), null);
  assert.equal(parseStoredSizes('not json', 2), null);
});

// ───────────── controlled mode (SplitModel) ─────────────

/** What the component does on a committed change: set the panes, then remember the report. */
const commit = (st: SplitModel, fr: number[]): SplitModel => ({ ...st, fr, sent: rememberSent(st.sent, fr) });

test('controlled: a persisted size renders, defaultSizes is the reset target', () => {
  const st = initSplit({ sizes: [0.7, 0.3], defaultSizes: [3, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.7, 0.3]));
  assert.ok(close(st.base, [0.75, 0.25]));
  // without defaultSizes the reset target is the mounted sizes (the old behaviour)
  assert.ok(close(initSplit({ sizes: [0.7, 0.3], n: 2, controlled: true }).base, [0.7, 0.3]));
  // localStorage wins over sizes for the panes, never for the reset target
  const u = initSplit({ sizes: [1, 1], n: 2, controlled: false }, [0.2, 0.8]);
  assert.ok(close(u.fr, [0.2, 0.8]) && close(u.base, [0.5, 0.5]));
});

test('controlled: the echo of a report leaves the panes and the reset target alone', () => {
  let st = initSplit({ sizes: [0.7, 0.3], defaultSizes: [3, 1], n: 2, controlled: true });
  st = commit(st, [0.6, 0.4]);
  const same = syncSplit(st, { sizes: [0.7, 0.3], defaultSizes: [3, 1], n: 2, controlled: true });
  assert.equal(same, st); // unchanged props: the same object (no re-render loop)
  // the consumer rounds what it stores: still an echo
  st = syncSplit(st, { sizes: [0.6001, 0.3999], defaultSizes: [3, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.6, 0.4]));
  assert.ok(close(st.base, [0.75, 0.25]));
  assert.deepEqual(st.sent, []);
});

test('controlled: late echoes (A then B reported, A echoed after B rendered) do not move the panes back', () => {
  let st = initSplit({ sizes: [0.5, 0.5], defaultSizes: [1, 1], n: 2, controlled: true });
  st = commit(st, [0.6, 0.4]);
  st = commit(st, [0.65, 0.35]);
  st = syncSplit(st, { sizes: [0.6, 0.4], defaultSizes: [1, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.65, 0.35]));
  assert.deepEqual(st.sent, [echoKey([0.65, 0.35])]); // A and everything older dropped
  st = syncSplit(st, { sizes: [0.65, 0.35], defaultSizes: [1, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.65, 0.35]));
  assert.deepEqual(st.sent, []);
});

test('controlled: a non-echo sizes (a preset) moves the panes; reset target follows defaultSizes when given', () => {
  let st = initSplit({ sizes: [0.7, 0.3], defaultSizes: [3, 1], n: 2, controlled: true });
  st = commit(st, [0.6, 0.4]);
  st = syncSplit(st, { sizes: [2, 1], defaultSizes: [2, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [2 / 3, 1 / 3]));
  assert.ok(close(st.base, [2 / 3, 1 / 3]));
  assert.deepEqual(st.sent, []);
  // without defaultSizes the new sizes become the reset target
  let t = initSplit({ sizes: [0.7, 0.3], n: 2, controlled: true });
  t = syncSplit(t, { sizes: [1, 3], n: 2, controlled: true });
  assert.ok(close(t.fr, [0.25, 0.75]) && close(t.base, [0.25, 0.75]));
});

test('controlled: a new defaultSizes alone retargets the reset, the panes stay', () => {
  let st = initSplit({ sizes: [0.6, 0.4], defaultSizes: [3, 1], n: 2, controlled: true });
  st = syncSplit(st, { sizes: [0.6, 0.4], defaultSizes: [1, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.6, 0.4]));
  assert.ok(close(st.base, [0.5, 0.5]));
  // reset = commit(base): reported, and its echo is then recognised
  st = commit(st, st.base);
  st = syncSplit(st, { sizes: [0.5, 0.5], defaultSizes: [1, 1], n: 2, controlled: true });
  assert.ok(close(st.fr, [0.5, 0.5]) && st.sent.length === 0);
});

test('uncontrolled: every sizes change moves the panes (no echo matching); pane count changes resize', () => {
  let st = initSplit({ sizes: [1, 1], n: 2, controlled: false });
  st = { ...st, sent: rememberSent(st.sent, [0.6, 0.4]) };
  st = { ...st, fr: [0.6, 0.4] };
  st = syncSplit(st, { sizes: [0.6, 0.4], n: 2, controlled: false });
  assert.ok(close(st.fr, [0.6, 0.4]) && close(st.base, [0.6, 0.4]));
  st = syncSplit(st, { sizes: [1, 1, 2], n: 3, controlled: true });
  assert.ok(close(st.fr, [0.25, 0.25, 0.5]));
});

test('rememberSent: most recent last, deduplicated, bounded', () => {
  let sent: string[] = [];
  for (let i = 0; i < ECHO_DEPTH + 3; i++) sent = rememberSent(sent, [i / 100, 1 - i / 100]);
  assert.equal(sent.length, ECHO_DEPTH);
  assert.equal(sent[sent.length - 1], echoKey([(ECHO_DEPTH + 2) / 100, 1 - (ECHO_DEPTH + 2) / 100]));
  sent = rememberSent(sent, [0.05, 0.95]);
  assert.equal(sent.filter((k) => k === echoKey([0.05, 0.95])).length, 1);
  assert.equal(sent[sent.length - 1], echoKey([0.05, 0.95]));
});
