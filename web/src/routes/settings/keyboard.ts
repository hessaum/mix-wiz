// Settings › Keyboard listing (§2.11): the registry's `declared()` bindings grouped by scope, then group. Pure module.
// Owner: WP7.
import type { HotkeyListing, HotkeyScope } from '../../contracts/app.ts';

/** Listing order of the scopes (Study, Review and Lab are declared at app start; Practice and Reports by Settings). */
export const SCOPE_ORDER: HotkeyScope[] = ['global', 'study', 'reports', 'practice', 'review', 'lab', 'modal'];
export const SCOPE_LABEL: Record<HotkeyScope, string> = { global: 'Everywhere', study: 'Study', reports: 'Reports', practice: 'Practice', review: 'Review', lab: 'Lab', modal: 'Dialogs' };

/** Settings › Keyboard rows: every binding of every scope from the registry's `declared()` (effective keys), grouped
 *  by scope then group, in SCOPE_ORDER. */
export function keyboardGroups(list: readonly HotkeyListing[]): { scope: HotkeyScope; title: string; items: HotkeyListing[] }[] {
  const out: { scope: HotkeyScope; title: string; items: HotkeyListing[] }[] = [];
  const rank = (sc: HotkeyScope) => { const i = SCOPE_ORDER.indexOf(sc); return i < 0 ? SCOPE_ORDER.length : i; };
  const scopes = [...new Set(list.map((l) => l.scope))].sort((a, b) => rank(a) - rank(b));
  for (const sc of scopes) {
    const mine = list.filter((l) => l.scope === sc);
    for (const g of [...new Set(mine.map((l) => l.group))]) {
      const title = g && g !== SCOPE_LABEL[sc] ? `${SCOPE_LABEL[sc] ?? sc} · ${g}` : SCOPE_LABEL[sc] ?? sc;
      out.push({ scope: sc, title, items: mine.filter((l) => l.group === g) });
    }
  }
  return out;
}
