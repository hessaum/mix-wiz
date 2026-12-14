// Street summary (`streets`, §2.7 / §2.14.4; td): the pooled per-street summaries of a Triple Draw solution — one row
// per street × actor with the street mix; a row expands to its class table. Pre-draw (class-space) rows of deuce / a5
// weight the classes by how often each is dealt (the borrowed heads-up `class_weights`, as Study does at the root);
// badugi (no priors) and post-draw tier rows are a plain class average. Neither is reach-weighted. Default sort: file order. Honest
// tags: `pooled` on every pooled number, `borrowed` for deuce / a5 (class priors from the heads-up deal). Row actions
// open Strategy at the first tree node of that street (the class pinned from the expanded rows). Owner: WP7.
import { Fragment, useMemo } from 'react';
import type { ActionView, SolutionId } from '@contracts';
import { loadSpot, loadTdSummaryView, useResource, type TdSummaryView } from '@data';
import { solutionTitle } from '@domain';
import { Banner } from '@ds';
import { EstimateTag } from '@kit/honest';
import { BarChart, type BarDatum } from './charts.tsx';
import { barCol, mixCols, textCol } from './columns.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { MixBar } from './MixBar.tsx';
import { fmtPct, groupMix, groupOf, unionGroups, verdictOf } from './lib/actions.ts';
import { kindSupport } from './lib/params.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { tdStreetNodes, tokensOfPath } from './lib/walk.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData } from './useSolData.ts';
import s from './Report.module.css';

export interface StreetsReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 };
type Street = TdSummaryView['streets'][number];
interface Row extends TableRowBase { st: Street | null; title: string; actor: string; weighted: boolean; g: Map<string, number> }

/** §2.14.4 banner. */
export const POOLED_BANNER = 'Pooled across every node of this street type, both raise levels and (for *_vs) both players; numbers won’t match a single tree node.';
/** §5.4 `borrowed` text (TD deuce / a5). */
export const BORROWED_TEXT = 'Class priors borrowed from the heads-up deal distribution (same classes).';

/** Pre-draw rows are weighted by deal frequency when class weights are given; text for the column header / caption. */
export const DEAL_WEIGHTED = 'weighted by deal frequency';
export const CLASS_AVERAGE = 'class average (unweighted)';

/** Whether a street's mix is weighted by `weights` (pre-draw class rows with at least one positive weight). */
export function streetWeighted(st: Street, weights: Readonly<Record<string, number>> | null | undefined): boolean {
  return !!weights && st.space === 'pre' && st.rows.some((r) => (Number(weights[r.key]) || 0) > 0);
}

/**
 * A street's mix: pre-draw class rows weighted by `weights` (class slug → deal frequency, the borrowed heads-up
 * `class_weights`) when given, else (badugi, post-draw tiers) the plain average over its rows. Not reach-weighted.
 */
export function streetAverage(st: Street, weights?: Readonly<Record<string, number>> | null): number[] {
  if (streetWeighted(st, weights)) {
    const w = st.rows.map((r) => Math.max(0, Number(weights?.[r.key]) || 0));
    const tot = w.reduce((a, b) => a + b, 0);
    return st.actions.map((_, j) => st.strategy.reduce((a, row, i) => a + (row[j] ?? 0) * w[i], 0) / tot);
  }
  const n = st.rows.length || 1;
  return st.actions.map((_, j) => st.strategy.reduce((a, row) => a + (row[j] ?? 0), 0) / n);
}

/** In the merged street table one `call` column holds the preflop complete and every later call. */
export function mergedActions(st: Street): ActionView[] {
  return st.actions.map((a) => (a.key === 'call' ? { ...a, label: 'Call / Complete', short: 'C' } : a));
}

