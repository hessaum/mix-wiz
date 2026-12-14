// Report table model shared by every report kind (§2.7): pinned All / Filtered rows, header sort, highlight against
// the All row (▲ / ▼), CSV export. Pure module. Owner: WP7.
import type { SortSpec } from './params.ts';

export interface TableRowBase { key: string; pinned?: 'all' | 'filtered' }

export interface TableColumnModel<R> {
  key: string;
  /** Plain header text (CSV, aria-label). */
  title: string;
  /** Numeric value used for sorting, highlighting and default CSV output. */
  num?(r: R): number | null;
  /** Text value used for sorting (when `num` is absent) and CSV. */
  text?(r: R): string;
  /** Compare against the All row in highlight mode. */
  hl?: boolean;
  /** Minimum |Δ| against the All row that counts as above / below (default 0.02 = 2 pp). */
  tol?: number;
  sortable?: boolean;
}

/** Sorts items; pinned rows (All first, then Filtered) always stay on top in their own order. */
export function sortRows<R extends TableRowBase>(rows: readonly R[], cols: readonly TableColumnModel<R>[], sort: SortSpec | null): R[] {
  const pinned = rows.filter((r) => r.pinned).sort((a, b) => (a.pinned === 'all' ? 0 : 1) - (b.pinned === 'all' ? 0 : 1));
  const items = rows.filter((r) => !r.pinned);
  if (!sort) return [...pinned, ...items];
  const col = cols.find((c) => c.key === sort.key);
  if (!col || col.sortable === false) return [...pinned, ...items];
  const sign = sort.dir === 'desc' ? -1 : 1;
  const decorated = items.map((r, i) => ({ r, i, n: col.num ? col.num(r) : null, t: col.text ? col.text(r) : '' }));
  decorated.sort((x, y) => {
    if (col.num) {
      const a = x.n;
      const b = y.n;
      const an = a == null || !Number.isFinite(a);
      const bn = b == null || !Number.isFinite(b);
      if (an && bn) return x.i - y.i;
      if (an) return 1; // missing values always last
      if (bn) return -1;
      if (a !== b) return sign * ((a as number) - (b as number));
      return x.i - y.i;
    }
    const c = x.t.localeCompare(y.t, undefined, { numeric: true });
    return c !== 0 ? sign * c : x.i - y.i;
  });
  return [...pinned, ...decorated.map((d) => d.r)];
}

/** Next sort state when a header is activated: asc → desc → none (default order). */
export function nextSort(cur: SortSpec | null, key: string, firstDir: 'asc' | 'desc' = 'desc'): SortSpec | null {
  if (!cur || cur.key !== key) return { key, dir: firstDir };
  if (cur.dir === firstDir) return { key, dir: firstDir === 'asc' ? 'desc' : 'asc' };
  return null;
}

export type Trend = 'up' | 'down' | null;

/** ▲ when the value is above the All row by at least `tol`, ▼ when below; null otherwise or when either is missing. */
export function trendOf(v: number | null | undefined, base: number | null | undefined, tol = 0.02): Trend {
  if (v == null || base == null || !Number.isFinite(v) || !Number.isFinite(base)) return null;
  const d = v - base;
  if (d >= tol - 1e-12) return 'up';
  if (d <= -tol + 1e-12) return 'down';
  return null;
}

function csvCell(s: string): string {
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a header line; numbers keep 4 decimals (frequencies stay fractions 0..1, EV in bb). */
export function toCsv<R extends TableRowBase>(cols: readonly TableColumnModel<R>[], rows: readonly R[]): string {
  const head = cols.map((c) => csvCell(c.title)).join(',');
  const body = rows.map((r) => cols.map((c) => {
    if (c.text) return csvCell(c.text(r));
    const n = c.num?.(r);
    return n == null || !Number.isFinite(n) ? '' : String(Math.round(n * 10000) / 10000);
  }).join(','));
  return [head, ...body].join('\n') + '\n';
}

/** Filtered-row share label: "Filtered (62% of reach)". */
export function filteredLabel(share: number | null): string {
  return share == null || !Number.isFinite(share) ? 'Filtered' : `Filtered (${Math.round(share * 100)}% of reach)`;
}
