// Depth report (`depth`, §2.7): the current node across the depths of `a` (`fmtset=cash` → the 5 HU cash depths,
// `mtt` → the 7 MTT depths, `both` → 12): a heat table class × depth of the focus action's frequency plus small
// multiples (one chart per class, x = depth). Depth columns whose file models post-draw betting (catalog caps, from the
// files) carry a "post-draw modeled" badge. Full-tree
// sweeps ask to confirm the download and re-resolve the line per file. TD collapses columns whose summaries are verified
// identical (hash-equal, `ensureTdEquivalence`; the static group is only the expectation). Off-path
// columns follow §5.3 (class A → "—", B / C → banner + badge). Owner: WP7.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Fmt, SolutionId } from '@contracts';
import { useCatalog, usePrefs } from '@app';
import { bytesHint, catalogError, ensureTdEquivalence, fileFor, isAbortError } from '@data';
import { FMT_LABEL, solutionKey, solutionTitle } from '@domain';
import { Banner, Select } from '@ds';
import { MiniLines, type XGroup } from './charts.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { groupFill } from './MixBar.tsx';
import { defaultFocusAction, fmtPct, groupOf } from './lib/actions.ts';
import { summarizeSpot, unionActions, unionRows, type SpotSummary } from './lib/line.ts';
import { OffPathBadge, OffPathEmpty, OffPathNotice } from './OffPath.tsx';
import { fmtsOf, kindSupport } from './lib/params.ts';
import { mergeTdColumns, tdEquivalenceGroups } from './lib/tdmerge.ts';
import { filteredLabel, toCsv, type TableRowBase } from './lib/table.ts';
import { ColumnChip, ReportFrame } from './ReportFrame.tsx';
import { Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { loadSolData, useSweep, type ColumnState } from './useSolData.ts';
import s from './Report.module.css';

export interface DepthReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' };
/** Fallback depth lists while the catalog loads (HU pre / rc; §0.2). */
const FALLBACK: Record<Fmt, number[]> = { cash: [25, 50, 100, 150, 200], mtt: [10, 20, 30, 40, 50, 75, 100] };
const BIG_SWEEP_BYTES = 4e6;

interface Col { key: string; sol: SolutionId; label: string; fmt: Fmt; depth: number; merged?: string }
interface Row extends TableRowBase { label: string; kind: string; vals: Map<string, number | null> }

export function depthColumns(sol: SolutionId, set: ReturnType<typeof fmtsOf>, depthsOf: (fmt: Fmt) => number[]): Col[] {
  const out: Col[] = [];
  for (const fmt of set) {
    for (const depth of depthsOf(fmt)) {
      const c: SolutionId = { ...sol, fmt, depth };
      out.push({ key: solutionKey(c), sol: c, label: `${set.length > 1 ? `${FMT_LABEL[fmt]} ` : ''}${depth}`, fmt, depth });
    }
  }
  return out;
}

export function DepthReport({ params, embedded, onParams }: DepthReportProps) {
  const { prefs } = usePrefs();
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('depth', sol);
  const cat = useCatalog(sol.family);
  const fmtSet = fmtsOf(p.fmtset);
  const allCols = useMemo(() => depthColumns(sol, fmtSet, (fmt) => {
    const d = cat.loaded(sol.family) ? cat.depths(sol.family, sol.game, fmt, sol.seats) : FALLBACK[fmt];
    return [...d].sort((a, b) => a - b);
  }), [sol, fmtSet, cat]);
  // TD: columns whose summaries are VERIFIED identical (hash-equal after `ensureTdEquivalence`, §2.14.4) collapse into one
  // column. The sweep waits for the check (8 KB per summary) so it never loads the merged-away files.
  const isTd = sol.family === 'td';
  // the static groups need the TD catalog (depth lists); a failed catalog verifies nothing and the columns stay separate
  const tdCatReady = isTd && (cat.loaded('td') || catalogError('td') != null);
  const tdCheckKey = tdCatReady ? allCols.map((c) => c.key).join('|') : '';
  const [tdEq, setTdEq] = useState<{ check: string; groups: Record<string, string[] | null> } | null>(null);
  useEffect(() => {
    if (!tdCheckKey) return;
    const ctl = new AbortController();
    void tdEquivalenceGroups(allCols.map((c) => c.sol), ensureTdEquivalence, ctl.signal).then(
      (groups) => { if (!ctl.signal.aborted) setTdEq({ check: tdCheckKey, groups }); },
      (e: unknown) => { if (!isAbortError(e) && !ctl.signal.aborted) setTdEq({ check: tdCheckKey, groups: {} }); },
    );
    return () => ctl.abort();
  }, [tdCheckKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const tdPending = isTd && (!tdCatReady || tdEq?.check !== tdCheckKey);
  const { cols, tdBanner } = useMemo(() => mergeTdColumns(allCols, isTd && !tdPending ? tdEq?.groups ?? {} : null), [allCols, isTd, tdPending, tdEq]);

  const full = sol.family === 'hu' && sol.src === 'full';
  const bytes = cols.reduce((a, c) => a + (bytesHint(fileFor(c.sol)) ?? 0), 0);
  const [confirmed, setConfirmed] = useState(false);
  const needConfirm = full && bytes > BIG_SWEEP_BYTES && !confirmed;
  const sweepSols = useMemo(() => cols.map((c) => c.sol), [cols]);
  const tokens = p.line;
  const tokKey = tokens.join('-');
  const load = useCallback(async (x: SolutionId, signal: AbortSignal) => {
    const d = await loadSolData(x, { signal });
    return summarizeSpot(d.adapter, d.derive, tokens);
  }, [tokKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cols: states, retry } = useSweep<SpotSummary | null>(sweepSols, load, support === true && !needConfirm && !tdPending, 3, tokKey);
  const stateOf = (k: string): ColumnState<SpotSummary | null> | undefined => states.find((x) => x.key === k);
  const resolved = cols.map((c) => { const st = stateOf(c.key); return st?.status === 'ready' && st.data?.ok ? st.data : null; });
  // class A columns (nobody of the actor plays into the node) carry no values (§5.3)
  const ready = resolved.map((x) => (x && x.offPath !== 'A' ? x : null));
  const pdm = (c: Col): boolean => {
    if (isTd) return false;
    // no depth rule: the badge comes from the file's capability (generated/caps.json); none until the catalog is in
    if (!cat.loaded(sol.family)) return false;
    return !!cat.list(sol.family).find((e) => e.key === c.key)?.caps.postDraw;
  };

  const actions = unionActions(ready);
  const act = p.act && actions.some((a) => a.key === p.act) ? p.act : defaultFocusAction(actions);
  const focus = actions.find((a) => a.key === act) ?? null;
  const fill = focus ? groupFill(groupOf(focus, 'all'), prefs.theme) : null;

  const byKind = p.by === 'kind';
  const rows = depthRows(ready, act, cols, byKind);

  const allRow: Row | null = act ? {
    key: '__all', pinned: 'all', label: 'All (100%)', kind: '',
    vals: new Map(cols.map((c, i) => { const sm = ready[i]; return [c.key, sm ? sm.mix[sm.actions.findIndex((a) => a.key === act)] ?? 0 : null]; })),
  } : null;
  const kindFilter = (p.filter.kind ?? []).filter((k) => KIND_KEYS.includes(k));
  const filtering = kindFilter.length > 0 && !byKind;
  const items = filtering ? rows.filter((r) => kindFilter.includes(r.kind)) : rows;
  const filtRow: Row | null = act && filtering ? filteredDepthRow(ready, act, cols, new Set(items.map((r) => r.key))) : null;

  const columns: ReportColumn<Row>[] = [
    { key: 'row', title: byKind ? 'Class kind' : 'Class', header: byKind ? 'Class kind' : 'Class', text: (r) => r.label, render: (r) => r.label, align: 'left' },
    ...cols.map((c, ci): ReportColumn<Row> => {
      const st = stateOf(c.key);
      const sm = st?.data ?? null;
      const missingLine = st?.status === 'ready' && sm && !sm.ok;
      const own = resolved[ci]?.actions.find((a) => a.key === act) ?? null;
      const ownLabel = own && focus && own.label !== focus.label ? own.label : null;
      return {
        key: `d:${c.key}`, title: `${c.label}bb`, num: (r) => r.vals.get(c.key) ?? null, hl: true, align: 'right', firstDir: 'desc',
        header: (
          <span className={s.colHead} data-test="depth-col" data-depth={c.depth} data-fmt={c.fmt}>
            <span>{c.label}bb</span>
            {ownLabel && <span className={s.colSub} title={`The focus action at this depth: ${ownLabel}`}>{ownLabel}</span>}
            {pdm(c) && <span className={s.badge} data-test="pdm-badge" title="Post-draw betting is modeled at this depth (cash 50–200, MTT 50–100)">post-draw modeled</span>}
            {resolved[ci] && <OffPathBadge off={resolved[ci]?.offPath ?? 'on'} />}
            {missingLine && <span className={`${s.badge} ${s.badgeWarn}`} title={`The line leaves this solution after ${sm.consumed} of ${tokens.length} actions`}>line not in solution</span>}
            {st && st.status !== 'ready' && <span className={`${s.badge} ${s.badgeWarn}`}>{st.status === 'loading' ? 'loading' : 'unavailable'}</span>}
          </span>
        ),
        render: (r) => {
          const v = r.vals.get(c.key);
          if (v == null) return <span className={s.dimText}>—</span>;
          return <span className={s.heat} style={fill ? { background: `color-mix(in srgb, ${fill.color} ${Math.round(8 + v * 62)}%, transparent)` } : undefined}><span className={s.num}>{fmtPct(v, 0)}</span></span>;
        },
      };
    }),
  ];
  const tableRows = [allRow, filtRow, ...items].filter((r): r is Row => r != null);
  const first = ready.find((x) => x) ?? null;
  const anyResolved = resolved.find((x) => x) ?? null;
  const readyCols = resolved.filter((x): x is SpotSummary => !!x);
  const allOffA = readyCols.length > 0 && readyCols.every((x) => x.offPath === 'A') && cols.every((c) => stateOf(c.key)?.status !== 'loading');
  const xLabels = cols.map((c) => `${c.label}bb`);
  // short axis ticks (depth only) under a Cash / MTT group row when both formats are swept
  const xTicks = cols.map((c) => String(c.depth));
  const xGroups: XGroup[] = [];
  cols.forEach((c, i) => { const g = xGroups[xGroups.length - 1]; if (g && cols[g.from].fmt === c.fmt) g.to = i; else xGroups.push({ label: FMT_LABEL[c.fmt], from: i, to: i }); });
  const marks = cols.map(pdm);
  const anyPdm = marks.some(Boolean);

  return (
    <ReportFrame
      kind="depth" embedded={embedded} subtitle={`${solutionTitle(sol)} · ${tokens.length ? tokens.join('-') : 'root'}${anyResolved ? ` · ${anyResolved.actor} to act` : ''}`}
      metric="s" metricsEnabled={{ s: true, ev: 'The depth report compares frequencies; open the column in Study for EV', eq: 'No equity in the depth sweep' }}
      players="hero" actions={p.ag} groupBy={byKind ? 'kind' : 'class'} groupOptions={[{ value: 'class', label: 'Class' }, { value: 'kind', label: 'Class kind' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined}
      hide={{ players: true, actions: true }}
      onChange={(c) => set({ by: c.groupBy === 'class' ? null : c.groupBy, hl: c.highlight, view: c.view, sort: c.sort })}
      headerExtra={<>
        <Select ariaLabel="Formats" value={p.fmtset ?? 'both'} options={[{ value: 'cash', label: 'Cash depths' }, { value: 'mtt', label: 'MTT depths' }, { value: 'both', label: 'Cash + MTT' }]} onChange={(v) => set({ fmtset: v as 'cash' | 'mtt' | 'both' })} />
        {actions.length > 0 && <Select ariaLabel="Focus action" value={act ?? ''} options={actions.map((a) => ({ value: a.key, label: a.label }))} onChange={(v) => set({ act: v })} />}
      </>}
      status={cols.map((c) => { const st = stateOf(c.key); return <ColumnChip key={c.key} label={`${c.label}bb`} status={needConfirm ? 'idle' : st?.status ?? 'loading'} onRetry={() => retry(c.key)} />; })}
      notice={<>
        {tdBanner && <Banner kind="info" title={tdBanner} body="Verified on load: these depths’ summaries hash equal (same strategy), so one column stands for the group." />}
        <OffPathNotice items={cols.map((c, i) => ({ label: `${c.label}bb`, off: resolved[i]?.offPath ?? 'on', actor: resolved[i]?.actor ?? '' }))} />
        {needConfirm && <Banner kind="warn" title={`This sweep downloads ${(bytes / 1e6).toFixed(1)} MB of full-hand trees`} body="Each column loads its own full-tree file and re-resolves the line." action={{ label: 'Load all columns', run: () => setConfirmed(true) }} />}
      </>}
      allRow={allRow && <p className={s.muted}>{focus?.label ?? ''} across {cols.length} depths</p>}
      filteredRow={filtRow && <p className={s.muted}>{filtRow.label}</p>}
      filters={!byKind ? { dims: [{ key: 'kind', label: 'Class kind', options: [{ value: 'made', label: 'Made' }, { value: 'draw', label: 'Draw' }, { value: 'trash', label: 'Trash' }] }], value: p.filter, onChange: (f) => set({ filter: f }) } : undefined}
      csv={() => toCsv(columns, tableRows)} csvName={`mixwiz-depth-${sol.family}-${sol.game}`}
      captions={<>
        <p>Cells: frequency of <strong>{focus?.label ?? 'the focus action'}</strong> for each class at the same line in every depth’s own solution. The All row is the actor’s range-weighted mix.</p>
        {anyPdm && <p>“post-draw modeled”: post-draw betting is part of that depth’s solve{cols.every(pdm) ? ' (every depth shown)' : '; the other depths are checked down after the draw'}.</p>}
        {cols.some((_, i) => { const own = resolved[i]?.actions.find((a) => a.key === act); return !!own && own.label !== focus?.label; }) && <p>Sizes differ by depth: the label under a depth’s header is that depth’s own size of the focus action.</p>}
      </>}
      testId="report-depth"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open 2-7 HU Cash 100 (pre)', run: () => set({ a: DEFAULT_SOL }) }} /> : allOffA ? <OffPathEmpty actor={anyResolved?.actor ?? ''} /> : p.view === 'chart' ? (
        <div className={s.multiples} data-test="depth-multiples">
          {[allRow, filtRow, ...items].filter((r): r is Row => r != null).map((r) => (
            <div key={r.key} className={s.multiple}>
              <div className={s.multipleTitle}><span>{r.label}</span></div>
              <MiniLines ariaLabel={`${r.label}: ${focus?.label ?? ''} by depth`} xLabels={xLabels} xTicks={xTicks} xGroups={xGroups} marks={marks}
                series={[{ key: 'f', label: focus?.label ?? '', color: fill?.color ?? 'var(--brand)', points: cols.map((c) => r.vals.get(c.key) ?? null) }]} />
            </div>
          ))}
        </div>
      ) : (
        <ReportTable<Row> testId="depth-table" caption="Depth report: class × depth" columns={columns} rows={tableRows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
          rowActions={(r) => (r.pinned || byKind || !first ? null : <RowLinks sol={sol} tokens={tokens} row={r.key} name={`${r.label} across depths`} />)}
          empty={needConfirm ? 'Confirm the download above to build the sweep.' : 'Loading the depth columns…'} />
      )}
    </ReportFrame>
  );
}

const KIND_KEYS = ['made', 'draw', 'trash'];

/** Pinned "Filtered" row: per column, the reach-weighted focus frequency of the rows passing the filter. */
function filteredDepthRow(ready: readonly (SpotSummary | null)[], act: string, cols: readonly Col[], keep: ReadonlySet<string>): Row {
  const shares: number[] = [];
  const vals = new Map(cols.map((c, i) => {
    const sm = ready[i];
    if (!sm) return [c.key, null] as const;
    let a = 0; let w = 0; let n = 0; let un = 0;
    for (const [k, m] of sm.byRow) {
      if (!keep.has(k)) continue;
      const ww = sm.rowReach.get(k);
      if (ww != null) { a += ww * (m.get(act) ?? 0); w += ww; } else { un += m.get(act) ?? 0; n++; }
    }
    if (w > 0) shares.push(w);
    return [c.key, w > 0 ? a / w : n > 0 ? un / n : null] as const;
  }));
  const share = shares.length ? shares.reduce((x, y) => x + y, 0) / shares.length : null;
  return { key: '__filtered', pinned: 'filtered', label: filteredLabel(share), kind: '', vals };
}

function depthRows(ready: readonly (SpotSummary | null)[], act: string | null, cols: readonly Col[], byKind: boolean): Row[] {
  if (!act) return [];
  const rinfo = unionRows(ready);
  const base: Row[] = rinfo.map((r) => ({
    key: r.key, label: r.label, kind: r.kind ?? '',
    vals: new Map(cols.map((c, i) => { const sm = ready[i]; const m = sm?.byRow.get(r.key); return [c.key, m ? m.get(act) ?? 0 : null]; })),
  }));
  if (!byKind) return base;
  const kinds = ['made', 'draw', 'trash', ''];
  return kinds.map((k) => {
    const members = rinfo.filter((r) => (r.kind ?? '') === k);
    if (!members.length) return null;
    const vals = new Map(cols.map((c, i) => {
      const sm = ready[i];
      if (!sm) return [c.key, null] as const;
      let a = 0; let w = 0;
      for (const r of members) { const m = sm.byRow.get(r.key); if (!m) continue; const ww = sm.rowReach.get(r.key) ?? 1; a += ww * (m.get(act) ?? 0); w += ww; }
      return [c.key, w > 0 ? a / w : null] as const;
    }));
    return { key: `kind:${k || 'other'}`, label: k ? `${k[0].toUpperCase()}${k.slice(1)} hands` : 'Other', kind: k, vals } as Row;
  }).filter((r): r is Row => r != null);
}
