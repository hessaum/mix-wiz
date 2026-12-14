// Column builders shared by the report kinds. Owner: WP7.
import type { ReactNode } from 'react';
import type { ReportColumn } from './ReportTable.tsx';
import { GroupSwatch, MixBar } from './MixBar.tsx';
import { fmtPct, fmtSigned, type ActionGroup } from './lib/actions.ts';
import type { TableRowBase } from './lib/table.ts';
import s from './Report.module.css';

export function textCol<R extends TableRowBase>(key: string, title: string, get: (r: R) => string, render?: (r: R) => ReactNode, extra: Partial<ReportColumn<R>> = {}): ReportColumn<R> {
  return { key, title, header: title, text: get, render: render ?? ((r) => get(r)), align: 'left', ...extra };
}

export function pctCol<R extends TableRowBase>(key: string, title: string, get: (r: R) => number | null, extra: Partial<ReportColumn<R>> & { header?: ReactNode; dp?: number; never?: (r: R) => boolean } = {}): ReportColumn<R> {
  const { dp = 1, never, ...rest } = extra;
  return {
    key, title, header: title, num: get, hl: true, align: 'right',
    render: (r) => (never?.(r) ? <span className={s.never}>never</span> : <span className={s.num}>{fmtPct(get(r), dp)}</span>),
    ...rest,
  };
}

export function numCol<R extends TableRowBase>(key: string, title: string, get: (r: R) => number | null, fmt: (v: number | null) => string, extra: Partial<ReportColumn<R>> = {}): ReportColumn<R> {
  return { key, title, header: title, num: get, align: 'right', render: (r) => <span className={s.num}>{fmt(get(r))}</span>, ...extra };
}

export function evCol<R extends TableRowBase>(key: string, title: string, get: (r: R) => number | null, extra: Partial<ReportColumn<R>> & { dimmed?: (r: R) => boolean } = {}): ReportColumn<R> {
  const { dimmed, ...rest } = extra;
  return {
    key, title, header: title, num: get, align: 'right', hl: true, tol: 0.05,
    render: (r) => <span className={`${s.num} ${dimmed?.(r) ? s.dimText : ''}`}>{fmtSigned(get(r), 2)}</span>,
    ...rest,
  };
}

/** One frequency column per action group. */
export function mixCols<R extends TableRowBase>(groups: readonly ActionGroup[], get: (r: R) => Map<string, number> | null, extra: { never?: (r: R) => boolean; prefix?: string } = {}): ReportColumn<R>[] {
  return groups.map((g) => ({
    key: `${extra.prefix ?? 'a'}:${g.key}`, title: g.label, header: <GroupSwatch group={g}>{g.label}</GroupSwatch>, num: (r: R) => { const m = get(r); return m ? m.get(g.key) ?? 0 : null; },
    hl: true, align: 'right' as const,
    render: (r: R) => {
      if (extra.never?.(r)) return <span className={s.never}>never</span>;
      const m = get(r);
      return <span className={s.num}>{m ? fmtPct(m.get(g.key) ?? 0) : '—'}</span>;
    },
  }));
}

/** A stacked mix-bar column (not sortable). */
export function barCol<R extends TableRowBase>(key: string, title: string, groups: readonly ActionGroup[], get: (r: R) => Map<string, number> | null, extra: Partial<ReportColumn<R>> = {}): ReportColumn<R> {
  return {
    key, title, header: title, sortable: false, align: 'left', width: 180, hideXs: true,
    render: (r) => {
      const m = get(r);
      return m ? <MixBar segments={groups.map((g) => ({ group: g, value: m.get(g.key) ?? 0 }))} height={12} labels="never" /> : <span className={s.dimText}>—</span>;
    },
    ...extra,
  };
}
