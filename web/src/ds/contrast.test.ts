import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allInkPairs, contrastRatio, lowContrastPairs, normalizeHex } from './contrast.ts';
import { ACTION_HEX, GRADE_META } from './actionColors.ts';


test('contrastRatio: WCAG reference values', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(contrastRatio('#ffffff', '#000000'), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
  assert.ok(Math.abs(contrastRatio('#767676', '#ffffff') - 4.54) < 0.01);
  assert.equal(contrastRatio('#fff', '#000'), 21);
  assert.throws(() => contrastRatio('red', '#000'));
});

test('normalizeHex', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex('0b0f16'), '#0b0f16');
  assert.equal(normalizeHex('#12345'), null);
});

test('allInkPairs covers every action, draw and grade fill in both themes', () => {
  const pairs = allInkPairs();
  const perTheme = Object.keys(ACTION_HEX.dark).length + Object.keys(GRADE_META).length + 9 + 9;
  assert.equal(pairs.length, perTheme * 2);
  for (const theme of ['dark', 'dark-cvd'] as const) {
    const names = new Set(pairs.filter((p) => p.theme === theme).map((p) => p.name));
    for (const t of ['--act-fold', '--act-allin', '--act-agg-6', '--draw-0', '--draw-3', '--grade-best', '--grade-off', '--ev step -4', '--ev step 0', '--ev step +4', '--seq-1', '--seq-9']) {
      assert.ok(names.has(t), `${theme} lacks ${t}`);
    }
  }
  for (const p of pairs) assert.ok(p.ink === '#0b0f16' || p.ink === '#ffffff', `${p.name} ink ${p.ink}`);
});

test('every fill/ink pair reaches 4.5:1 in both themes', () => {
  const bad = lowContrastPairs(4.5);
  assert.deepEqual(bad.map((p) => `${p.theme} ${p.name} ${p.fill}/${p.ink} ${p.ratio.toFixed(2)}`), []);
});

test('the inks of §3.1.4 that the old fixed-ink rule got wrong are white', () => {
  const dark = allInkPairs().filter((p) => p.theme === 'dark');
  const ink = (n: string) => dark.find((p) => p.name === n)?.ink;
  assert.equal(ink('--act-agg-5'), '#ffffff');
  assert.equal(ink('--act-agg-6'), '#ffffff');
  assert.equal(ink('--act-allin'), '#ffffff');
  assert.equal(ink('--draw-3'), '#ffffff');
  assert.equal(ink('--act-fold'), '#0b0f16');
});

test('CVD aggressive-5 (#bd560b) and dark EV step −3 (--ev-neg #e87660) reach 4.5:1 (WP1 R1, R2 applied)', () => {
  const r = (theme: string, name: string) => { const p = allInkPairs().find((x) => x.theme === theme && x.name === name); return p ? contrastRatio(p.fill, p.ink) : 0; };
  assert.ok(r('dark-cvd', '--act-agg-5') >= 4.5, `CVD agg-5 ${r('dark-cvd', '--act-agg-5')}`);
  assert.ok(r('dark', '--ev step -3') >= 4.5, `dark EV -3 ${r('dark', '--ev step -3')}`);
});
