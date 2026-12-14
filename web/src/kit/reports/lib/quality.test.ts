// Solution-quality helpers: TD equivalence wording and the `?file=` row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equivalenceNote, focusRowKey } from './quality.ts';

test('equivalenceNote: the static group is only expected; verified keys say so', () => {
  const e = { caps: { postDraw: true, equivalentTo: ['td:deuce:cash:25', 'td:deuce:cash:50', 'td:deuce:cash:150', 'td:deuce:cash:200'] } };
  assert.equal(equivalenceNote(e, null), 'expected identical to 4 other');
  assert.equal(equivalenceNote(e, ['td:deuce:cash:25', 'td:deuce:cash:50', 'td:deuce:cash:100']), 'identical to 2 other (verified)');
  assert.equal(equivalenceNote({ caps: {} }, null), '');
  assert.equal(equivalenceNote({ caps: { equivalentTo: [] } }, ['td:deuce:mtt:10']), '');
});

test('focusRowKey: by file name or key; null when absent', () => {
  const es = [{ key: 'hu:deuce:cash:100:pre', file: 'cash_100bb.json' }, { key: 'td:deuce:cash:100', file: 'td_deuce_cash_100bb.json', companions: ['tdwalk_deuce_cash_100bb.json'] }];
  assert.equal(focusRowKey(es, 'td_deuce_cash_100bb.json'), 'td:deuce:cash:100');
  assert.equal(focusRowKey(es, 'hu:deuce:cash:100:pre'), 'hu:deuce:cash:100:pre');
  assert.equal(focusRowKey(es, 'tdwalk_deuce_cash_100bb.json'), 'td:deuce:cash:100', 'a companion file finds its entry');
  assert.equal(focusRowKey(es, 'ranges/cash_100bb.json'), 'hu:deuce:cash:100:pre', 'a path is reduced to its name');
  assert.equal(focusRowKey(es, 'nope.json'), null);
  assert.equal(focusRowKey(es, null), null);
});
