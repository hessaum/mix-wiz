// Two-solution ladders (shared by `avr` and `compare`): the same line resolved in A and B, class rows paired by key
// when the games match (A %, B %, Δ; EV A / EV B / Δ EV only when both sides have EV and the family matches, §5.4);
// different games → two ladders side by side without Δ. Off-path nodes follow §5.3: a class A side has no values
// (empty state when both are A), class B EVs are dimmed and tagged, class C EVs show "—". Owner: WP7.
import { useCallback, useMemo, type ReactNode } from 'react';
import type { ReportKind, SolutionId } from '@contracts';
import { usePrefs } from '@app';
import { solutionKey, solutionTitle } from '@domain';
import { Select } from '@ds';
import { BarChart, type BarDatum } from './charts.tsx';
import { RowLinks } from './links.tsx';
import { groupFill } from './MixBar.tsx';
import { defaultFocusAction, fmtPct, fmtSigned, groupMix, groupOf, unionGroups } from './lib/actions.ts';
import { evShown, summarizeSpot, unionActions, unionRows, type SpotSummary } from './lib/line.ts';
import type { ParamPatch, ReportParams } from './lib/params.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { OffEvTag, OffPathBadge, OffPathEmpty, OffPathNotice } from './OffPath.tsx';
import { ColumnChip, ReportFrame } from './ReportFrame.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { SolutionSelect } from './SolutionSelect.tsx';
import { loadSolData, useSweep } from './useSolData.ts';
import s from './Report.module.css';

interface Row extends TableRowBase { label: string; a: number | null; b: number | null; d: number | null; evA: number | null; evB: number | null; dEv: number | null }

/** Frequency rounded the way the table shows it (0.1 pp), so Δ matches the displayed values. */
const shown = (v: number) => Math.round(v * 1000) / 1000;

