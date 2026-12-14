// Report table (§2.7): pinned "All (100%)" and "Filtered" rows, sortable headers (click or Enter / Space), highlight
// against the All row (▲ / ▼ with the leak colours; colour is never the only signal), row actions, expandable rows
// and roving row focus (↑ / ↓ / Home / End, Enter activates). Below 600 px (§2.13) the rows render as cards (label /
// value pairs plus the row actions, with a sort select), like DataTable mobile="cards"; wider, horizontal overflow stays
// inside the table with the first column sticky. Owner: WP7.
import { Fragment, useCallback, useMemo, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Select } from '@ds';
import type { Highlight, SortSpec } from './lib/params.ts';
import { nextSort, sortRows, trendOf, type TableColumnModel, type TableRowBase } from './lib/table.ts';
import s from './Report.module.css';

export interface ReportColumn<R> extends TableColumnModel<R> {
  header: ReactNode;
  render(r: R): ReactNode;
  align?: 'left' | 'right' | 'center';
  width?: number | string;
  /** First sort direction when the header is activated (numbers default to desc). */
  firstDir?: 'asc' | 'desc';
  /** Hidden below 600 px. */
  hideXs?: boolean;
  title: string;
}

export interface ReportTableProps<R extends TableRowBase> {
  columns: readonly ReportColumn<R>[];
  rows: readonly R[];
  sort: SortSpec | null;
  onSort(s: SortSpec | null): void;
  highlight: Highlight;
  caption?: string;
  selectedKey?: string | null;
  onSelect?(r: R): void;
  rowActions?(r: R): ReactNode;
  expanded?: string | null;
  renderExpanded?(r: R): ReactNode;
  dimRow?(r: R): boolean;
  empty?: ReactNode;
  /** Shown under the pinned rows when only pinned rows remain (e.g. filters match nothing). */
  itemsEmpty?: ReactNode;
  testId?: string;
}

const XS_QUERY = '(max-width: 599px)';
function subscribeXs(cb: () => void): () => void {
  const mq = typeof window !== 'undefined' ? window.matchMedia?.(XS_QUERY) : null;
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
}
/** xs breakpoint (< 600 px, §2.13). */
export function useIsXs(): boolean {
  return useSyncExternalStore(subscribeXs, () => (typeof window !== 'undefined' ? !!window.matchMedia?.(XS_QUERY).matches : false), () => false);
}

export function ReportTable<R extends TableRowBase>(props: ReportTableProps<R>) {
  const xs = useIsXs();
  return xs ? <ReportCards {...props} /> : <ReportGrid {...props} />;
}

