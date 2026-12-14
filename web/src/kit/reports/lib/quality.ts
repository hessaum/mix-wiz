// Solution-quality report helpers (§2.7 `quality`, §2.14.4). Pure module. Owner: WP7.
import type { CatalogEntry } from '../../../contracts/data.ts';

/**
 * Notes-column text for TD equivalence: the catalog's `equivalentTo` is the EXPECTED static group (checked in CI, not at
 * runtime), so it reads "expected identical"; once the group's summaries are loaded and hash equal (`verified` keys incl.
 * itself, from `tdEquivalentKeys`) it reads "identical … (verified)".
 */
export function equivalenceNote(e: Pick<CatalogEntry, 'caps'>, verified: readonly string[] | null): string {
  if (verified && verified.length > 1) return `identical to ${verified.length - 1} other (verified)`;
  const n = e.caps.equivalentTo?.length ?? 0;
  return n ? `expected identical to ${n} other` : '';
}

/** The row of `file` (a catalog file name, one of its companion files, or its key), or null. */
export function focusRowKey(entries: readonly (Pick<CatalogEntry, 'key' | 'file'> & { companions?: readonly string[] })[], file: string | null | undefined): string | null {
  if (!file) return null;
  const name = file.replace(/^.*\//, '');
  return (entries.find((e) => e.file === name || e.key === file) ?? entries.find((e) => e.companions?.includes(name)))?.key ?? null;
}
