// Reports fixtures (`#/?gallery=1&kit=reports[&only=<id>]`, SPEC §7.3; WP7): the frame with a static table (pinned All /
// Filtered rows, highlight ▲/▼, row actions), mix bars, the chart primitives, the loading / unsupported / missing states,
// and live kinds on real data (Positions, Draw report, Depth) with local params (no URL writes).
import { useState, type ReactNode } from 'react';
import type { ActionView } from '@contracts';
import { Banner } from '@ds';
import { BarChart, MiniLines } from '../charts.tsx';
import { CoverageTable } from '@kit/honest';
import { DepthReport } from '../Depth.tsx';
import { groupOf, type ActionGroup } from '../lib/actions.ts';
import type { Highlight, ReportView, SortSpec } from '../lib/params.ts';
import { MixBar } from '../MixBar.tsx';
import { PositionsReport } from '../Positions.tsx';
import { PotsReport } from '../Pots.tsx';
import { ReportFrame } from '../ReportFrame.tsx';
import { ReportLoading, Unsupported } from '../ReportStates.tsx';
import { ReportTable, type ReportColumn } from '../ReportTable.tsx';
import { pctCol, textCol } from '../columns.tsx';
import type { TableRowBase } from '../lib/table.ts';

const act = (key: string, label: string, family: ActionView['family'], level: number): ActionView => ({ key, token: key, label, short: label, family, level, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null } });
const DRAWS: ActionGroup[] = [act('pat', 'Pat', 'draw', 0), act('d1', 'Draw 1', 'draw', 1), act('d2', 'Draw 2', 'draw', 2), act('d3', 'Draw 3', 'draw', 3)].map((a) => groupOf(a, 'all', 'draw1'));

interface Row extends TableRowBase { label: string; reach: number; pat: number; d1: number; d2: number; d3: number }
const ROWS: Row[] = [
  { key: '__all', pinned: 'all', label: 'All (100%)', reach: 0.444, pat: 0.037, d1: 0.055, d2: 0.356, d3: 0.551 },
  { key: '__filtered', pinned: 'filtered', label: 'Filtered (86% of reach)', reach: 0.382, pat: 0.0, d1: 0.0, d2: 0.38, d3: 0.62 },
  { key: 'srp', label: 'Single-raised', reach: 0.371, pat: 0, d1: 0, d2: 0.399, d3: 0.601 },
  { key: 'lmp', label: 'Limped', reach: 0.028, pat: 0, d1: 0.004, d2: 0.282, d3: 0.714 },
  { key: '3bp', label: '3-bet pot', reach: 0.026, pat: 0.41, d1: 0.51, d2: 0.07, d3: 0.01 },
  { key: 'iso', label: 'Limp-iso', reach: 0.01, pat: 0.26, d1: 0.52, d2: 0.22, d3: 0 },
];

function only(): string | null {
  const q = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q).get('only');
}

function Fixture({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const o = only();
  if (o && o !== id) return null;
  return (
    <section data-fixture={id} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-4)' }}>
      <h2 style={{ margin: 0, fontSize: 'var(--fs-lg)' }}>{title} <code style={{ color: 'var(--text-faint)', fontSize: 'var(--fs-xs)' }}>{id}</code></h2>
      {children}
    </section>
  );
}

