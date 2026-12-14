// WP0a: hotkey presets (SPEC §2.9.8): the legacy preset remaps the published practice ids without collisions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRACTICE_HOTKEYS } from '../contracts/app.ts';
import { SCREEN_HOTKEYS } from '../contracts/hotkeys.ts';
import { HotkeyManager, LEGACY_PRESET, parseKeys } from './hotkeys.ts';

const env = { overlayOpen: () => false, inRoving: () => false, isTyping: () => false };

test('legacy preset: A raise, S call, D fold, G study, all-in off A; no conflict in the practice scope', () => {
  const m = new HotkeyManager(env);
  m.register('practice', () => Object.values(PRACTICE_HOTKEYS).map((b) => ({ ...b, label: b.id, group: 'Practice', run: () => {} })));
  m.setPreset('legacy');
  const keys = Object.fromEntries(m.list().map((l) => [l.id, l.keys]));
  assert.equal(keys['practice.raise'], 'A');
  assert.equal(keys['practice.call'], 'S');
  assert.equal(keys['practice.fold'], 'D');
  assert.equal(keys['practice.study'], 'G');
  assert.notEqual(keys['practice.allin'], 'A');
  const seen = new Set<string>();
  for (const k of Object.values(keys)) { assert.ok(parseKeys(k)); assert.ok(!seen.has(k), `duplicate ${k}`); seen.add(k); }
  for (const id of Object.keys(LEGACY_PRESET)) assert.ok(Object.values(PRACTICE_HOTKEYS).some((b) => b.id === id));
  assert.deepEqual(m.importJson('{}'), { ok: true, count: 0 });
});

test('declared(): registered and declared bindings with effective keys; conflicts include declared ones', () => {
  const m = new HotkeyManager(env);
  const off = m.register('study', () => [{ id: 'study.train', keys: 'T', label: 'Train', group: 'Study', run: () => {} }]);
  off();
  m.declare('practice', Object.values(PRACTICE_HOTKEYS).map((b) => ({ id: b.id, keys: b.keys, label: b.id, group: 'Table' })));
  let notified = 0;
  m.subscribeRegistry(() => { notified++; });
  m.declare('practice', [{ id: PRACTICE_HOTKEYS.fold.id, keys: 'F', label: PRACTICE_HOTKEYS.fold.id, group: 'Table' }]);
  assert.equal(notified, 0, 'an unchanged declaration does not notify');
  m.setPreset('legacy');
  const d = Object.fromEntries(m.declared().map((l) => [l.id, l]));
  assert.equal(d['study.train']?.keys, 'T', 'a binding seen earlier stays listed after unmount');
  assert.equal(d['practice.raise']?.keys, 'A', 'the legacy preset applies to declared bindings');
  assert.equal(d['practice.raise']?.defaultKeys, 'R');
  assert.equal(m.effectiveKeys({ id: 'practice.fold', keys: 'F' }), 'D');
  assert.equal(m.list().some((l) => l.id === 'practice.raise'), false, 'list() keeps registered bindings only');
  const r = m.importJson('{"practice.pat": "D"}');
  assert.equal(r.ok, false, 'an override colliding with a declared (unmounted) binding is rejected');
});

test('screen declarations at start: every Study / Review / Lab binding is listed; shared default keys are no import conflict', () => {
  const m = new HotkeyManager(env);
  for (const t of SCREEN_HOTKEYS) m.declare(t.scope, t.bindings);
  const listed = m.declared();
  for (const t of SCREEN_HOTKEYS) for (const b of t.bindings) assert.ok(listed.some((l) => l.id === b.id && l.scope === t.scope && l.keys === b.keys), b.id);
  // Escape on Review › Hands and › Leaks, Y on Lab › Equity and the Hand report: by design, not a conflict
  assert.deepEqual(m.importJson('{}'), { ok: true, count: 0 });
  assert.deepEqual(m.importJson('{"study.train": "Shift+T"}'), { ok: true, count: 1 });
  // an override landing on another binding's keys in the same scope (or on a global one) is still rejected
  assert.equal(m.importJson('{"review.star": "Escape"}').ok, false);
  assert.equal(m.importJson('{"study.train": "R"}').ok, false, 'study.train vs study.random');
  m.register('global', () => [{ id: 'global.search', keys: 'Mod+K', label: 'Search', group: 'Navigation', run: () => {} }]);
  assert.equal(m.importJson('{"lab.view": "Mod+K"}').ok, false, 'lab.view vs a global binding');
  // a remap that frees the keys of a shared pair is fine
  assert.deepEqual(m.importJson('{"review.leaks.close": "Shift+Escape"}'), { ok: true, count: 1 });
});