function ReportGrid<R extends TableRowBase>({ columns, rows, sort, onSort, highlight, caption, selectedKey, onSelect, rowActions, expanded, renderExpanded, dimRow, empty, itemsEmpty, testId }: ReportTableProps<R>) {
  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const allRow = rows.find((r) => r.pinned === 'all') ?? null;
  const bodyRef = useRef<HTMLTableSectionElement>(null);

  const onKey = useCallback((e: KeyboardEvent<HTMLTableSectionElement>) => {
    const tr = (e.target as HTMLElement).closest('tr[data-rowkey]') as HTMLTableRowElement | null;
    if (!tr || !bodyRef.current) return;
    const all = [...bodyRef.current.querySelectorAll<HTMLTableRowElement>('tr[data-rowkey]')];
    const i = all.indexOf(tr);
    let j = -1;
    if (e.key === 'ArrowDown') j = Math.min(all.length - 1, i + 1);
    else if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = all.length - 1;
    else if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) {
      e.preventDefault();
      const r = sorted.find((x) => x.key === tr.dataset.rowkey);
      if (r && onSelect) onSelect(r);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    all.forEach((el, k) => { el.tabIndex = k === j ? 0 : -1; });
    all[j]?.focus();
  }, [sorted, onSelect]);

  const ncols = columns.length + (rowActions ? 1 : 0);
  const focusKey = selectedKey != null && sorted.some((r) => r.key === selectedKey) ? selectedKey : sorted[0]?.key ?? null;
  if (!rows.length) return <div className={s.tableEmpty}>{empty ?? 'No rows'}</div>;

  return (
    <div className={s.tableWrap} data-test={testId}>
      <table className={s.table}>
        {caption && <caption className={s.srOnly}>{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c, ci) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : 'none';
              const sortable = c.sortable !== false;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sortable ? ariaSort : undefined}
                  className={`${ci === 0 ? s.stickyCol : ''} ${c.hideXs ? s.hideXs : ''}`}
                  style={{ width: c.width, textAlign: c.align ?? (ci === 0 ? 'left' : 'right') }}
                >
                  {sortable ? (
                    <button type="button" className={s.sortBtn} data-active={active ? '' : undefined} onClick={() => onSort(nextSort(sort, c.key, c.firstDir ?? (c.num ? 'desc' : 'asc')))} title={`Sort by ${c.title}`}>
                      {c.header}
                      <span className={s.sortGlyph} aria-hidden>{active ? (sort?.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  ) : <span className={s.thText}>{c.header}</span>}
                </th>
              );
            })}
            {rowActions && <th scope="col" className={s.actionsTh}><span className={s.srOnly}>Actions</span></th>}
          </tr>
        </thead>
        <tbody ref={bodyRef} onKeyDown={onKey} data-roving="">
          {sorted.map((r) => {
            const isSel = selectedKey != null && selectedKey === r.key;
            const tab = r.key === focusKey ? 0 : -1;
            const dim = dimRow?.(r) ?? false;
            return (
              <Fragment key={r.key}>
                <tr
                  data-rowkey={r.key}
                  data-pinned={r.pinned ?? undefined}
                  data-selected={isSel ? '' : undefined}
                  data-dim={dim ? '' : undefined}
                  data-test={r.pinned ? `report-${r.pinned}-row` : 'report-row'}
                  tabIndex={tab}
                  aria-selected={onSelect ? isSel : undefined}
                  aria-expanded={renderExpanded ? expanded === r.key : undefined}
                  onClick={onSelect ? () => onSelect(r) : undefined}
                  className={onSelect ? s.clickRow : undefined}
                >
                  {columns.map((c, ci) => {
                    let trend: ReturnType<typeof trendOf> = null;
                    if (highlight !== 'none' && c.hl && !r.pinned && allRow && c.num) trend = trendOf(c.num(r), c.num(allRow), c.tol ?? 0.02);
                    const Tag = ci === 0 ? 'th' : 'td';
                    return (
                      <Tag
                        key={c.key}
                        scope={ci === 0 ? 'row' : undefined}
                        className={`${ci === 0 ? s.stickyCol : ''} ${c.hideXs ? s.hideXs : ''} ${trend ? (highlight === 'bg' ? s[`bg_${trend}`] : s[`tx_${trend}`]) : ''}`}
                        style={{ textAlign: c.align ?? (ci === 0 ? 'left' : 'right') }}
                      >
                        {c.render(r)}
                        {trend && <span className={s.trend} aria-label={trend === 'up' ? 'above average' : 'below average'}>{trend === 'up' ? '▲' : '▼'}</span>}
                      </Tag>
                    );
                  })}
                  {rowActions && <td className={s.actionsTd} onClick={(e) => e.stopPropagation()}>{rowActions(r)}</td>}
                </tr>
                {renderExpanded && expanded === r.key && (
                  <tr className={s.expandRow}>
                    <td colSpan={ncols}>{renderExpanded(r)}</td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {itemsEmpty != null && !sorted.some((r) => !r.pinned) && (
            <tr className={s.expandRow} data-test="report-items-empty"><td colSpan={ncols}>{itemsEmpty}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** xs: one card per row (pinned rows first), label / value pairs, row actions and the expanded content. */
function ReportCards<R extends TableRowBase>({ columns, rows, sort, onSort, highlight, caption, selectedKey, onSelect, rowActions, expanded, renderExpanded, dimRow, empty, itemsEmpty, testId }: ReportTableProps<R>) {
  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const allRow = rows.find((r) => r.pinned === 'all') ?? null;
  if (!rows.length) return <div className={s.tableEmpty}>{empty ?? 'No rows'}</div>;
  const [first, ...rest] = columns;
  const sortable = columns.filter((c) => c.sortable !== false);
  const activeCol = sort ? columns.find((c) => c.key === sort.key) : null;
  return (
    <div className={s.cardsWrap} data-test={testId} data-mode="cards">
      {sortable.length > 0 && (
        <div className={s.cardSort}>
          <span className={s.ctlLabel}>Sort</span>
          <Select ariaLabel={`Sort ${caption ?? 'rows'}`} value={activeCol ? activeCol.key : ''}
            options={[{ value: '', label: 'Default order' }, ...sortable.map((c) => ({ value: c.key, label: c.title }))]}
            onChange={(k) => { const c = columns.find((x) => x.key === k); onSort(c ? { key: c.key, dir: c.firstDir ?? (c.num ? 'desc' : 'asc') } : null); }} />
          {sort && activeCol && (
            <button type="button" className={s.linkBtn} onClick={() => onSort({ key: sort.key, dir: sort.dir === 'desc' ? 'asc' : 'desc' })}
              aria-label={sort.dir === 'desc' ? 'Descending; switch to ascending' : 'Ascending; switch to descending'}>
              <Icon name={sort.dir === 'desc' ? 'chevron-down' : 'chevron-up'} />{sort.dir === 'desc' ? 'High → low' : 'Low → high'}
            </button>
          )}
        </div>
      )}
      <ul className={s.cards} aria-label={caption ?? 'Rows'}>
        {sorted.map((r) => {
          const isSel = selectedKey != null && selectedKey === r.key;
          const dim = dimRow?.(r) ?? false;
          const actions = rowActions?.(r);
          return (
            <li key={r.key} className={s.card} data-rowkey={r.key} data-pinned={r.pinned ?? undefined} data-selected={isSel ? '' : undefined} data-dim={dim ? '' : undefined}
              data-test={r.pinned ? `report-${r.pinned}-row` : 'report-row'}>
              <div className={s.cardHead}>
                {onSelect
                  ? <button type="button" className={s.cardTitleBtn} onClick={() => onSelect(r)} aria-expanded={renderExpanded ? expanded === r.key : undefined} aria-pressed={!renderExpanded ? isSel : undefined}>{first?.render(r)}</button>
                  : <div className={s.cardTitle}>{first?.render(r)}</div>}
              </div>
              {rest.length > 0 && (
                <dl className={s.cardGrid}>
                  {rest.map((c) => {
                    let trend: ReturnType<typeof trendOf> = null;
                    if (highlight !== 'none' && c.hl && !r.pinned && allRow && c.num) trend = trendOf(c.num(r), c.num(allRow), c.tol ?? 0.02);
                    return (
                      <div key={c.key} className={`${s.cardItem} ${c.width != null && typeof c.width === 'number' && c.width >= 160 ? s.cardWide : ''}`}>
                        <dt>{c.title}</dt>
                        <dd className={trend ? (highlight === 'bg' ? s[`bg_${trend}`] : s[`tx_${trend}`]) : undefined}>
                          {c.render(r)}
                          {trend && <span className={s.trend} aria-label={trend === 'up' ? 'above average' : 'below average'}>{trend === 'up' ? '▲' : '▼'}</span>}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
              {actions != null && actions !== false && <div className={s.cardActions}>{actions}</div>}
              {renderExpanded && expanded === r.key && <div className={s.cardExpand}>{renderExpanded(r)}</div>}
            </li>
          );
        })}
        {itemsEmpty != null && !sorted.some((r) => !r.pinned) && <li className={s.card} data-test="report-items-empty">{itemsEmpty}</li>}
      </ul>
    </div>
  );
}