export function StreetsReport({ params, embedded, onParams }: StreetsReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('streets', sol);
  const res = useResource<TdSummaryView>(support === true ? `tdsum:${sol.game}:${sol.fmt}:${sol.depth}` : null, (signal) => loadTdSummaryView(sol, { signal }));
  const view = res.data ?? res.prev;
  const borrowed = sol.game === 'deuce' || sol.game === 'a5';
  // deal frequencies of the classes (borrowed from the heads-up cash-100 file, as the td Study adapter does)
  const pri = useResource(support === true && borrowed ? `spot:${sol.game}:cash:100` : null, (signal) => loadSpot(sol.game, 'cash', 100, { signal }).then((r) => r.data));
  const weights = (pri.data ?? pri.prev)?.class_weights ?? null;
  const priReady = !borrowed || !!weights || (pri.status !== 'loading' && pri.status !== 'idle'); // a failed load falls back to unweighted
  // the walk tree, for the row links (first node of each street)
  const tree = useSolData(support === true ? sol : null);
  const treeData = tree.data ?? tree.prev;
  const ag = p.ag;
  const byActor = p.by === 'actor';
  const firstNodes = useMemo(() => {
    if (!treeData || !view) return null;
    try {
      const m = tdStreetNodes(treeData.adapter, view.streets.map((st) => st.key));
      return new Map([...m].map(([k, it]) => [k, tokensOfPath(treeData.adapter, it.path)]));
    } catch { return null; }
  }, [treeData, view]);
  const model = useMemo(() => {
    if (!view || !priReady) return null;
    const spaceOf = (st: Street) => (st.space === 'pre' ? 'pre' : 'bet1');
    const groups = unionGroups(view.streets.map((st) => groupMix(mergedActions(st), streetAverage(st, weights), ag, spaceOf(st)).map((x) => x.group)));
    const rows: Row[] = view.streets.map((st) => ({
      key: st.key, st, title: st.title, actor: st.actor, weighted: streetWeighted(st, weights),
      g: new Map(groupMix(mergedActions(st), streetAverage(st, weights), ag, spaceOf(st)).map((x) => [x.group.key, x.value])),
    }));
    if (!byActor) return { groups, rows };
    const actors = [...new Set(rows.map((r) => r.actor))];
    return {
      groups,
      rows: actors.map((a) => {
        const members = rows.filter((r) => r.actor === a);
        const g = new Map<string, number>();
        for (const gr of groups) g.set(gr.key, members.reduce((acc, r) => acc + (r.g.get(gr.key) ?? 0), 0) / members.length);
        return { key: `actor:${a}`, st: null, title: a === 'both' ? 'Both players' : a, actor: a, weighted: members.every((r) => r.weighted), g };
      }),
    };
  }, [view, ag, byActor, weights, priReady]);
  const columns: ReportColumn<Row>[] = model ? [
    textCol<Row>('street', byActor ? 'Actor' : 'Street', (r) => r.title, (r) => <strong>{r.title}</strong>),
    ...(byActor ? [] : [textCol<Row>('actor', 'Actor', (r) => r.actor, undefined, { hideXs: true })]),
    textCol<Row>('avg', 'Averaged', (r) => (r.weighted ? DEAL_WEIGHTED : CLASS_AVERAGE), (r) => <span className={s.dimText}>{r.weighted ? 'by deal freq.' : 'unweighted'}</span>, { hideXs: true }),
    ...mixCols<Row>(model.groups, (r) => r.g),
    barCol<Row>('bar', 'Mix', model.groups, (r) => r.g),
  ] : [];
  const expanded = p.expanded;
  const chart: BarDatum[] = model ? model.rows.map((r) => ({ key: r.key, label: r.title, segments: model.groups.map((g) => ({ group: g, value: r.g.get(g.key) ?? 0 })) })) : [];
  const linkOf = (key: string) => firstNodes?.get(key) ?? null;
  return (
    <ReportFrame
      kind="streets" embedded={embedded} subtitle={solutionTitle(sol)}
      metric="s" metricsEnabled={{ s: true, ev: 'Pooled summaries carry strategies only', eq: 'Pooled summaries carry strategies only' }}
      players="hero" actions={ag} groupBy={byActor ? 'actor' : 'street'} groupOptions={[{ value: 'street', label: 'Street' }, { value: 'actor', label: 'Actor' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ players: true, metric: true, filters: true }}
      onChange={(c) => set({ ag: c.actions === 'graph' ? 'all' : c.actions, by: c.groupBy === 'street' ? null : c.groupBy, hl: c.highlight, view: c.view, sort: c.sort })}
      headerExtra={<span className={s.inlineRow} data-test="streets-tags">
        <EstimateTag kind="pooled" />
        {borrowed && <EstimateTag kind="borrowed" detail={BORROWED_TEXT} />}
      </span>}
      notice={view && (
        <>
          <Banner kind="info" title="Pooled street summary" body={`${POOLED_BANNER} ${weights ? 'Pre-draw rows weight the classes by deal frequency (borrowed heads-up priors); post-draw tier rows are an unweighted class average.' : 'Every row is an unweighted class average (no class priors for this game).'} Not reach-weighted.${view.lateDraws ? ` Late draws are pat-only after draw ${view.lateDraws}.` : ''}`} />
          {view.omitted.length > 0 && <Banner kind="info" title={`${view.omitted.length} summary street${view.omitted.length === 1 ? '' : 's'} omitted`} body={view.omitted.map((o) => `${o.key}: ${o.reason}`).join(' · ')} />}
        </>
      )}
      allRow={null}
      csv={() => toCsv(columns.filter((c) => c.key !== 'bar'), model?.rows ?? [])} csvName={`mixwiz-streets-${sol.game}-${sol.fmt}-${sol.depth}`}
      captions={<>
        <p>Rows follow the summary file’s street order. {weights ? 'A pre-draw street’s mix weights its classes by deal frequency (the borrowed heads-up class priors, as Study does at the root); a post-draw street’s mix is the plain average over its tiers.' : 'Each street’s mix is the plain average over its classes (this game has no class priors).'} Neither is reach-weighted (the Averaged column says which applies). Expand a street for its class-by-class table; [Study] opens Strategy at the first tree node of that street.</p>
        {borrowed && <p><EstimateTag kind="borrowed" detail={BORROWED_TEXT} /> {BORROWED_TEXT} The pooled frequencies themselves come from the Triple Draw solve.</p>}
      </>}
      testId="report-streets"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open 2-7 Triple Draw Cash 100', run: () => set({ a: DEFAULT_SOL }) }} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {() => model && (p.view === 'chart'
            ? <BarChart ariaLabel="Mix by street" data={chart} legend={model.groups} selected={expanded} onSelect={(k) => set({ expanded: k })} />
            : <ReportTable<Row> testId="streets-table" caption="Street summary" columns={columns} rows={model.rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
              selectedKey={expanded} onSelect={(r) => r.st && set({ expanded: expanded === r.key ? 'none' : r.key })} expanded={expanded}
              rowActions={(r) => { const t = r.st ? linkOf(r.st.key) : null; return t ? <RowLinks sol={sol} tokens={t} name={`${r.title} · Triple Draw`} /> : null; }}
              renderExpanded={(r) => r.st && <StreetClasses st={r.st} sol={sol} tokens={linkOf(r.st.key)} />} />)}
        </SolGate>
      )}
    </ReportFrame>
  );
}

