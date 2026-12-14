// DataTable (SPEC §3.3 DataTableProps, §8.4 WP1): sortable (click or Enter / Space on a header; aria-sort), sticky
// header, sticky leading columns (`sticky`), responsive columns (`hideBelow` 'sm' < 600 px / 'md' < 900 px of the
// table's own width), mobile cards (`mobile="cards"` below 600 px: one card per row with a sort select), row
// selection (`selectedKey`, `onRowClick`; rows form a roving list: ↑/↓, Home/End, PageUp/PageDown, Enter / Space),
// density (`dense`, else the `html.density-*` row height), `empty` and `footer`.
// Column chooser support: `ColumnChooser` + `useColumnVisibility` (filter `columns` by the visible keys), and
// `selectionColumn()` for bulk-select checkboxes. Owner: WP1.
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { DataTableProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Popover } from '../Popover/index.tsx';
import { Select } from '../Select/index.tsx';
import { nextSort, sortRows, type SortDir } from './sort.ts';
import { useWidth } from './useWidth.ts';
import s from './DataTable.module.css';

export { byNumber, byText, nextSort, sortRows } from './sort.ts';
export type { RowCmp, SortDir } from './sort.ts';

export type DataTableColumn<R> = DataTableProps<R>['columns'][number];

const INTERACTIVE = 'button, a, input, select, textarea, label, [role="checkbox"], [data-no-row-click]';
const BP = { sm: 600, md: 900 } as const;
const SELECT_KEY = '__select';

