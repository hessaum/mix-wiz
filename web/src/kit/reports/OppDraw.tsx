// Opponent-draw report (`oppdraw`, §2.7; hu/full): the in-position class strategy against each big-blind draw count —
// the four sibling subtrees after BB Pat / D1 / D2 / D3 — class by class, for the focus action. Default sort: class
// order. Column labels come from `oppDrawLabels(game)` (High: draw count stands for a hand type, §5.4); off-path
// sibling subtrees are marked per §5.3 (A → "never", B / C → badge + banner). Owner: WP7.
import { useMemo } from 'react';
import type { GameSlug, OffPathClass, PathStep, SolutionId } from '@contracts';
import { usePrefs } from '@app';
import { oppDrawLabels, solutionTitle } from '@domain';
import { Select } from '@ds';
import { MiniLines } from './charts.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { groupFill } from './MixBar.tsx';
import { defaultFocusAction, fmtPct, groupOf } from './lib/actions.ts';
import { summarizeSpot, unionActions, unionRows, type SpotSummary } from './lib/line.ts';
import { kindSupport } from './lib/params.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { drawCountOf, firstDrawNodes, tokensOfPath } from './lib/walk.ts';
import { OffPathBadge, OffPathNotice } from './OffPath.tsx';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData, type SolData } from './useSolData.ts';
import s from './Report.module.css';

export interface OppDrawReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

interface Sib { key: string; label: string; tokens: string[]; sm: SpotSummary | null; off: OffPathClass }

/** "vs BB Pat" / High "vs BB made (straight+)" (oppDrawLabels, §5.4). */
export function oppDrawColumnLabel(game: GameSlug, actor: string, k: number): string {
  const L = oppDrawLabels(game);
  const text = k === 0 ? L.pat : k === 1 ? L.draw1 : k === 2 ? L.draw2 : L.draw3;
  return text.replace(/^vs /, `vs ${actor} `);
}

function sib(d: SolData, key: string, label: string, tokens: string[], keep: (sm: SpotSummary) => boolean): Sib {
  const sm = summarizeSpot(d.adapter, d.derive, tokens);
  const ok = sm && sm.ok && keep(sm) ? sm : null;
  const off: OffPathClass = ok?.offPath ?? 'on';
  return { key, label, tokens, sm: off === 'A' ? null : ok, off };
}
interface Row extends TableRowBase { label: string; vals: Map<string, number | null> }

/** The sibling IP spots of a line: the IP decision after each draw of the opponent's last draw step. */
export function oppDrawSiblings(d: SolData, tokens: readonly string[]): { sibs: Sib[]; oppLabel: string; base: string[] } | null {
  let toks = [...tokens];
  if (!toks.length) {
    const first = [...firstDrawNodes(d.adapter)].sort((a, b) => (a.node.potBb ?? 0) - (b.node.potBb ?? 0)).find((x) => x.pot.label === 'Single-raised') ?? firstDrawNodes(d.adapter)[0];
    if (!first) return null;
    toks = first.tokens;
  }
  const r = d.adapter.resolve(toks);
  const end = d.adapter.node(r.nodeId);
  if (!end) return null;
  const pathTokens = (path: PathStep[]) => path.map((st) => st.token);
  let stepIdx = -1;
  for (let i = r.path.length - 1; i >= 0; i--) {
    const n = d.adapter.node(r.path[i].nodeId);
    if (n?.kind === 'draw' && n.actor && end.actor && n.actor.seat !== end.actor.seat) { stepIdx = i; break; }
  }
  const pt = pathTokens(r.path);
  if (stepIdx < 0) {
    // the line ends at the opponent's draw node: the IP spots are its children
    if (end.kind !== 'draw') return null;
    return {
      oppLabel: end.actor?.label ?? 'BB', base: tokensOfPath(d.adapter, r.path),
      sibs: end.actions.map((a) => sib(d, a.key, oppDrawColumnLabel(d.sol.game, end.actor?.label ?? 'BB', drawCountOf(a.token) ?? a.level), [...pt, a.token], (sm) => sm.node.actor?.seat !== end.actor?.seat)),
    };
  }
  const drawNode = d.adapter.node(r.path[stepIdx].nodeId);
  if (!drawNode) return null;
  return {
    oppLabel: drawNode.actor?.label ?? 'BB', base: pt.slice(0, stepIdx),
    sibs: drawNode.actions.map((a) => sib(d, a.key, oppDrawColumnLabel(d.sol.game, drawNode.actor?.label ?? 'BB', drawCountOf(a.token) ?? a.level), [...pt.slice(0, stepIdx), a.token, ...pt.slice(stepIdx + 1)], () => true)),
  };
}

