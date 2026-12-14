// Class across spots (`classx`, §2.7): one class (or post-draw tier) through every decision spot of the solution, each
// with verdict, mix, EV where it exists and a Study link; class A/B nodes and pruned lines are omitted. The per-family
// row generators live in lib/classx.ts and are reused by WP8's Hand report ("In this solution", §2.6). Default sort:
// spot order. Owner: WP7.
import type { SolutionId } from '@contracts';
import { loadSnowReport, useResource, type SnowReportView } from '@data';
import { STREET_LABEL, solutionTitle } from '@domain';
import { Select } from '@ds';
import { BarChart, type BarDatum } from './charts.tsx';
import { evCol, pctCol, textCol } from './columns.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { MixBar } from './MixBar.tsx';
import { groupOf, unionGroups } from './lib/actions.ts';
import { classAcrossRows, type ClassAcrossRow } from './lib/classx.ts';
import { kindSupport } from './lib/params.ts';
import { toCsv } from './lib/table.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData, type SolData } from './useSolData.ts';
import s from './Report.module.css';

export { classAcrossRows, rowSpaceOf } from './lib/classx.ts';
export type { ClassAcrossRow, ClassAcrossOptions } from './lib/classx.ts';

export interface ClassAcrossReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };
type Row = ClassAcrossRow & { pinned?: 'all' | 'filtered' };

