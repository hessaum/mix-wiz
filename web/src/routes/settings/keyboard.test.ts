// Settings › Keyboard grouping (§2.11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HotkeyListing } from '../../contracts/app.ts';
import { keyboardGroups } from './keyboard.ts';

const L = (id: string, scope: HotkeyListing['scope'], group: string, keys = 'X'): HotkeyListing => ({ id, scope, group, keys, defaultKeys: keys, label: id });

test('keyboardGroups: scope order, one group per scope × group, no placeholder groups', () => {
  const groups = keyboardGroups([
    L('practice.fold', 'practice', 'Table', 'F'),
    L('reports.view', 'reports', 'Reports', 'W'),
    L('global.search', 'global', 'Navigation', 'Mod+K'),
    L('study.view.next', 'study', 'Strategy', '1'),
    L('study.nav.back', 'study', 'Navigation', 'Backspace'),
    L('practice.study', 'practice', 'Table', 'G'),
  ]);
  assert.deepEqual(groups.map((g) => g.title), ['Everywhere · Navigation', 'Study · Strategy', 'Study · Navigation', 'Reports', 'Practice · Table']);
  assert.deepEqual(groups.find((g) => g.title === 'Practice · Table')?.items.map((l) => l.id), ['practice.fold', 'practice.study']);
  // every group has rows (Study, Review and Lab are declared at app start, so no scope needs a placeholder); titles
  // are unique (React keys)
  assert.ok(groups.every((g) => g.items.length > 0));
  assert.equal(new Set(groups.map((g) => g.title)).size, groups.length);
});