export function OppDrawReport({ params, embedded, onParams }: OppDrawReportProps) {
  const { prefs } = usePrefs();
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('oppdraw', sol);
  const res = useSolData(support === true ? sol : null);
  const data = res.data ?? res.prev;
  const tokKey = p.line.join('-');
  const model = useMemo(() => (data ? oppDrawSiblings(data, p.line) : null), [data, tokKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const sms = model?.sibs.map((x) => x.sm) ?? [];
  const actions = unionActions(sms);
  const act = p.act && actions.some((a) => a.key === p.act) ? p.act : defaultFocusAction(actions);
  const focus = actions.find((a) => a.key === act) ?? null;
  const fill = focus ? groupFill(groupOf(focus, 'all'), prefs.theme) : null;
  const rows: Row[] = useMemo(() => {
    if (!model || !act) return [];
    const all: Row = { key: '__all', pinned: 'all', label: 'All (100%)', vals: new Map(model.sibs.map((x) => [x.key, x.sm ? x.sm.mix[x.sm.actions.findIndex((a) => a.key === act)] ?? 0 : null])) };
    const items = unionRows(sms).map((r) => ({ key: r.key, label: r.label, vals: new Map(model.sibs.map((x) => { const m = x.sm?.byRow.get(r.key); return [x.key, m ? m.get(act) ?? 0 : null]; })) }));
    return [all, ...items];
  }, [model, act]); // eslint-disable-line react-hooks/exhaustive-deps
  const columns: ReportColumn<Row>[] = [
    { key: 'row', title: 'Class', header: 'Class', text: (r) => r.label, render: (r) => r.label, align: 'left', sortable: false },
    ...(model?.sibs ?? []).map((x): ReportColumn<Row> => ({
      key: `o:${x.key}`, title: x.label,
      header: x.sm ? <span className={s.colHead}><span>{x.label}</span><OffPathBadge off={x.off} /></span> : <span className={s.colHead} title={x.off === 'A' ? 'No class of the in-position player plays into this spot in equilibrium' : 'This draw never reaches the spot'}><span>{x.label}</span><span className={s.never}>never</span></span>,
      num: (r) => r.vals.get(x.key) ?? null, hl: true, align: 'right',
      render: (r) => { const v = r.vals.get(x.key); return v == null ? <span className={s.dimText}>—</span> : <span className={s.heat} style={fill ? { background: `color-mix(in srgb, ${fill.color} ${Math.round(8 + v * 62)}%, transparent)` } : undefined}><span className={s.num}>{fmtPct(v, 0)}</span></span>; },
    })),
  ];
  const ipLabel = sms.find((x) => x)?.actor ?? 'LP';
  return (
    <ReportFrame
      kind="oppdraw" embedded={embedded} subtitle={`${solutionTitle(sol)}${model ? ` · ${ipLabel} after ${model.oppLabel}’s draw · ${model.base.join('-') || 'root'}` : ''}`}
      metric="s" metricsEnabled={{ s: true, ev: 'Compare EV per draw in Study (Strategy + EV view)', eq: 'No equity in this report' }}
      players="hero" actions={p.ag} groupBy="class" groupOptions={[{ value: 'class', label: 'Class' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ players: true, groupBy: true, actions: true, filters: true, metric: true }}
      onChange={(c) => set({ hl: c.highlight, view: c.view, sort: c.sort })}
      headerExtra={actions.length > 0 && <Select ariaLabel="Focus action" value={act ?? ''} options={actions.map((a) => ({ value: a.key, label: a.label }))} onChange={(v) => set({ act: v })} />}
      notice={model && <OffPathNotice items={model.sibs.filter((x) => x.off !== 'A').map((x) => ({ label: x.label, off: x.off, actor: x.sm?.actor ?? '' }))} />}
      allRow={null}
      csv={() => toCsv(columns, rows)} csvName={`mixwiz-oppdraw-${sol.game}-${sol.fmt}-${sol.depth}`}
      captions={<>
        <p>Each column is a separate subtree of the solution: the same in-position spot after the big blind stood pat or drew 1, 2 or 3. Cells are the class’s frequency of <strong>{focus?.label ?? 'the focus action'}</strong>.</p>
        {sol.game === 'high' && <p>In High the big blind’s draw count stands for a hand type (made hand, two pair or draw, trips, pair or junk), not for strength, so the columns are not ordered from strong to weak.</p>}
        {model?.sibs.some((x) => x.off === 'B' || x.off === 'C') && <p>“off-path”: the big blind never takes that draw on this line in the solved strategy; the in-position strategy there is the solver’s raw profile, not an equilibrium response.</p>}
      </>}
      testId="report-oppdraw"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open 2-7 HU Cash 100 (full)', run: () => set({ a: DEFAULT_SOL }) }} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {() => !model ? <Unsupported reason="This line has no opponent draw before the current spot. Pick a line at or after the big blind’s draw." /> : p.view === 'chart' ? (
            <div className={s.multiples}>
              {rows.map((r) => (
                <div key={r.key} className={s.multiple}>
                  <div className={s.multipleTitle}>{r.label}</div>
                  <MiniLines ariaLabel={`${r.label} by opponent draw`} xLabels={model.sibs.map((x) => x.label.replace(/^vs \S+ /, ''))} series={[{ key: 'f', label: focus?.label ?? '', color: fill?.color ?? 'var(--brand)', points: model.sibs.map((x) => r.vals.get(x.key) ?? null) }]} />
                </div>
              ))}
            </div>
          ) : (
            <ReportTable<Row> testId="oppdraw-table" caption="Opponent-draw report" columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
              rowActions={(r) => (r.pinned || !data ? null : <RowLinks sol={data.sol} tokens={model.sibs.find((x) => x.sm)?.tokens ?? []} row={r.key} name={`${r.label} vs opponent draw`} />)} />
          )}
        </SolGate>
      )}
    </ReportFrame>
  );
}
