// Review / hand-history wording for limps (multiway SB complete) and the Triple Draw complete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { potTypeText } from './analyze.ts';
import { tokenLabel } from '../../domain/hhParse.ts';

test('pot type and token wording for limps and the Triple Draw complete', () => {
  assert.equal(potTypeText(['@SB', 'l', 'x']), 'in a limped pot');
  assert.equal(potTypeText(['@SB', 'l', 'r5', 'c']), 'in a raised limped pot');
  assert.equal(potTypeText(['c', 'x', 'p'], 'td'), 'in a completed pot');
  assert.equal(potTypeText(['r', 'c', 'p'], 'td'), 'in a single-raised pot');
  assert.equal(tokenLabel('c', 'td', true), 'Complete');
  assert.equal(tokenLabel('c', 'td'), 'Call');
  assert.equal(tokenLabel('c', 'mw', true), 'Call');
});
