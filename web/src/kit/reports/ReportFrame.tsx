// Report frame (§2.7, `kit/reports/ReportFrame`): every report kind renders inside it. Header, the control bar
// (Metric · Players · Actions `S` · Rows / Group by · Filters + My report filters · Highlight · Chart | Table `W` ·
// CSV), per-column status chips, honest captions, and the body: the table (children) in table view, or Overall
// stats · chart (children) · Selected item in chart view. The frozen props come from contracts/ui.ts; the optional
// extras below are WP7's own. Owner: WP7.
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { Grouping, HotkeyDeclaration, ReportFrameProps, ReportKind } from '@contracts';
import { useHotkeys, useToast } from '@app';
import { Button, Chip, Icon, Kbd, Popover, Segmented, Select, TextField } from '@ds';
import { reportKindInfo } from './lib/params.ts';
import s from './Report.module.css';

export interface FilterDim { key: string; label: string; options: { value: string; label: string }[] }
export interface SavedReportFilter { name: string; kind: ReportKind; query: string }

export interface ReportFrameExtras {
  /** Title override (default: the kind's title). */
  title?: string;
  /** Solution / scope line under the title, e.g. "2-7 · HU · Cash 100bb · Full". */
  subtitle?: ReactNode;
  /** Controls placed right of the title (solution pickers, action focus). */
  headerExtra?: ReactNode;
  /** Study tab 4: lighter chrome. */
  embedded?: boolean;
  filters?: { dims: FilterDim[]; value: Record<string, string[]>; onChange(v: Record<string, string[]>): void };
  /** CSV text of the current table (Copy CSV / download). */
  csv?: () => string;
  csvName?: string;
  /** Per-column loading chips and other status. */
  status?: ReactNode;
  /** Honest captions (always visible under the body). */
  captions?: ReactNode;
  /** Banner area above the body (missing data, confirmation prompts). */
  notice?: ReactNode;
  hide?: Partial<Record<'metric' | 'players' | 'actions' | 'groupBy' | 'highlight' | 'view' | 'filters', boolean>>;
  playersEnabled?: Record<'hero' | 'opp' | 'both', string | true>;
  playerLabels?: { hero: string; opp: string };
  testId?: string;
}

const REPORT_FILTERS_KEY = 'mixwiz.reportFilters.v1';

function readSaved(): SavedReportFilter[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REPORT_FILTERS_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is SavedReportFilter => !!x && typeof x === 'object' && typeof (x as SavedReportFilter).name === 'string' && typeof (x as SavedReportFilter).query === 'string') : [];
  } catch { return []; }
}
function writeSaved(list: SavedReportFilter[]): void { try { localStorage.setItem(REPORT_FILTERS_KEY, JSON.stringify(list)); } catch { /* quota */ } }

export function filterToQuery(v: Record<string, string[]>): string {
  return Object.entries(v).filter(([, x]) => x.length).map(([k, x]) => `${k}:${x.join(',')}`).join(';');
}
export function queryToFilter(q: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of q.split(';')) { const i = part.indexOf(':'); if (i > 0) out[part.slice(0, i)] = part.slice(i + 1).split(',').filter(Boolean); }
  return out;
}

const GROUP_ORDER: Exclude<Grouping, 'graph'>[] = ['all', 'grouped', 'simple'];

/** The report bindings (scope `reports`); Settings › Keyboard declares them so they are listed while no report is open. */
export const REPORT_HOTKEYS = {
  view: { id: 'reports.view', keys: 'W', label: 'Chart ↔ table', group: 'Reports' },
  grouping: { id: 'reports.grouping', keys: 'S', label: 'Cycle action grouping (All → Grouped → Simple)', group: 'Reports' },
} as const satisfies Record<string, HotkeyDeclaration>;

