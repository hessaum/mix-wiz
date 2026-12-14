// Screen hotkey declarations (contracts/hotkeys.ts, §2.11): no drift from the modules that register the bindings, and
// the shell's start-up declaration lists every one of them in Settings › Keyboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { HotkeyListing } from '../../contracts/app.ts';
import { SCREEN_HOTKEYS } from '../../contracts/hotkeys.ts';
import { keyboardGroups } from './keyboard.ts';

const src = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8');
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// ids generated in a loop in the source (`study.tab${d}`, `lab.focus${k}`)
const TEMPLATED = /^(study\.tab\d(\.rev)?|lab\.focus\d)$/;

test('static tables match the useHotkeys calls of their source modules (ids, keys, labels)', () => {
  for (const t of SCREEN_HOTKEYS) {
    const text = src(t.source);
    assert.match(text, new RegExp(`useHotkeys\\('${t.scope}'`), `${t.source} registers scope ${t.scope}`);
    for (const b of t.bindings) {
      if (TEMPLATED.test(b.id)) continue;
      assert.match(text, new RegExp(`id: '${esc(b.id)}', keys: '${esc(b.keys)}', label: '${esc(b.label)}'`), `${t.source}: ${b.id} = ${b.keys} "${b.label}"`);
    }
    // the converse: every literal binding of the module is listed
    const listed = new Set(t.bindings.map((b) => b.id));
    for (const m of text.matchAll(/\{ id: '([\w.]+)', keys: '/g)) assert.ok(listed.has(m[1]), `${t.source}: ${m[1]} is missing from SCREEN_HOTKEYS`);
  }
  assert.match(src('kit/StudyWorkspace/StudyPage.tsx'), /\[1, 2, 3, 4, 5\]\.flatMap\(\(d\) => \[\s*\{ id: `study\.tab\$\{d\}`, keys: String\(d\)/);
  assert.match(src('routes/lab/EquityPage.tsx'), /FOCUS_KEYS = \[1, 2, 3, 4, 5, 6\]/);
});

test('SCREEN_HOTKEYS list Study, Review and Lab in Settings › Keyboard with no placeholder group', () => {
  const listed: HotkeyListing[] = SCREEN_HOTKEYS.flatMap((t) => t.bindings.map((b) => ({ ...b, scope: t.scope, defaultKeys: b.keys })));
  assert.equal(new Set(listed.map((l) => l.id)).size, listed.length, 'ids are unique');
  const groups = keyboardGroups(listed);
  for (const sc of ['study', 'review', 'lab'] as const) assert.ok(groups.some((g) => g.scope === sc && g.items.length > 0), sc);
  assert.ok(groups.every((g) => g.items.length > 0), 'no placeholder groups');
});

test('each declared binding id is registered by its source module only (no shadowing duplicate, e.g. study.drawlab)', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = (readdirSync(root, { recursive: true }) as string[])
    .map((f) => f.split('\\').join('/'))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith('contracts/') && !f.includes('__fixtures__/'))
    // useReadHotkeys is mounted by the kit/read gallery fixture only (Study registers its own keys in StudyPage)
    .filter((f) => f !== 'kit/read/hotkeys.ts');
  const text = new Map(files.map((f) => [f, src(f)]));
  for (const t of SCREEN_HOTKEYS) {
    for (const b of t.bindings) {
      if (TEMPLATED.test(b.id)) continue;
      const where = files.filter((f) => text.get(f)!.includes(`id: '${b.id}'`));
      assert.deepEqual(where, [t.source], `${b.id} is registered in ${where.join(', ')}`);
    }
  }
});
