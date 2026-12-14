// Stable sorting for DataTable (pure, tested). Owner: WP1.

export type SortDir = 'asc' | 'desc';

/**
 * A row comparator. A comparator made by `byNumber` also carries `missing(r)`: rows without a value, which `sortRows`
 * keeps last in both directions (input order among them).
 */
export type RowCmp<R> = ((a: R, b: R) => number) & { missing?: (r: R) => boolean };

/** Stable sort by `cmp` (ascending comparator); 'desc' reverses the comparator, ties keep input order. */
export function sortRows<R>(rows: readonly R[], cmp: RowCmp<R> | undefined, dir: SortDir): R[] {
  if (!cmp) return [...rows];
  const sign = dir === 'asc' ? 1 : -1;
  const miss = cmp.missing;
  const present = miss ? rows.filter((r) => !miss(r)) : rows;
  const absent = miss ? rows.filter((r) => miss(r)) : [];
  const out = present.map((r, i) => ({ r, i })).sort((a, b) => {
    const c = cmp(a.r, b.r);
    return (Number.isNaN(c) ? 0 : c * sign) || a.i - b.i;
  }).map((x) => x.r);
  return absent.length ? [...out, ...absent] : out;
}

/** Next sort state when a header is activated: a new column starts descending (stats first), the same column flips. */
export function nextSort(cur: { key: string; dir: SortDir } | null, key: string): { key: string; dir: SortDir } {
  if (!cur || cur.key !== key) return { key, dir: 'desc' };
  return { key, dir: cur.dir === 'desc' ? 'asc' : 'desc' };
}

/**
 * Comparator helper for numbers. Rows whose value is null / undefined / NaN are "missing": `sortRows` puts them last in
 * both directions; used on its own the comparator sorts them after every number (ascending).
 */
export function byNumber<R>(get: (r: R) => number | null | undefined): RowCmp<R> {
  const missing = (r: R) => { const v = get(r); return v == null || Number.isNaN(v); };
  const cmp: RowCmp<R> = (a, b) => {
    const x = get(a);
    const y = get(b);
    const xv = x == null || Number.isNaN(x) ? Infinity : x;
    const yv = y == null || Number.isNaN(y) ? Infinity : y;
    return xv === yv ? 0 : xv < yv ? -1 : 1;
  };
  cmp.missing = missing;
  return cmp;
}

/** Comparator helper for strings (locale, numeric-aware). */
export function byText<R>(get: (r: R) => string): (a: R, b: R) => number {
  return (a, b) => get(a).localeCompare(get(b), undefined, { numeric: true, sensitivity: 'base' });
}