export function ClassAcrossReport({ params, embedded, onParams }: ClassAcrossReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('classx', sol);
  const res = useSolData(support === true ? sol : null);
  const data = res.data ?? res.prev;
  const snowRes = useResource<SnowReportView>(sol.family === 'rc' && support === true ? `snow:${sol.game}:${sol.fmt}:${sol.depth}` : null, (signal) => loadSnowReport(sol, { signal }));
  const rowsPre = data?.adapter.rowsFor('pre') ?? [];
  const rowsPost = data?.adapter.rowsFor('post') ?? [];
  const rowKey = p.row && [...rowsPre, ...rowsPost].some((r) => r.key === p.row) ? p.row : rowsPre[0]?.key ?? null;
  const snow = snowRes.data ?? null;
  const rowSpace = rowKey && rowsPost.some((r) => r.key === rowKey) && !rowsPre.some((r) => r.key === rowKey) ? 'post' : 'pre';
  const all = rowsFor(data, rowKey, snow);
  const byStreet = p.by === 'street';
  const list = all instanceof Error ? [] : all;
  const f = p.filter;
  const passing = list.filter((r) => (!f.type?.length || f.type.includes(r.spotType)) && (!f.street?.length || f.street.includes(r.street)));
  const filtering = (f.type?.length ?? 0) + (f.street?.length ?? 0) > 0;
  // spots are sequential for one hand, so reaches do not add up: the pinned rows carry no reach (shown as "—")
  const pinned = (key: string, label: string, rs: Row[], pin: 'all' | 'filtered'): Row | null => (rs.length || pin === 'filtered' ? {
    ...(rs[0] ?? list[0]), key, pinned: pin, spot: label, spotType: '', verdict: `${rs.length} spot${rs.length === 1 ? '' : 's'}`, ev: null, reach: null, mix: [], note: undefined,
  } : null);
  const groups = unionGroups(passing.map((r) => r.mix.map((m) => groupOf({ key: m.key, token: m.key, label: m.label, short: m.label, family: famOf(m.key), level: levelGuess(m.key), sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null } }, 'all', r.street))));
  const sorted = byStreet ? [...passing].sort((a, b) => a.street.localeCompare(b.street) || a.order - b.order) : passing;
  const rows = [pinned('__all', 'All spots', list, 'all'), filtering && list.length ? pinned('__filtered', `Filtered (${passing.length} of ${list.length} spots)`, passing, 'filtered') : null, ...sorted].filter((r): r is Row => r != null);
  const columns: ReportColumn<Row>[] = [
    { ...textCol<Row>('spot', 'Spot', (r) => r.spot, (r) => (
      <span className={s.section} style={{ gap: 0 }}>
        <span>{r.spot}</span>
        {!r.pinned && <span className={s.dimText} style={{ fontSize: 'var(--fs-xs)' }}>{r.actor} · {STREET_LABEL[sol.family][r.street]}{r.note ? ` · ${r.note}` : ''}</span>}
      </span>
    )), num: (r) => (r.pinned ? null : r.order), firstDir: 'asc' },
    textCol<Row>('type', 'Spot type', (r) => r.spotType, undefined, { hideXs: true }),
    { key: 'mix', title: 'Mix', header: 'Mix', sortable: false, align: 'left', width: 200, render: (r) => (r.pinned ? null : <MixBar segments={r.mix.map((m) => ({ group: groups.find((g) => g.key === m.key) ?? groups[0], value: m.freq })).filter((x) => x.group)} height={12} labels="auto" ariaLabel={r.mix.map((m) => `${m.label} ${Math.round(m.freq * 100)}%`).join(', ')} />) },
    textCol<Row>('verdict', 'Verdict', (r) => r.verdict),
    evCol<Row>('ev', 'EV', (r) => r.ev, { hideXs: true }),
    pctCol<Row>('reach', 'Reach', (r) => r.reach, { hl: false, dp: 2, hideXs: true }),
  ];
  const chart: BarDatum[] = passing.map((r) => ({ key: r.key, label: r.spot, segments: r.mix.map((m) => ({ group: groups.find((g) => g.key === m.key) ?? groups[0], value: m.freq })), value: r.verdict }));
  const rowOptions = [...rowsPre.map((r) => ({ value: r.key, label: r.label })), ...rowsPost.map((r) => ({ value: r.key, label: `${r.label} (post-draw tier)` }))];
  const types = [...new Set(list.map((r) => r.spotType))];
  const streets = [...new Set(list.map((r) => r.street))];
  return (
    <ReportFrame
      kind="classx" embedded={embedded} subtitle={`${solutionTitle(sol)}${rowKey ? ` · ${[...rowsPre, ...rowsPost].find((r) => r.key === rowKey)?.label ?? rowKey}` : ''}`}
      metric="s" metricsEnabled={{ s: true, ev: 'EV is a column wherever the solution has per-class EV', eq: 'No equity in this report' }}
      players="hero" actions="all" groupBy={byStreet ? 'street' : 'type'} groupOptions={[{ value: 'type', label: 'Spot type' }, { value: 'street', label: 'Street' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ players: true, actions: true, metric: true }}
      onChange={(c) => set({ by: c.groupBy === 'type' ? null : c.groupBy, hl: c.highlight, view: c.view, sort: c.sort })}
      headerExtra={rowOptions.length > 0 && <Select ariaLabel="Class" value={rowKey ?? ''} options={rowOptions} onChange={(v) => set({ row: v })} />}
      filters={{ dims: [{ key: 'type', label: 'Spot type', options: types.map((t) => ({ value: t, label: t })) }, { key: 'street', label: 'Street', options: streets.map((t) => ({ value: t, label: STREET_LABEL[sol.family][t] })) }], value: p.filter, onChange: (x) => set({ filter: x }) }}
      allRow={null}
      csv={() => toCsv(columns.filter((c) => c.key !== 'mix'), rows)} csvName={`mixwiz-classx-${sol.game}-${rowKey ?? ''}`}
      captions={<>
        <p>Every decision spot where this class is in the acting player’s range. Spots on lines the solution treats as off-path (class A/B) and pruned lines are omitted.</p>
        <p>{rowSpace === 'post'
          ? 'Reach = share of all dealt hands that arrive at the spot holding this tier (card-model estimate: draw outcomes ignore card removal).'
          : 'Reach = share of the dealt hands of this class that arrive at the spot (the acting player’s own actions along the line; 100% at a first decision).'}
        {list.length > 0 && list.every((r) => r.reach == null) ? ' This solution ships no class priors, so reach is unknown (—).' : ''} Spots follow one another along a hand, so reaches are not added up.</p>
      </>}
      testId="report-classx"
    >
      {support !== true ? <Unsupported reason={support} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {(d) => all instanceof Error ? <Unsupported reason={`The spots could not be listed: ${all.message}`} /> : p.view === 'chart'
            ? <BarChart ariaLabel="Class mix across spots" data={chart} legend={groups} selected={p.expanded} onSelect={(k) => set({ expanded: k })} />
            : <ReportTable<Row> testId="classx-table" caption="Class across spots" columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
              rowActions={(r) => (r.pinned ? null : <RowLinks sol={d.sol} tokens={r.tokens} row={r.rowKey} name={`${r.spot}`} />)} empty="This class reaches no decision spot of this solution." />}
        </SolGate>
      )}
    </ReportFrame>
  );
}

function rowsFor(data: SolData | null, rowKey: string | null, snow: SnowReportView | null): Row[] | Error {
  if (!data || !rowKey) return [];
  try {
    return classAcrossRows(data.adapter, data.derive, rowKey, { sol: data.sol, snow: snow ? { rows: snow.rows, ipByBlocker: snow.ipByBlocker, oopByBlocker: snow.oopByBlocker, byVsDraw: snow.byVsDraw } : null });
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

function famOf(key: string): 'aggressive' | 'passive' | 'fold' | 'allin' | 'draw' {
  if (key === 'f' || key === 'fold') return 'fold';
  if (key === 'a' || key.startsWith('allin') || key === 'jam') return 'allin';
  if (key === 'pat' || /^d\d$/.test(key)) return 'draw';
  if (['c', 'x', 'call', 'check', 'limp', 'l', 'complete'].includes(key)) return 'passive';
  return 'aggressive';
}
function levelGuess(key: string): number { const m = /(\d+)/.exec(key); return m ? Number(m[1]) : 0; }
