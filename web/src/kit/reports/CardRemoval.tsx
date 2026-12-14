// Card-removal report (`cardremoval`, §2.7; rc): pat % by blocker tier (IP / OOP via Players), class × tier 0…4, and
// the worst-hand bet % after a snow / after drawing by tier (EmptyState when post-draw betting is not modeled).
// Class × tier cells that no hand can occupy (from the game's pre hand table, e.g. deuce Pat 7 is always tier 4+) show
// "n/a" instead of the file's 0, and the All row is the deal-weighted mean over the possible cells. Default sort: class
// order. Owner: WP7.
import { useMemo } from 'react';
import type { SolutionId } from '@contracts';
import { usePrefs } from '@app';
import { ensureTable, loadSnowReport, tableIfLoaded, useResource, type SnowReportView } from '@data';
import { CLASS_CATALOG, blockerRegion, fmtPct0, solutionTitle } from '@domain';
import { actionFill, EmptyState } from '@ds';
import { MiniLines } from './charts.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { fmtPct } from './lib/actions.ts';
import { kindSupport } from './lib/params.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { classTierCounts, dealWeightedByTier } from './lib/tiers.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import s from './Report.module.css';

export interface CardRemovalReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 };
const TIERS = [0, 1, 2, 3, 4] as const;
const tierLabel = (t: number) => (t === 4 ? '4+' : String(t));
interface Row extends TableRowBase { label: string; vals: (number | null)[]; possible: boolean[] | null }