export function ReportFrame(props: ReportFrameProps & ReportFrameExtras) {
  const { kind, metric, metricsEnabled, players, actions, groupBy, groupOptions, highlight, view, allRow, filteredRow, onChange, overall, selected, children } = props;
  const { title, subtitle, headerExtra, embedded, filters, csv, csvName, status, captions, notice, hide = {}, playersEnabled, playerLabels, testId } = props;
  const info = reportKindInfo(kind);
  const toast = useToast();
  const headId = useId();

  useHotkeys('reports', [
    { ...REPORT_HOTKEYS.view, run: () => onChange({ view: view === 'chart' ? 'table' : 'chart' }), enabled: () => !hide.view },
    {
      ...REPORT_HOTKEYS.grouping, enabled: () => !hide.actions,
      run: () => { const i = GROUP_ORDER.indexOf(actions === 'graph' ? 'all' : actions); onChange({ actions: GROUP_ORDER[(i + 1) % GROUP_ORDER.length] }); },
    },
  ], [view, actions, hide.view, hide.actions]);

  const copyCsv = async () => {
    if (!csv) return;
    const text = csv();
    const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${csvName ?? `mixwiz-${kind}`}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* download not available */ }
    toast.show({ kind: 'success', title: copied ? 'CSV copied and downloaded' : 'CSV downloaded', body: `${text.split('\n').length - 2} rows`, ttlMs: 2500 });
  };

  const metricOpts = (['s', 'ev', 'eq'] as const).map((m) => ({
    value: m, label: m === 's' ? 'Strategy' : m === 'ev' ? 'EV' : 'Equity',
    disabled: metricsEnabled[m] !== true, reason: metricsEnabled[m] === true ? undefined : String(metricsEnabled[m]),
  }));
  const pl = playerLabels ?? { hero: 'Hero', opp: 'Opponent' };
  const playerOpts = (['hero', 'opp', 'both'] as const).map((p) => ({
    value: p, label: p === 'hero' ? pl.hero : p === 'opp' ? pl.opp : 'Both',
    disabled: playersEnabled ? playersEnabled[p] !== true : false, reason: playersEnabled && playersEnabled[p] !== true ? String(playersEnabled[p]) : undefined,
  }));

  // a toolbar that would hold nothing but CSV (e.g. quality) is dropped; CSV then sits in the header
  const toolbarEmpty = !!hide.metric && !!hide.players && !!hide.actions && (!!hide.groupBy || groupOptions.length <= 1) && !!hide.highlight && !!hide.view;
  const csvBtn = csv && <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyCsv()} title="Copy the table as CSV (and download it)">CSV</Button>;

  return (
    <section className={`${s.frame} ${embedded ? s.embedded : ''}`} aria-labelledby={headId} data-test={testId ?? `report-${kind}`}>
      <header className={s.head}>
        <div className={s.headTitle}>
          <span className={s.eyebrow}>Report</span>
          <h2 id={headId} className={s.title}>{title ?? info.title}</h2>
          {subtitle != null && <span className={s.subtitle}>{subtitle}</span>}
        </div>
        {(headerExtra != null || (toolbarEmpty && csvBtn)) && <div className={s.headExtra}>{headerExtra}{toolbarEmpty && csvBtn}</div>}
      </header>

      {!toolbarEmpty && <div className={s.controls} role="toolbar" aria-label="Report controls">
        {!hide.metric && (
          <div className={s.ctl}><span className={s.ctlLabel}>Metric</span>
            <Segmented size="sm" ariaLabel="Metric" value={metric} options={metricOpts} onChange={(v) => onChange({ metric: v })} />
          </div>
        )}
        {!hide.players && (
          <div className={s.ctl}><span className={s.ctlLabel}>Players</span>
            <Segmented size="sm" ariaLabel="Players" value={players} options={playerOpts} onChange={(v) => onChange({ players: v })} />
          </div>
        )}
        {!hide.actions && (
          <div className={s.ctl}><span className={s.ctlLabel} title="S cycles All → Grouped → Simple">Actions <Kbd keys={['S']} /></span>
            <Segmented size="sm" ariaLabel="Action grouping (S cycles)" value={actions === 'graph' ? 'all' : actions}
              options={[{ value: 'all', label: 'All' }, { value: 'grouped', label: 'Grouped' }, { value: 'simple', label: 'Simple' }]}
              onChange={(v) => onChange({ actions: v })} />
          </div>
        )}
        {!hide.groupBy && groupOptions.length > 1 && (
          <div className={s.ctl}><span className={s.ctlLabel}>Rows</span>
            <Select ariaLabel="Group rows by" value={groupBy} options={groupOptions} onChange={(v) => onChange({ groupBy: v })} />
          </div>
        )}
        <span className={s.ctlSpacer} />
        {!hide.highlight && (
          <div className={s.ctl}><span className={s.ctlLabel}>Highlight</span>
            <Segmented size="sm" ariaLabel="Highlight against the All row" value={highlight}
              options={[{ value: 'none', label: 'None' }, { value: 'bg', label: 'Background' }, { value: 'text', label: 'Text' }]}
              onChange={(v) => onChange({ highlight: v })} />
          </div>
        )}
        {(!hide.view || csv) && (
          <div className={s.ctlEnd}>
            {!hide.view && (
              <Segmented size="sm" ariaLabel="Chart or table (W toggles)" value={view}
                options={[{ value: 'chart', label: <span className={s.iconLabel}><Icon name="chart" />Chart</span> }, { value: 'table', label: <span className={s.iconLabel}><Icon name="table" />Table</span> }]}
                onChange={(v) => onChange({ view: v })} />
            )}
            {!hide.view && <Kbd keys={['W']} />}
            {csvBtn}
          </div>
        )}
      </div>}

      {filters && !hide.filters && <FilterBar kind={kind} filters={filters} />}

      {status != null && <div className={s.status} aria-live="polite">{status}</div>}
      {notice}

      {view === 'chart' ? (
        <div className={s.chartView}>
          <aside className={s.side} aria-label="Overall stats">
            <div className={s.sideTitle}>Overall stats</div>
            {overall ?? allRow ?? (filteredRow == null && <p className={s.muted}>The summary appears once the data loads.</p>)}
            {filteredRow}
          </aside>
          <div className={s.chartBody}>{children}</div>
          <aside className={s.side} aria-label="Selected item">
            <div className={s.sideTitle}>Selected item</div>
            {selected ?? <p className={s.muted}>Click a row or bar to see its details here.</p>}
          </aside>
        </div>
      ) : (
        <div className={s.tableBody}>{children}</div>
      )}

      {captions != null && <footer className={s.captions}>{captions}</footer>}
      {!embedded && (!hide.view || !hide.actions) && (
        <p className={s.kbdHint}>
          {!hide.view && <><Kbd keys={['W']} /> chart / table</>}
          {!hide.view && !hide.actions && ' · '}
          {!hide.actions && <><Kbd keys={['S']} /> action grouping</>}
        </p>
      )}
    </section>
  );
}