function StreetClasses({ st, sol, tokens }: { st: Street; sol: SolutionId; tokens: string[] | null }) {
  const groups = st.actions.map((a) => groupOf(a, 'all'));
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Class</th>{st.actions.map((a) => <th key={a.key} scope="col">{a.label}</th>)}<th scope="col" style={{ textAlign: 'left' }}>Mix</th><th scope="col" style={{ textAlign: 'left' }}>Verdict</th>{tokens && <th scope="col"><span className={s.srOnly}>Actions</span></th>}</tr></thead>
        <tbody>
          {st.rows.map((r, i) => (
            <Fragment key={r.key}>
              <tr>
                <th scope="row" style={{ textAlign: 'left' }}>{r.label}</th>
                {st.actions.map((a, j) => <td key={a.key} className={s.num} style={{ textAlign: 'right' }}>{fmtPct(st.strategy[i]?.[j] ?? 0)}</td>)}
                <td style={{ minWidth: 140 }}><MixBar segments={groups.map((g, j) => ({ group: g, value: st.strategy[i]?.[j] ?? 0 }))} height={10} labels="never" /></td>
                <td>{verdictOf(st.actions.map((a) => a.label), st.strategy[i] ?? [])}</td>
                {tokens && <td className={s.actionsTd}><RowLinks sol={sol} tokens={tokens} row={r.key} name={`${r.label} · ${st.title}`} /></td>}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