function StaticFrame() {
  const [hl, setHl] = useState<Highlight>('bg');
  const [view, setView] = useState<ReportView>('table');
  const [sort, setSort] = useState<SortSpec | null>(null);
  const [sel, setSel] = useState<string | null>('srp');
  const columns: ReportColumn<Row>[] = [
    textCol<Row>('pot', 'Pot type', (r) => r.label),
    pctCol<Row>('reach', 'Reach', (r) => r.reach, { hl: false }),
    ...DRAWS.map((g) => pctCol<Row>(g.key, g.label, (r) => r[g.key as 'pat'])),
    { key: 'bar', title: 'Mix', header: 'Mix', sortable: false, render: (r: Row) => <MixBar segments={DRAWS.map((g) => ({ group: g, value: r[g.key as 'pat'] }))} height={12} labels="never" /> },
  ];
  return (
    <ReportFrame kind="pots" subtitle="Static fixture" metric="s" metricsEnabled={{ s: true, ev: true, eq: 'Equity is not part of the Draw report' }} players="hero"
      actions="all" groupBy="pot" groupOptions={[{ value: 'pot', label: 'Pot type' }, { value: 'matchup', label: 'Matchup' }]} highlight={hl} view={view} sort={sort ?? undefined}
      allRow={<p style={{ margin: 0 }}>4 pot types</p>} onChange={(c) => { if (c.highlight) setHl(c.highlight); if (c.view) setView(c.view); if ('sort' in c) setSort(c.sort ?? null); }}
      csv={() => 'pot,reach\nSingle-raised,0.371\n'} captions={<p>Fixture values (deuce cash 100 BB draw mix, rounded).</p>}
      selected={<p style={{ margin: 0 }}>Selected: {sel}</p>}>
      {view === 'chart'
        ? <BarChart ariaLabel="Fixture mix" legend={DRAWS} data={ROWS.filter((r) => !r.pinned).map((r) => ({ key: r.key, label: r.label, segments: DRAWS.map((g) => ({ group: g, value: r[g.key as 'pat'] })), value: `${(r.reach * 100).toFixed(1)}%` }))} selected={sel} onSelect={setSel} />
        : <ReportTable<Row> testId="fixture-table" caption="Fixture" columns={columns} rows={ROWS} sort={sort} onSort={setSort} highlight={hl} selectedKey={sel} onSelect={(r) => setSel(r.key)} />}
    </ReportFrame>
  );
}

export default function ReportsFixtures() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-8)', padding: 'var(--sp-6)' }}>
      <Fixture id="frame-static" title="Report frame · static table"><StaticFrame /></Fixture>
      <Fixture id="mixbar" title="Mix bars">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)', maxWidth: 480 }}>
          <MixBar segments={DRAWS.map((g, i) => ({ group: g, value: [0.1, 0.2, 0.3, 0.4][i] }))} height={18} />
          <MixBar segments={DRAWS.map((g, i) => ({ group: g, value: [0, 0, 0.399, 0.601][i] }))} height={18} outlineKey="d2" />
          <MixBar segments={[]} />
        </div>
      </Fixture>
      <Fixture id="minilines" title="Small multiple">
        <div style={{ maxWidth: 280 }}>
          <MiniLines ariaLabel="Fixture line" xLabels={['25', '50', '100', '150', '200']} marks={[false, true, true, true, true]} series={[{ key: 'a', label: 'Raise', color: 'var(--act-agg-1, var(--brand))', points: [0.57, 0.58, 0.26, 0.18, null] }]} />
        </div>
      </Fixture>
      <Fixture id="states" title="States">
        <ReportLoading progress={{ loaded: 1.2e6, total: 4.1e6 }} />
        <Unsupported reason="Draw report needs a full-hand tree (Cash 50–200, MTT 50–100)" action={{ label: 'Open the 2-7 Cash 100 full tree', run: () => {} }} />
        <Banner kind="warn" title="This sweep downloads 38.4 MB of full-hand trees" body="Each column loads its own full-tree file and re-resolves the line." action={{ label: 'Load all columns', run: () => {} }} />
      </Fixture>
      <Fixture id="coverage" title="Coverage table"><CoverageTable compact /></Fixture>
      <Fixture id="positions" title="Positions · 2-7 6-max Cash 100 (live)"><PositionsReport params={{ a: 'mw:deuce:cash:100:6' }} /></Fixture>
      <Fixture id="pots" title="Draw report · 2-7 HU Cash 100 full (live)"><PotsReport params={{ a: 'hu:deuce:cash:100:full' }} /></Fixture>
      <Fixture id="depth" title="Depth · 2-7 HU pre, line r, cash (live)"><DepthReport params={{ a: 'hu:deuce:cash:100:pre', n: 'r', fmtset: 'cash' }} /></Fixture>
    </div>
  );
}