function FilterBar({ kind, filters }: { kind: ReportKind; filters: NonNullable<ReportFrameExtras['filters']> }) {
  const [open, setOpen] = useState<'add' | 'saved' | null>(null);
  const [addEl, addRef] = useState<HTMLButtonElement | null>(null);
  const [savedEl, savedRef] = useState<HTMLButtonElement | null>(null);
  const [saved, setSaved] = useState<SavedReportFilter[]>(() => readSaved());
  const [name, setName] = useState('');
  const active = useMemo(() => Object.entries(filters.value).flatMap(([dim, vals]) => vals.map((v) => ({ dim, v }))), [filters.value]);
  const labelOf = (dim: string, v: string) => {
    const d = filters.dims.find((x) => x.key === dim);
    return `${d?.label ?? dim}: ${d?.options.find((o) => o.value === v)?.label ?? v}`;
  };
  const toggle = (dim: string, v: string) => {
    const cur = filters.value[dim] ?? [];
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    filters.onChange({ ...filters.value, [dim]: next });
  };
  const mine = saved.filter((x) => x.kind === kind);
  const save = () => {
    const q = filterToQuery(filters.value);
    if (!q || !name.trim()) return;
    const list = [...saved.filter((x) => !(x.kind === kind && x.name === name.trim())), { name: name.trim(), kind, query: q }];
    writeSaved(list);
    setSaved(list);
    setName('');
  };
  return (
    <div className={s.filterBar}>
      <span className={s.ctlLabel}><Icon name="filter" /> Filters</span>
      {active.length === 0 && <span className={s.muted}>none</span>}
      {active.map(({ dim, v }) => <Chip key={`${dim}:${v}`} selected onRemove={() => toggle(dim, v)}>{labelOf(dim, v)}</Chip>)}
      <button ref={addRef} type="button" className={s.linkBtn} aria-haspopup="dialog" aria-expanded={open === 'add'} onClick={() => setOpen(open === 'add' ? null : 'add')}>
        <Icon name="plus" /> Add filter
      </button>
      <button ref={savedRef} type="button" className={s.linkBtn} aria-haspopup="dialog" aria-expanded={open === 'saved'} onClick={() => { if (open !== 'saved') setSaved(readSaved()); setOpen(open === 'saved' ? null : 'saved'); }}>
        My report filters <Icon name="chevron-down" />
      </button>
      {active.length > 0 && <button type="button" className={s.linkBtn} onClick={() => filters.onChange({})}>Clear</button>}
      <Popover anchor={addEl} open={open === 'add'} onClose={() => setOpen(null)} placement="bottom-start">
        <div className={s.pop} role="dialog" aria-label="Add filter">
          {filters.dims.map((d) => (
            <fieldset key={d.key} className={s.popGroup}>
              <legend className={s.popLegend}>{d.label}</legend>
              <div className={s.popChips}>
                {d.options.map((o) => <Chip key={o.value} selected={(filters.value[d.key] ?? []).includes(o.value)} onClick={() => toggle(d.key, o.value)}>{o.label}</Chip>)}
              </div>
            </fieldset>
          ))}
        </div>
      </Popover>
      <Popover anchor={savedEl} open={open === 'saved'} onClose={() => setOpen(null)} placement="bottom-start">
        <div className={s.pop} role="dialog" aria-label="My report filters">
          {mine.length === 0 && <p className={s.muted}>No saved filters for this report yet.</p>}
          <ul className={s.savedList}>
            {mine.map((f) => (
              <li key={f.name}>
                <button type="button" className={s.linkBtn} onClick={() => { filters.onChange(queryToFilter(f.query)); setOpen(null); }}>{f.name}</button>
                <span className={s.savedQuery}>{f.query}</span>
                <button type="button" className={s.iconBtn} aria-label={`Delete ${f.name}`} onClick={() => { const l = saved.filter((x) => x !== f); writeSaved(l); setSaved(l); }}><Icon name="close" /></button>
              </li>
            ))}
          </ul>
          <div className={s.saveRow}>
            <TextField value={name} onChange={setName} placeholder="Name the current filter" ariaLabel="Filter name" onEnter={save} />
            <Button size="sm" variant="secondary" disabled={!active.length || !name.trim()} disabledReason="Add a filter and a name first" onClick={save}>Save</Button>
          </div>
        </div>
      </Popover>
    </div>
  );
}

/** A loading / ready / unavailable chip for one column or file of a report. */
export function ColumnChip({ label, status, onRetry }: { label: string; status: 'idle' | 'loading' | 'ready' | 'error' | 'missing'; onRetry?(): void }) {
  const glyph = status === 'ready' ? '●' : status === 'loading' ? '◌' : status === 'idle' ? '○' : '⌀';
  const text = status === 'ready' ? 'ready' : status === 'loading' ? 'loading' : status === 'idle' ? 'not loaded' : 'unavailable';
  return (
    <span className={s.colChip} data-status={status} title={`${label}: ${text}`}>
      <span aria-hidden>{glyph}</span> {label}
      {(status === 'error' || status === 'missing') && onRetry && <button type="button" className={s.linkBtn} onClick={onRetry}>Retry</button>}
    </span>
  );
}
