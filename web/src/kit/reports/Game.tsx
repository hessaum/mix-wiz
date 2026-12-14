// Game report (`game`, §2.7): the same spot (`n=`) in every game of the family at the same format / depth / seats:
// aggregate mix and node EV per game, as a table or small multiples. Classes differ per game and are not paired
// (caption). Default sort: §1.2 game order. Owner: WP7.
import { useCallback, useMemo } from 'react';
import type { GameSlug, SolutionId } from '@contracts';
import { useCatalog } from '@app';
import { GAME_ORDER, familyGames, gameLabel, solutionKey, solutionTitle } from '@domain';
import { BarChart, StatList, type BarDatum } from './charts.tsx';
import { barCol, evCol, mixCols, textCol } from './columns.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { fmtPct, fmtSigned, groupMix, unionGroups, verdictOf } from './lib/actions.ts';
import { evShown, summarizeSpot, type SpotSummary } from './lib/line.ts';
import { OffEvTag, OffPathNotice, offATitle } from './OffPath.tsx';
import { kindSupport, solutionForKind } from './lib/params.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { ColumnChip, ReportFrame } from './ReportFrame.tsx';
import { Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { loadSolData, useSweep } from './useSolData.ts';
import s from './Report.module.css';

export interface GameReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

/** Same default as the page's solution selector (`solutionForKind('game', null)`): the full-hand tree, so node EV shows. */
const DEFAULT_SOL: SolutionId = solutionForKind('game', null) ?? { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

interface Row extends TableRowBase { game: GameSlug; sol: SolutionId; sm: SpotSummary | null; g: Map<string, number> | null; status: string; verdict: string; ev: number | null; off: SpotSummary['offPath'] }

export function GameReport({ params, embedded, onParams }: GameReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('game', sol);
  const cat = useCatalog(sol.family);
  const solKey = solutionKey(sol);
  const sols = useMemo(() => {
    const games = cat.loaded(sol.family) ? cat.games(sol.family) : familyGames(sol.family);
    return [...games].sort((a, b) => GAME_ORDER.indexOf(a) - GAME_ORDER.indexOf(b))
      .map((g) => ({ ...sol, game: g }))
      .filter((x) => !cat.loaded(sol.family) || cat.has(x));
  }, [cat, solKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const tokKey = p.line.join('-');
  const load = useCallback(async (x: SolutionId, signal: AbortSignal) => {
    const d = await loadSolData(x, { signal });
    return summarizeSpot(d.adapter, d.derive, p.line);
  }, [tokKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cols, retry } = useSweep<SpotSummary | null>(sols, load, support === true, 3, tokKey);
  const ag = p.ag;
  const street = cols.find((c) => c.data)?.data?.node.street ?? 'pre';
  const rows: Row[] = cols.map((c) => {
    const resolved = c.data && c.data.ok ? c.data : null;
    const off = resolved?.offPath ?? 'on';
    // class A: never reached in equilibrium → no mix, no EV (§5.3)
    const sm = off === 'A' ? null : resolved;
    const gm = sm ? groupMix(sm.actions, sm.mix, ag, sm.node.street) : null;
    return {
      key: c.key, game: c.sol.game, sol: c.sol, sm, status: c.status, off, ev: sm ? evShown(sm.nodeEv, off) : null,
      g: gm ? new Map(gm.map((x) => [x.group.key, x.value])) : null,
      verdict: off === 'A' ? offATitle(resolved?.actor ?? '') : sm ? verdictOf(sm.actions.map((a) => a.label), sm.mix) : c.status === 'ready' ? 'line not in solution' : c.status,
    };
  });
  const anyB = rows.some((r) => r.off === 'B');
  const groups = unionGroups(rows.filter((r) => r.sm).map((r) => groupMix((r.sm as SpotSummary).actions, (r.sm as SpotSummary).mix, ag, street).map((x) => x.group)));
  const columns: ReportColumn<Row>[] = [
    { ...textCol<Row>('game', 'Game', (r) => gameLabel(r.game), (r) => <strong>{gameLabel(r.game)}</strong>), num: (r) => GAME_ORDER.indexOf(r.game), firstDir: 'asc' },
    textCol<Row>('actor', 'Actor', (r) => r.sm?.actor ?? '', undefined, { hideXs: true }),
    ...mixCols<Row>(groups, (r) => r.g),
    barCol<Row>('bar', 'Mix', groups, (r) => r.g),
    evCol<Row>('ev', 'Node EV', (r) => r.ev, { dimmed: (r) => r.off === 'B', header: <span className={s.colHead}><span>Node EV</span>{anyB && <OffEvTag />}</span> }),
    textCol<Row>('verdict', 'Verdict', (r) => r.verdict, undefined, { hideXs: true }),
  ];
  // chart view side panel: the plain (unweighted) mean mix over the games that resolved, and the node-EV range
  const withMix = rows.filter((r) => r.g);
  const meanOf = (k: string) => (withMix.length ? withMix.reduce((a, r) => a + (r.g?.get(k) ?? 0), 0) / withMix.length : null);
  const evRows = rows.filter((r) => r.ev != null && r.off !== 'B');
  const lo = evRows.reduce<Row | null>((m, r) => (m == null || (r.ev as number) < (m.ev as number) ? r : m), null);
  const hi = evRows.reduce<Row | null>((m, r) => (m == null || (r.ev as number) > (m.ev as number) ? r : m), null);
  const overall = withMix.length > 0 && (
    <div data-test="game-overall">
      <StatList items={[
        { label: 'Games', value: `${withMix.length} of ${rows.length}` },
        ...groups.map((g) => ({ label: `Mean ${g.label}`, value: fmtPct(meanOf(g.key)) })),
        ...(hi && lo ? [
          { label: 'Max node EV', value: `${gameLabel(hi.game)} ${fmtSigned(hi.ev, 2)}` },
          { label: 'Min node EV', value: `${gameLabel(lo.game)} ${fmtSigned(lo.ev, 2)}` },
        ] : [{ label: 'Node EV', value: '—' }]),
      ]} />
    </div>
  );
  const sel = rows.find((r) => r.key === p.expanded && r.sm) ?? null;
  const selected = sel && (
    <div className={s.section} data-test="game-selected">
      <strong>{gameLabel(sel.game)}</strong>
      <StatList items={[
        { label: 'Actor', value: sel.sm?.actor ?? '—' },
        ...groups.map((g) => ({ label: g.label, value: fmtPct(sel.g?.get(g.key) ?? 0) })),
        { label: 'Node EV', value: fmtSigned(sel.ev, 2, ' bb') },
        { label: 'Verdict', value: sel.verdict },
      ]} />
      <RowLinks sol={sel.sol} tokens={p.line} name={`${gameLabel(sel.game)} spot`} />
    </div>
  );
  const chart: BarDatum[] = rows.filter((r) => r.g).map((r) => ({ key: r.key, label: gameLabel(r.game), segments: groups.map((g) => ({ group: g, value: r.g?.get(g.key) ?? 0 })), value: r.ev != null ? fmtSigned(r.ev, 2) : '' }));
  return (
    <ReportFrame
      kind="game" embedded={embedded} subtitle={`${solutionTitle(sol).replace(/^[^·]+· /, 'All games · ')} · ${p.line.length ? p.line.join('-') : 'root'}`}
      metric="s" metricsEnabled={{ s: true, ev: 'Node EV is a column of the table', eq: 'No equity in the game sweep' }}
      players="hero" actions={ag} groupBy="game" groupOptions={[{ value: 'game', label: 'Game' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined} hide={{ players: true, groupBy: true, filters: true, metric: true }}
      onChange={(c) => set({ ag: c.actions === 'graph' ? 'all' : c.actions, hl: c.highlight, view: c.view, sort: c.sort })}
      status={cols.map((c) => <ColumnChip key={c.key} label={gameLabel(c.sol.game)} status={c.status} onRetry={() => retry(c.key)} />)}
      notice={<OffPathNotice items={rows.filter((r) => r.status === 'ready').map((r) => ({ label: gameLabel(r.game), off: r.off, actor: r.sm?.actor ?? '' }))} />}
      allRow={null} overall={overall || undefined} selected={selected || undefined}
      csv={() => toCsv(columns.filter((c) => c.key !== 'bar'), rows)} csvName={`mixwiz-game-${sol.family}-${sol.fmt}-${sol.depth}`}
      captions={<p>Each game is its own solution; classes are not paired across games, so only the aggregate mix (the actor’s range-weighted strategy) and node EV are compared.</p>}
      testId="report-game"
    >
      {support !== true ? <Unsupported reason={support} /> : p.view === 'chart'
        ? <BarChart ariaLabel="Aggregate mix by game" data={chart} legend={groups} selected={p.expanded} onSelect={(k) => set({ expanded: k })} />
        : <ReportTable<Row> testId="game-table" caption="Game report" columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
          dimRow={(r) => !r.sm} rowActions={(r) => (r.sm ? <RowLinks sol={r.sol} tokens={p.line} name={`${gameLabel(r.game)} spot`} /> : null)} />}
    </ReportFrame>
  );
}