export function PairReport({ kind, a, b, p, set, embedded, captions, families, labels, lockB, notice }: {
  kind: ReportKind; a: SolutionId; b: SolutionId; p: ReportParams; set(patch: ParamPatch): void; embedded?: boolean; captions: ReactNode;
  families: { a: SolutionId['family'][]; b: SolutionId['family'][] }; labels: { a: string; b: string };
  /** B follows A (no picker); the text explains the pairing. */
  lockB?: string;
  notice?: ReactNode;
}) {
  const { prefs } = usePrefs();
  const ka = solutionKey(a);
  const kb = solutionKey(b);
  const sols = useMemo(() => [a, b], [ka, kb]); // eslint-disable-line react-hooks/exhaustive-deps
  const tokKey = p.line.join('-');
  const load = useCallback(async (x: SolutionId, signal: AbortSignal) => {
    const d = await loadSolData(x, { signal });
    return summarizeSpot(d.adapter, d.derive, p.line);
  }, [tokKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cols, retry } = useSweep<SpotSummary | null>(sols, load, true, 2, tokKey);
  const okA = cols[0]?.data && cols[0].data.ok ? cols[0].data : null;
  const okB = cols[1]?.data && cols[1].data.ok ? cols[1].data : null;
  const offA = okA?.offPath ?? 'on';
  const offB = okB?.offPath ?? 'on';
  // class A: nobody of the actor plays into the node → that side has no values (§5.3)
  const A = offA === 'A' ? null : okA;
  const B = offB === 'A' ? null : okB;
  const paired = a.game === b.game;
  const evOk = a.family === b.family && !!A?.node.ev && !!B?.node.ev;
  const evDim = offA === 'B' || offB === 'B';
  const actions = unionActions([A, B]);
  const act = p.act && actions.some((x) => x.key === p.act) ? p.act : defaultFocusAction(actions);
  const focus = actions.find((x) => x.key === act) ?? null;
  const fill = focus ? groupFill(groupOf(focus, 'all'), prefs.theme) : null;
  const freq = (sm: SpotSummary | null, row: string | null) => {
    if (!sm || !act) return null;
    if (row == null) { const i = sm.actions.findIndex((x) => x.key === act); return i < 0 ? 0 : sm.mix[i] ?? 0; }
    const m = sm.byRow.get(row);
    return m ? m.get(act) ?? 0 : null;
  };
  const ev = (sm: SpotSummary | null, row: string | null) => {
    if (!sm || !act || !sm.node.ev) return null;
    const j = sm.actions.findIndex((x) => x.key === act);
    if (j < 0) return null;
    let v: number | null;
    if (row == null) v = sm.actionEv[j] ?? null;
    else {
      const i = sm.rows.findIndex((r) => r.key === row);
      const x = sm.node.ev[i]?.[j];
      v = x != null && Number.isFinite(x) ? x : null;
    }
    return evShown(v, sm.offPath);
  };
  const mk = (key: string, label: string, row: string | null, pinned?: 'all'): Row => {
    const fa = freq(A, row); const fb = freq(B, row);
    const ea = ev(A, row); const eb = ev(B, row);
    return {
      key, pinned, label, a: fa, b: fb, d: paired && fa != null && fb != null ? shown(fb) - shown(fa) : null, evA: ea, evB: eb,
      dEv: paired && evOk && ea != null && eb != null ? Math.round(eb * 100) / 100 - Math.round(ea * 100) / 100 : null,
    };
  };
  const rows: Row[] = act ? [mk('__all', 'All (range-weighted)', null, 'all'), ...unionRows(paired ? [A, B] : [A]).map((r) => mk(r.key, r.label, r.key))] : [];
  const rowsB: Row[] = !paired && act ? [mk('__all', 'All (range-weighted)', null, 'all'), ...unionRows([B]).map((r) => mk(r.key, r.label, r.key))] : [];
  const heat = (v: number | null) => (v == null ? <span className={s.dimText}>—</span> : <span className={s.heat} style={fill ? { background: `color-mix(in srgb, ${fill.color} ${Math.round(8 + v * 62)}%, transparent)` } : undefined}><span className={s.num}>{fmtPct(v, 1)}</span></span>);
  const evCell = (v: number | null, off: string) => <span className={`${s.num} ${off === 'B' ? s.dimText : ''}`}>{fmtSigned(v, 2)}</span>;
  // frequency Δ: leak-high / leak-low (neither direction is better); Δ EV: the EV palette (B higher = ev-pos)
  const delta = (v: number | null, scale: number, dp: number, tol: number, palette: 'freq' | 'ev' = 'freq') => {
    const dir = v != null && Math.abs(v) >= tol ? (v > 0 ? 'up' : 'down') : null;
    const cls = dir == null ? '' : palette === 'ev' ? (dir === 'up' ? s.ev_up : s.ev_down) : (dir === 'up' ? s.tx_up : s.tx_down);
    return <span className={`${s.num} ${cls}`} data-dir={dir ?? undefined}>{v == null ? '—' : `${v > 0 ? '+' : ''}${(v * scale).toFixed(dp)}`}</span>;
  };
  const head = (text: string, off: SpotSummary['offPath']) => <span className={s.colHead}><span>{text}</span><OffPathBadge off={off} /></span>;
  const evHead = (text: string, off: SpotSummary['offPath']) => <span className={s.colHead}><span>{text}</span>{off === 'B' && <OffEvTag />}</span>;
  const columns: ReportColumn<Row>[] = [
    { key: 'row', title: 'Class', header: 'Class', text: (r) => r.label, render: (r) => r.label, align: 'left' },
    { key: 'a', title: labels.a, header: head(labels.a, offA), num: (r) => r.a, hl: true, align: 'right', render: (r) => heat(r.a) },
    ...(paired ? [
      { key: 'b', title: labels.b, header: head(labels.b, offB), num: (r: Row) => r.b, hl: true, align: 'right' as const, render: (r: Row) => heat(r.b) },
      { key: 'd', title: 'Δ (B − A)', header: 'Δ (B − A)', num: (r: Row) => r.d, align: 'right' as const, render: (r: Row) => delta(r.d, 100, 1, 0.1) },
    ] : []),
    ...(evOk ? [
      { key: 'evA', title: `EV ${labels.a}`, header: evHead('EV A', offA), num: (r: Row) => r.evA, align: 'right' as const, hideXs: true, render: (r: Row) => evCell(r.evA, offA) },
      ...(paired ? [
        { key: 'evB', title: `EV ${labels.b}`, header: evHead('EV B', offB), num: (r: Row) => r.evB, align: 'right' as const, hideXs: true, render: (r: Row) => evCell(r.evB, offB) },
        { key: 'dEv', title: 'Δ EV (B − A)', header: evDim ? evHead('Δ EV (B − A)', 'B') : 'Δ EV (B − A)', num: (r: Row) => r.dEv, align: 'right' as const, hideXs: true, render: (r: Row) => <span className={evDim ? s.dimText : undefined}>{delta(r.dEv, 1, 2, evDim ? Infinity : 0.1, 'ev')}</span> },
      ] : []),
    ] : []),
  ];
  const columnsB = columns.map((c) => (c.key === 'a' ? { ...c, title: labels.b, header: head(labels.b, offB), num: (r: Row) => r.b, render: (r: Row) => heat(r.b) } : c.key === 'evA' ? { ...c, header: evHead('EV B', offB), num: (r: Row) => r.evB, render: (r: Row) => evCell(r.evB, offB) } : c));
  const groups = unionGroups([A, B].filter((x): x is SpotSummary => !!x).map((x) => groupMix(x.actions, x.mix, p.ag, x.node.street).map((g) => g.group)));
  const chart: BarDatum[] = [A, B].map((x, i) => x && { key: i ? 'b' : 'a', label: i ? labels.b : labels.a, segments: groupMix(x.actions, x.mix, p.ag, x.node.street).map((g) => ({ group: g.group, value: g.value })) }).filter((x): x is BarDatum => !!x);
  const bothA = offA === 'A' && offB === 'A';
  const evReason = evOk ? 'EV columns are shown next to the frequencies'
    : a.family !== b.family ? 'EVs of different solution families use different baselines, so they are not compared'
      : 'EV comparison needs per-class EV on both sides';
  return (
    <ReportFrame
      kind={kind} embedded={embedded} subtitle={`${p.line.length ? p.line.join('-') : 'root'}${okA ? ` · ${okA.actor} to act` : ''}`}
      metric="s" metricsEnabled={{ s: true, ev: evReason, eq: 'No equity in this report' }}
      players="hero" actions={p.ag} groupBy="class" groupOptions={[{ value: 'class', label: 'Class' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ players: true, groupBy: true, filters: true, metric: true }}
      onChange={(c) => set({ ag: c.actions === 'graph' ? 'all' : c.actions, hl: c.highlight, view: c.view, sort: c.sort })}
      headerExtra={<div className={s.section} style={{ gap: 'var(--sp-3)' }}>
        <div className={s.inlineRow}><span className={s.ctlLabel}>A</span><SolutionSelect value={a} families={families.a} onChange={(x) => set({ a: x })} label="Solution A" testId="sol-a" /></div>
        <div className={s.inlineRow}><span className={s.ctlLabel}>B</span>{lockB
          ? <span className={s.muted} data-test="sol-b-locked">{solutionTitle(b)} <span className={s.dimText}>· {lockB}</span></span>
          : <SolutionSelect value={b} families={families.b} onChange={(x) => set({ b: x })} label="Solution B" testId="sol-b" />}</div>
        {actions.length > 0 && <div className={s.inlineRow}><span className={s.ctlLabel}>Focus</span><Select ariaLabel="Focus action" value={act ?? ''} options={actions.map((x) => ({ value: x.key, label: x.label }))} onChange={(v) => set({ act: v })} /></div>}
      </div>}
      status={cols.map((c, i) => <ColumnChip key={c.key} label={`${i ? 'B' : 'A'} · ${solutionTitle(c.sol)}${c.status === 'ready' && !c.data?.ok ? ' (line not in solution)' : ''}`} status={c.status === 'ready' && !c.data?.ok ? 'missing' : c.status} onRetry={() => retry(c.key)} />)}
      notice={<>{notice}{!bothA && <OffPathNotice items={[{ label: 'A', off: offA, actor: okA?.actor ?? '' }, { label: 'B', off: offB, actor: okB?.actor ?? '' }]} />}</>}
      allRow={null}
      csv={() => toCsv(columns, rows)} csvName={`mixwiz-${kind}`}
      captions={<>{captions}{!paired && <p>Different games: classes are not paired, so the ladders sit side by side without Δ.</p>}{evOk && <p>EV = net bb for the actor from the start of the hand; Δ EV = B − A.</p>}{paired && <DeltaLegend ev={evOk && !evDim} />}</>}
      testId={`report-${kind}`}
    >
      {bothA ? <OffPathEmpty actor={okA?.actor ?? ''} /> : p.view === 'chart' ? <BarChart ariaLabel="Aggregate mix A vs B" data={chart} legend={groups} /> : paired ? (
        <ReportTable<Row> testId={`${kind}-table`} caption={`${labels.a} vs ${labels.b}`} columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
          rowActions={(r) => (r.pinned ? null : <RowLinks sol={a} tokens={p.line} row={r.key} name={`${r.label} · ${kind}`} />)} empty="Loading both solutions…" />
      ) : (
        <div className={s.chartView} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <ReportTable<Row> testId={`${kind}-table-a`} caption={labels.a} columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl} empty={offA === 'A' ? offATitleShort : 'Loading A…'}
            rowActions={(r) => (r.pinned ? null : <RowLinks sol={a} tokens={p.line} row={r.key} name={`${r.label} · ${kind}`} />)} />
          <ReportTable<Row> testId={`${kind}-table-b`} caption={labels.b} columns={columnsB} rows={rowsB} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl} empty={offB === 'A' ? offATitleShort : 'Loading B…'}
            rowActions={(r) => (r.pinned ? null : <RowLinks sol={b} tokens={p.line} row={r.key} name={`${r.label} · ${kind}`} />)} />
        </div>
      )}
    </ReportFrame>
  );
}

/** Colour key for the Δ columns: frequency Δ has no "good" direction; Δ EV uses the EV palette. */
function DeltaLegend({ ev }: { ev: boolean }) {
  return (
    <p className={s.deltaLegend} data-test="delta-legend">
      <span className={s.legendLabel}>Δ (B − A)</span>
      <span><span className={`${s.legendDot} ${s.dot_up}`} />B plays it more</span>
      <span><span className={`${s.legendDot} ${s.dot_down}`} />B plays it less</span>
      {ev && <>
        <span className={s.legendLabel}>Δ EV</span>
        <span><span className={`${s.legendDot} ${s.dot_evUp}`} />B higher EV</span>
        <span><span className={`${s.legendDot} ${s.dot_evDown}`} />A higher EV</span>
      </>}
      <span className={s.dimText}>coloured from ±10 pp{ev ? ' / ±0.1 bb' : ''}</span>
    </p>
  );
}

const offATitleShort = 'Never reached in equilibrium at this line.';