export function CardRemovalReport({ params, embedded, onParams }: CardRemovalReportProps) {
  const { prefs } = usePrefs();
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('cardremoval', sol);
  const res = useResource<SnowReportView>(support === true ? `snow:${sol.game}:${sol.fmt}:${sol.depth}` : null, (signal) => loadSnowReport(sol, { signal }));
  const view = res.data ?? res.prev;
  const side = p.players === 'opp' ? 'oop' : 'ip';
  const region = blockerRegion(sol.game).label;
  const pat = actionFill({ family: 'draw', level: 0, key: 'pat' }, prefs.theme);
  // hands per class × tier (the pre hand table; tiny loop over 2.6M hands, once per game)
  const countsRes = useResource<number[][]>(support === true ? `tiercounts:${sol.game}` : null, async () => {
    await ensureTable(sol.game, 'pre');
    const t = tableIfLoaded(sol.game, 'pre');
    if (!t) throw new Error('hand table unavailable');
    return classTierCounts(sol.game, t, CLASS_CATALOG[sol.game]?.length ?? 0);
  });
  const counts = countsRes.data;
  const rows = useMemo<Row[]>(() => {
    if (!view) return [];
    const table = side === 'ip' ? view.ipByBlocker : view.oopByBlocker;
    const cls = CLASS_CATALOG[sol.game] ?? [];
    const items: Row[] = view.rows.map((r, i) => {
      const ci = cls.findIndex((c) => c.slug === r.key);
      const n = counts && ci >= 0 ? counts[ci] : null;
      const possible = n ? TIERS.map((t) => (n[t] ?? 0) > 0) : null;
      return { key: r.key, label: r.label, possible, vals: TIERS.map((t) => (possible && !possible[t] ? null : table[i]?.[t] ?? null)) };
    });
    const weights = items.map((x) => { const ci = cls.findIndex((c) => c.slug === x.key); return counts && ci >= 0 ? counts[ci] : TIERS.map(() => 0); });
    const all: Row = counts
      ? { key: '__all', pinned: 'all', label: 'All classes (deal-weighted)', possible: null, vals: dealWeightedByTier(items.map((x) => x.vals), weights) }
      : { key: '__all', pinned: 'all', label: 'All classes', possible: null, vals: TIERS.map(() => null) };
    return [all, ...items];
  }, [view, side, counts, sol.game]);
  const columns: ReportColumn<Row>[] = [
    { key: 'row', title: 'Class', header: 'Class', text: (r) => r.label, render: (r) => r.label, align: 'left' },
    ...TIERS.map((t): ReportColumn<Row> => ({
      key: `t${t}`, title: `Tier ${tierLabel(t)}`, header: `Tier ${tierLabel(t)}`, num: (r) => r.vals[t], hl: true, align: 'right',
      render: (r) => { const v = r.vals[t]; if (r.possible && !r.possible[t]) return <span className={s.dimText} title={`No ${r.label} hand has ${tierLabel(t)} card${t === 1 ? '' : 's'} in ${region}`}>n/a</span>; return v == null ? <span className={s.dimText}>—</span> : <span className={s.heat} style={{ background: `color-mix(in srgb, ${pat.color} ${Math.round(8 + v * 62)}%, transparent)` }}><span className={s.num}>{fmtPct0(v)}%</span></span>; },
    })),
  ];
  return (
    <ReportFrame
      kind="cardremoval" embedded={embedded} subtitle={solutionTitle(sol)}
      metric="s" metricsEnabled={{ s: true, ev: 'The snow report stores frequencies only', eq: 'The snow report stores frequencies only' }}
      players={side === 'ip' ? 'hero' : 'opp'} playerLabels={{ hero: 'IP', opp: 'OOP' }} playersEnabled={{ hero: true, opp: true, both: 'Pick one side: IP or OOP' }}
      actions="all" groupBy="class" groupOptions={[{ value: 'class', label: 'Class' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ actions: true, groupBy: true, filters: true, metric: true }}
      onChange={(c) => set({ players: c.players === 'both' ? undefined : c.players, hl: c.highlight, view: c.view, sort: c.sort })}
      allRow={null}
      csv={() => toCsv(columns, rows)} csvName={`mixwiz-cardremoval-${sol.game}-${sol.fmt}-${sol.depth}`}
      captions={<>
        <p>Blocker tier = number of your 5 cards in {region} (0…4, where 4 means 4+). Cells: how often the class stands pat ({side === 'ip' ? 'in position' : 'out of position'}), from the real-card solve.</p>
        <p>Exact card removal is solver-native here: the real-card MCCFR deals real hands, so blockers are part of the strategy rather than an estimate.</p>
        <p>“n/a”: no hand of that class can have that many cards in {region} (the solution file stores 0 there). The All row averages each tier over the classes that can hold it, weighted by how many hands of each class are dealt{countsRes.status === 'error' || countsRes.status === 'missing' ? ' (unavailable: the hand table could not be loaded)' : ''}.</p>
      </>}
      testId="report-cardremoval"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open 2-7 Real-card Cash 100', run: () => set({ a: DEFAULT_SOL }) }} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {(v) => (
            <div className={s.section} style={{ gap: 'var(--sp-7)' }}>
              {p.view === 'chart' ? (
                <div className={s.multiples}>
                  {rows.map((r) => (
                    <div key={r.key} className={s.multiple}>
                      <div className={s.multipleTitle}>{r.label}</div>
                      <MiniLines ariaLabel={`${r.label}: pat % by blocker tier`} xLabels={TIERS.map(tierLabel)} series={[{ key: 'pat', label: 'Pat', color: pat.color, points: r.vals }]} />
                    </div>
                  ))}
                </div>
              ) : (
                <ReportTable<Row> testId="cardremoval-table" caption="Pat % by blocker tier" columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
                  rowActions={(r) => (r.pinned ? null : <RowLinks sol={sol} tokens={[]} row={r.key} name={`${r.label} blockers`} />)} />
              )}
              <section className={s.section}>
                <h3 className={s.sectionTitle}>Worst-hand bet % after a snow / after drawing</h3>
                {!v.hasBluff ? (
                  <EmptyState icon="info" title="No post-draw betting in this solve: bluffing is not modeled" />
                ) : (
                  <table className={`${s.table} ${s.matrix}`} style={{ maxWidth: 560 }}>
                    <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Blocker tier</th>{TIERS.map((t) => <th key={t} scope="col">{tierLabel(t)}</th>)}</tr></thead>
                    <tbody>
                      <tr><th scope="row" style={{ textAlign: 'left' }}>After a snow (pat)</th>{TIERS.map((t) => <td key={t} className={s.num}>{fmtPct(v.bluffAfterPat[t] ?? null)}</td>)}</tr>
                      <tr><th scope="row" style={{ textAlign: 'left' }}>After drawing</th>{TIERS.map((t) => <td key={t} className={s.num}>{fmtPct(v.bluffAfterDraw[t] ?? null)}</td>)}</tr>
                    </tbody>
                  </table>
                )}
              </section>
            </div>
          )}
        </SolGate>
      )}
    </ReportFrame>
  );
}
