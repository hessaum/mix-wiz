import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INK_DARK, INK_LIGHT } from '../actionColors.ts';
import { contrastRatio } from '../contrast.ts';
import { divInk, divStepFill, divStyle, DIV_STEPS, heatInkPairs, seqInk, seqStyle } from './scale.ts';


test('divStyle: steps, fills and the ink of the step', () => {
  assert.deepEqual(divStyle(-1), { background: 'var(--ev-neg)', color: divInk(-4), step: -4 });
  assert.deepEqual(divStyle(1), { background: 'var(--ev-pos)', color: divInk(4), step: 4 });
  assert.equal(divStyle(0).background, 'var(--ev-zero)');
  assert.equal(divStyle(-0.75).background, 'color-mix(in srgb, var(--ev-neg) 75%, var(--ev-zero))');
  assert.equal(divStyle(0.5, [-2, 2]).step, 1);
  assert.equal(divStyle(3, [-2, 2]).step, 4); // clamped
  assert.equal(divStyle(Number.NaN).step, 0);
  assert.equal(divStyle(1, [0, 0]).background, 'var(--ev-zero)');
  for (const st of DIV_STEPS) assert.ok([INK_DARK, INK_LIGHT].includes(divInk(st)), `step ${st}`);
  // never the theme text colour (--text is not one of the two inks)
  for (let v = -1; v <= 1; v += 0.125) assert.ok(!divStyle(v).color.startsWith('var('));
});

test('seqStyle: 9 steps over the domain', () => {
  assert.deepEqual(seqStyle(0), { background: 'var(--seq-1)', color: seqInk(0), step: 0 });
  assert.equal(seqStyle(1).background, 'var(--seq-9)');
  assert.equal(seqStyle(50, [0, 100]).step, 4);
  assert.equal(seqStyle(-5).step, 0);
  assert.equal(seqStyle(2, [2, 2]).step, 8);
  assert.equal(seqInk(0), INK_LIGHT);
  assert.equal(seqInk(8), INK_DARK);
});

test('the diverging fill matches the color-mix the cell renders', () => {
  assert.equal(divStepFill(-3, 'dark'), '#b96559');
  assert.equal(divStepFill(-3, 'dark-cvd'), '#ca7a37');
  assert.equal(divStepFill(0, 'dark-cvd'), '#2a3142');
});

test('every heat step reaches 4.5:1 with its ink in both themes', () => {
  const pairs = heatInkPairs();
  assert.equal(pairs.length, 2 * (9 + 9));
  const bad = pairs
    .map((p) => ({ ...p, r: contrastRatio(p.fill, p.ink) }))
    .filter((p) => p.r < 4.5)
    .map((p) => `${p.theme} ${p.name} ${p.fill}/${p.ink} ${p.r.toFixed(2)}`);
  assert.deepEqual(bad, []);
  // the theme-robust pick: dark ink on CVD −3 (5.80) rather than light (3.31)
  assert.equal(divInk(-3), INK_DARK);
  assert.equal(divInk(2), INK_LIGHT);
  assert.equal(divInk(-2), INK_LIGHT);
});