export function DataTable<R,>({ rows, columns, rowKey, onRowClick, selectedKey, dense, empty, mobile = 'scroll', defaultSort, footer }: DataTableProps<R>) {
  const wrap = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap);
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(defaultSort ?? null);
  const visibleCols = columns.filter((c) => !c.hideBelow || width === 0 || width >= BP[c.hideBelow]);
  const sortCol = sort ? columns.find((c) => c.key === sort.key && c.sort) : undefined;
  const sorted = useMemo(() => (sortCol && sort ? sortRows(rows, sortCol.sort, sort.dir) : rows), [rows, sortCol, sort]);
  const cards = mobile === 'cards' && width > 0 && width < BP.sm;
  const interactive = !!onRowClick;

  // roving focus over rows
  const selIdx = selectedKey != null ? sorted.findIndex((r) => rowKey(r) === selectedKey) : -1;
  // The roving tab stop follows a row key (not an index), so it survives sorting; it starts on the selected row and
  // follows external selection changes.
  const [focusKey, setFocusKey] = useState<string | null>(selectedKey ?? null);
  const [prevSel, setPrevSel] = useState(selectedKey);
  if (prevSel !== selectedKey) { setPrevSel(selectedKey); if (selectedKey != null) setFocusKey(selectedKey); }
  const focusAt = focusKey != null ? sorted.findIndex((r) => rowKey(r) === focusKey) : -1;
  const activeIdx = focusAt >= 0 ? focusAt : selIdx >= 0 ? selIdx : 0;
  const rowRefs = useRef<(HTMLElement | null)[]>([]);

  const focusRow = (i: number) => {
    const n = sorted.length;
    if (n === 0) return;
    const k = Math.max(0, Math.min(n - 1, i));
    setFocusKey(rowKey(sorted[k]));
    rowRefs.current[k]?.focus();
  };
  const onRowKey = (e: KeyboardEvent, i: number, r: R) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if ((e.target as HTMLElement) !== e.currentTarget) return; // keys inside a cell control belong to it
    const page = Math.max(1, Math.floor((wrap.current?.clientHeight ?? 300) / 28) - 1);
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); focusRow(i + 1); break;
      case 'ArrowUp': e.preventDefault(); focusRow(i - 1); break;
      case 'Home': e.preventDefault(); focusRow(0); break;
      case 'End': e.preventDefault(); focusRow(sorted.length - 1); break;
      case 'PageDown': e.preventDefault(); focusRow(i + page); break;
      case 'PageUp': e.preventDefault(); focusRow(i - page); break;
      case 'Enter': case ' ': e.preventDefault(); onRowClick?.(r); break;
    }
  };
  const onRowClickEv = (e: MouseEvent, r: R) => {
    const hit = (e.target as HTMLElement).closest(INTERACTIVE);
    if (hit && hit !== e.currentTarget && e.currentTarget.contains(hit)) return;
    setFocusKey(rowKey(r));
    onRowClick?.(r);
  };

  // sticky offsets for leading sticky columns with numeric widths
  const stickyLeft = new Map<string, number>();
  { let acc = 0; for (const c of visibleCols) { if (!c.sticky) break; stickyLeft.set(c.key, acc); acc += typeof c.width === 'number' ? c.width : 0; } }
  const cellStyle = (c: DataTableColumn<R>): CSSProperties | undefined => {
    const st: CSSProperties = {};
    if (c.width != null) { st.width = c.width; st.minWidth = c.width; }
    if (stickyLeft.has(c.key)) st.left = stickyLeft.get(c.key);
    return Object.keys(st).length ? st : undefined;
  };

  const sortable = columns.filter((c) => c.sort);
  const selCol = visibleCols.find((c) => c.key === SELECT_KEY);
  const cardCols = visibleCols.filter((c) => c !== selCol);
  const headerText = (c: DataTableColumn<R>) => (typeof c.header === 'string' ? c.header : c.key);

  return (
    <div ref={wrap} className={s.root} data-dense={dense ? '' : undefined} data-mode={cards ? 'cards' : 'table'}>
      {cards ? (
        <>
          {(sortable.length > 0 || selCol) && (
            <div className={s.cardSort}>
              {selCol && <span className={s.cardSelAll}>{selCol.header}</span>}
              {sortable.length > 0 && <span className={s.cardSortLabel}>Sort</span>}
              {sortable.length > 0 && <Select
                ariaLabel="Sort by"
                value={sort?.key ?? ''}
                options={[{ value: '', label: 'Default order' }, ...sortable.map((c) => ({ value: c.key, label: headerText(c) }))]}
                onChange={(k) => setSort(k ? { key: k, dir: sort?.key === k ? sort.dir : 'desc' } : null)}
              />}
              {sort && (
                <button type="button" className={s.dirBtn} aria-label={sort.dir === 'desc' ? 'Descending; switch to ascending' : 'Ascending; switch to descending'}
                  onClick={() => setSort({ key: sort.key, dir: sort.dir === 'desc' ? 'asc' : 'desc' })}>
                  <Icon name={sort.dir === 'desc' ? 'chevron-down' : 'chevron-up'} size={16} />
                  {sort.dir === 'desc' ? 'High → low' : 'Low → high'}
                </button>
              )}
            </div>
          )}
          {sorted.length === 0 ? (
            <div className={s.empty}>{empty ?? 'No rows'}</div>
          ) : (
            <ul className={s.cards} role={interactive ? 'listbox' : 'list'} aria-label="Rows" data-roving={interactive ? '' : undefined}>
              {sorted.map((r, i) => {
                const k = rowKey(r);
                const [first, ...rest] = cardCols;
                return (
                  <li
                    key={k}
                    ref={(el) => { rowRefs.current[i] = el; }}
                    className={s.card}
                    role={interactive ? 'option' : 'listitem'}
                    aria-selected={interactive ? k === selectedKey : undefined}
                    data-selected={k === selectedKey ? '' : undefined}
                    data-interactive={interactive ? '' : undefined}
                    tabIndex={interactive ? (i === activeIdx ? 0 : -1) : undefined}
                    onClick={interactive ? (e) => onRowClickEv(e, r) : undefined}
                    onKeyDown={interactive ? (e) => onRowKey(e, i, r) : undefined}
                  >
                    <div className={s.cardHead}>
                      {first && <div className={s.cardTitle}>{first.cell(r)}</div>}
                      {selCol && <span className={s.cardSel}>{selCol.cell(r)}</span>}
                    </div>
                    {rest.length > 0 && (
                      <dl className={s.cardGrid}>
                        {rest.map((c) => (
                          <div key={c.key} className={s.cardItem}>
                            <dt>{c.header}</dt>
                            <dd data-align={c.align}>{c.cell(r)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <div className={s.scroll}>
          <table className={s.table} role={interactive ? 'grid' : undefined} aria-rowcount={sorted.length + 1}>
            <thead>
              <tr>
                {visibleCols.map((c) => {
                  const active = sort?.key === c.key && !!c.sort;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      className={s.th}
                      data-align={c.align ?? 'left'}
                      data-sticky={stickyLeft.has(c.key) ? '' : undefined}
                      aria-sort={active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : c.sort ? 'none' : undefined}
                      style={cellStyle(c)}
                    >
                      {c.sort ? (
                        <button type="button" className={s.sortBtn} data-active={active ? '' : undefined} onClick={() => setSort(nextSort(sort, c.key))}>
                          <span className={s.headText}>{c.header}</span>
                          <span className={s.sortIcon} aria-hidden>{active ? (sort?.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                        </button>
                      ) : (
                        <span className={s.headText}>{c.header}</span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody data-roving={interactive ? '' : undefined}>
              {sorted.length === 0 ? (
                <tr><td className={s.empty} colSpan={visibleCols.length}>{empty ?? 'No rows'}</td></tr>
              ) : sorted.map((r, i) => {
                const k = rowKey(r);
                const sel = k === selectedKey;
                return (
                  <tr
                    key={k}
                    ref={(el) => { rowRefs.current[i] = el; }}
                    className={s.tr}
                    aria-selected={interactive ? sel : undefined}
                    data-selected={sel ? '' : undefined}
                    data-interactive={interactive ? '' : undefined}
                    tabIndex={interactive ? (i === activeIdx ? 0 : -1) : undefined}
                    onClick={interactive ? (e) => onRowClickEv(e, r) : undefined}
                    onKeyDown={interactive ? (e) => onRowKey(e, i, r) : undefined}
                  >
                    {visibleCols.map((c) => (
                      <td key={c.key} className={s.td} data-align={c.align ?? 'left'} data-sticky={stickyLeft.has(c.key) ? '' : undefined} style={cellStyle(c)}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {footer != null && <div className={s.footer}>{footer}</div>}
    </div>
  );
}

// ───────────── column chooser support ─────────────

const COLS_PREFIX = 'mixwiz.columns.';

/** Visible column keys, persisted per `storageKey` in localStorage. Unknown stored keys are dropped. */
export function useColumnVisibility(storageKey: string, allKeys: readonly string[], defaults?: readonly string[]): [string[], (keys: string[]) => void] {
  const [keys, setKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(COLS_PREFIX + storageKey);
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(v)) return allKeys.filter((k) => v.includes(k));
    } catch { /* ignore */ }
    return [...(defaults ?? allKeys)];
  });
  const set = (next: string[]) => {
    const ordered = allKeys.filter((k) => next.includes(k));
    setKeys(ordered);
    try { localStorage.setItem(COLS_PREFIX + storageKey, JSON.stringify(ordered)); } catch { /* ignore */ }
  };
  return [keys, set];
}

export interface ColumnChooserProps {
  columns: { key: string; label: string; locked?: boolean }[];
  visible: string[];
  onChange(keys: string[]): void;
  defaults?: string[];
}

/** "Columns" button with a checkbox popover. Locked columns are always shown. */
export function ColumnChooser({ columns, visible, onChange, defaults }: ColumnChooserProps) {
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const shown = columns.filter((c) => c.locked || visible.includes(c.key)).length;
  const toggle = (k: string) => onChange(visible.includes(k) ? visible.filter((x) => x !== k) : [...visible, k]);
  return (
    <>
      <button ref={setBtn} type="button" className={s.chooserBtn} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="table" size={16} /> Columns <span className={s.chooserCount}>{shown}/{columns.length}</span>
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)}>
        <fieldset className={s.chooser}>
          <legend className={s.chooserLegend}>Show columns</legend>
          {columns.map((c) => (
            <label key={c.key} className={s.chooserItem} data-locked={c.locked ? '' : undefined}>
              <input type="checkbox" checked={c.locked || visible.includes(c.key)} disabled={c.locked} onChange={() => toggle(c.key)} />
              <span>{c.label}</span>
              {c.locked && <Icon name="lock" size={16} className={s.lock} />}
            </label>
          ))}
          <div className={s.chooserFoot}>
            <button type="button" className={s.linkBtn} onClick={() => onChange(columns.map((c) => c.key))}>Show all</button>
            {defaults && <button type="button" className={s.linkBtn} onClick={() => onChange([...defaults])}>Reset</button>}
          </div>
        </fieldset>
      </Popover>
    </>
  );
}

/** A leading checkbox column for bulk selection (header = select all / none, tri-state). */
export function selectionColumn<R>(opts: { rows: readonly R[]; rowKey(r: R): string; selected: ReadonlySet<string>; onChange(next: Set<string>): void }): DataTableColumn<R> {
  const { rows, rowKey, selected, onChange } = opts;
  const keys = rows.map(rowKey);
  const n = keys.filter((k) => selected.has(k)).length;
  const all = keys.length > 0 && n === keys.length;
  return {
    key: SELECT_KEY,
    width: 36,
    align: 'center',
    sticky: true,
    header: (
      <Check
        checked={all}
        indeterminate={n > 0 && !all}
        label={all ? 'Deselect all rows' : 'Select all rows'}
        onChange={() => onChange(all ? new Set() : new Set(keys))}
      />
    ),
    cell: (r: R) => {
      const k = rowKey(r);
      const on = selected.has(k);
      return (
        <Check
          checked={on}
          label={on ? 'Deselect row' : 'Select row'}
          onChange={() => { const next = new Set(selected); if (on) next.delete(k); else next.add(k); onChange(next); }}
        />
      );
    },
  };
}

function Check({ checked, indeterminate, label, onChange }: { checked: boolean; indeterminate?: boolean; label: string; onChange(): void }): ReactNode {
  return (
    <input
      type="checkbox"
      className={s.check}
      aria-label={label}
      checked={checked}
      ref={(el) => { if (el) el.indeterminate = !!indeterminate; }}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
