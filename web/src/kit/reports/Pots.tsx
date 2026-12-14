// Draw report (`pots`, §2.7): rows = pot types (scan of the OOP draw nodes, labelled from their preflop line) × the
// BB (OOP) Pat / D1 / D2 / D3 mix, the LP (IP) mix averaged over the BB's draw, Snow / Break and node EV; each row
// expands to the Draw Matchup grid (WP4), which is also the report's default view for the most common pot. Rows =
// Pot type | Matchup. Default HU full report. Owner: WP7.
import { useMemo } from 'react';
import type { SolutionId } from '@contracts';
import { useRouter } from '@app';
import { snowBreakAt } from '@data';
import { solutionTitle } from '@domain';
import { DrawMatchupGrid } from '@kit/draw';
import { BarChart, StatList, type BarDatum } from './charts.tsx';
import { barCol, evCol, mixCols, numCol, pctCol, textCol } from './columns.tsx';
import { RowLinks, studyRoute, useReportParams } from './links.tsx';
import { groupMix, unionGroups, fmtPct, fmtSigned, type ActionGroup } from './lib/actions.ts';
import { kindSupport } from './lib/params.ts';
import { attempt } from './lib/line.ts';
import { potRows, type PotRow } from './lib/pots.ts';
import { filteredLabel, toCsv } from './lib/table.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData, type SolData } from './useSolData.ts';
import { drawName } from './lib/walk.ts';
import s from './Report.module.css';

export interface PotsReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

interface Row extends PotRow { oopG: Map<string, number>; ipG: Map<string, number> | null; oopEvG: Map<string, number>; matchup?: { k: number; m: number; p: number; ev: number | null; bet: number | null; never: boolean } }

function toGroups(actions: PotRow['oop']['actions'], vals: readonly (number | null)[], ag: 'all' | 'grouped' | 'simple'): Map<string, number> {
  return new Map(groupMix(actions, vals.map((v) => (v == null ? NaN : v)), ag, 'draw1').map((x) => [x.group.key, x.value]));
}

function aggregate(rows: readonly Row[], pinned: 'all' | 'filtered', label: string): Row | null {
  if (!rows.length) return null;
  const w = rows.map((r) => r.reach ?? 0);
  const tw = w.reduce((a, b) => a + b, 0) || 1;
  const avg = (get: (r: Row) => number | null) => {
    let a = 0; let ww = 0;
    rows.forEach((r, i) => { const v = get(r); if (v != null && Number.isFinite(v)) { a += w[i] * v; ww += w[i]; } });
    return ww > 0 ? a / ww : null;
  };
  const avgMap = (get: (r: Row) => Map<string, number> | null) => {
    const out = new Map<string, number>(); const ws = new Map<string, number>();
    rows.forEach((r, i) => { const m = get(r); if (!m) return; for (const [k, v] of m) { if (!Number.isFinite(v)) continue; out.set(k, (out.get(k) ?? 0) + w[i] * v); ws.set(k, (ws.get(k) ?? 0) + w[i]); } });
    for (const [k, v] of out) out.set(k, v / (ws.get(k) || 1));
    return out;
  };
  const base = rows[0];
  return {
    ...base, key: pinned === 'all' ? '__all' : '__filtered', pinned, pot: { key: pinned, label, line: '' }, tokens: [], potBb: null,
    reach: tw, oopG: avgMap((r) => r.oopG), ipG: avgMap((r) => r.ipG), oopEvG: avgMap((r) => r.oopEvG),
    snow: avg((r) => r.snow), brk: avg((r) => r.brk), nodeEv: avg((r) => r.nodeEv),
  };
}

export function PotsReport({ params, embedded, onParams }: PotsReportProps) {
  const { navigate, href } = useRouter();
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('pots', sol);
  const res = useSolData(support === true ? sol : null, true);
  const data = res.data ?? res.prev;
  const by = p.by === 'matchup' ? 'matchup' : 'pot';
  const ag = p.ag;

  const base = useMemo(() => {
    if (!data) return null;
    const game = data.sol.game;
    try {
      return potRows(data.adapter, data.derive, (node, reach) => snowBreakAt(node, reach, game));
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e));
    }
  }, [data]);

  const model = useMemo(() => {
    if (!base || base instanceof Error || !data) return null;
    const rows: Row[] = base.map((r) => ({
      ...r,
      oopG: toGroups(r.oop.actions, r.oop.mix, ag),
      ipG: r.ip ? toGroups(r.ip.actions, r.ip.mix, ag) : null,
      oopEvG: new Map(r.oop.actions.map((a, i) => [a.key, r.oop.ev[i] ?? NaN])),
    }));
    const groups = unionGroups(base.map((r) => groupMix(r.oop.actions, r.oop.mix, ag, 'draw1').map((x) => x.group)));
    const ipGroups = unionGroups(base.filter((r) => r.ip).map((r) => groupMix((r.ip as NonNullable<PotRow['ip']>).actions, (r.ip as NonNullable<PotRow['ip']>).mix, ag, 'draw1').map((x) => x.group)));
    return { rows, groups, ipGroups, oopLabel: base[0]?.oopLabel ?? 'BB', ipLabel: base[0]?.ipLabel ?? 'LP' };
  }, [base, data, ag]);

  // unknown pot keys in `f=` are dropped (never shown raw)
  const potFilter = useMemo(() => (p.filter.pot ?? []).filter((k) => !model || model.rows.some((r) => r.pot.key === k)), [p.filter.pot, model]);
  const filterValue = useMemo(() => ({ ...p.filter, pot: potFilter }), [p.filter, potFilter]);
  const items = useMemo(() => {
    if (!model) return [] as Row[];
    if (by === 'pot') return model.rows;
    // matchup rows: pot type × (BB draw k, LP draw m)
    const out: Row[] = [];
    for (const r of model.rows) {
      const cells = attempt<ReturnType<SolData['derive']['matchup']>>(() => data?.derive.matchup(r.nodeId) ?? [], () => []);
      for (const c of cells) {
        out.push({ ...r, key: `${r.key}|${c.k}x${c.m}`, reach: r.reach != null ? r.reach * c.p : null, matchup: { k: c.k, m: c.m, p: c.p, ev: c.oopEv, bet: c.oopBet, never: c.offPath !== 'on' || c.nodeId == null } });
      }
    }
    return out;
  }, [model, by, data]);
  const passing = potFilter.length ? items.filter((r) => potFilter.includes(r.pot.key)) : items;
  const allRow = useMemo(() => aggregate(items.filter((r) => !r.matchup?.never), 'all', 'All (100%)'), [items]);
  const totalReach = items.reduce((a, r) => a + (r.reach ?? 0), 0);
  const filtReach = passing.reduce((a, r) => a + (r.reach ?? 0), 0);
  const filtRow = potFilter.length
    ? aggregate(passing.filter((r) => !r.matchup?.never), 'filtered', filteredLabel(totalReach > 0 ? filtReach / totalReach : null)) ?? emptyFiltered(allRow)
    : null;

  const showOop = p.players !== 'opp';
  const showIp = p.players !== 'hero';
  const ev = p.metric === 'ev';
  const columns = useMemo<ReportColumn<Row>[]>(() => {
    if (!model) return [];
    const cols: ReportColumn<Row>[] = [
      textCol<Row>('pot', 'Pot type', (r) => (r.matchup ? `${r.pot.label} · ${model.oopLabel} ${drawName(r.matchup.k)} × ${model.ipLabel} ${drawName(r.matchup.m)}` : r.pot.label), (r) => (
        <span className={s.section} style={{ gap: 0 }}>
          <span>{r.matchup ? `${r.pot.label} · ${model.oopLabel} ${drawName(r.matchup.k)} × ${model.ipLabel} ${drawName(r.matchup.m)}` : r.pot.label}</span>
          {r.pot.line && <span className={`${s.num} ${s.dimText}`} style={{ fontSize: 'var(--fs-xs)' }}>{r.pot.line}</span>}
        </span>
      ), { firstDir: 'asc', sortable: true }),
      numCol<Row>('potbb', 'Pot', (r) => r.potBb, (v) => (v == null ? '—' : `${v}bb`), { hideXs: true, firstDir: 'asc' }),
      pctCol<Row>('reach', 'Reach', (r) => r.reach, { hl: false, dp: 1 }),
    ];
    if (by === 'matchup') {
      cols.push(
        pctCol<Row>('joint', 'Matchup | pot', (r) => r.matchup?.p ?? null, { never: (r) => !!r.matchup?.never }),
        evCol<Row>('mev', `${model.oopLabel} node EV`, (r) => (r.matchup?.never ? null : r.matchup?.ev ?? null)),
        pctCol<Row>('bet', `${model.oopLabel} bet %`, (r) => (r.matchup?.never ? null : r.matchup?.bet ?? null), { never: (r) => !!r.matchup?.never }),
      );
      return cols;
    }
    if (showOop) {
      if (ev) cols.push(...model.groups.map((g) => evCol<Row>(`ev:${g.key}`, `${model.oopLabel} EV ${g.label}`, (r) => { const v = r.oopEvG.get(g.key); return v != null && Number.isFinite(v) ? v : null; }, { header: `EV ${g.short}` })));
      else cols.push(...mixCols<Row>(model.groups, (r) => (noRows(r) ? null : r.oopG), { prefix: 'oop' }));
    }
    if (showIp && !ev) {
      cols.push(...mixCols<Row>(model.ipGroups, (r) => r.ipG, { prefix: 'ip' }).map((c) => ({ ...c, title: `${model.ipLabel} ${c.title}`, header: <span>{model.ipLabel} {c.header}</span> })));
    }
    if (showOop) cols.push(barCol<Row>('bar', `${model.oopLabel} mix`, model.groups, (r) => (noRows(r) ? null : r.oopG)));
    cols.push(
      pctCol<Row>('snow', 'Snow', (r) => r.snow, { hideXs: true }),
      pctCol<Row>('break', 'Break', (r) => r.brk, { hideXs: true }),
      evCol<Row>('ev', `${model.oopLabel} EV`, (r) => r.nodeEv),
    );
    return cols;
  }, [model, by, showOop, showIp, ev]);

  const rows = useMemo(() => [allRow, filtRow, ...passing].filter((r): r is Row => r != null), [allRow, filtRow, passing]);
  const defaultExpanded = useMemo(() => (model ? [...model.rows].sort((a, b) => (b.reach ?? 0) - (a.reach ?? 0))[0]?.key ?? null : null), [model]);
  const expanded = p.expanded === 'none' ? null : p.expanded ?? defaultExpanded;
  const selected = items.find((r) => r.key === expanded) ?? null;

  const grid = (r: Row) => data && (
    <div className={s.section}>
      <strong>Draw matchup · {r.pot.label}</strong>
      <DrawMatchupGrid adapter={data.adapter} derive={data.derive} oopDrawNodeId={r.nodeId} onOpen={(tokens) => navigate(studyRoute(data.sol, tokens))} />
    </div>
  );

  const chartData: BarDatum[] = useMemo(() => {
    if (!model) return [];
    const out: BarDatum[] = [];
    for (const r of passing) {
      if (r.matchup) continue;
      if (showOop) out.push({ key: r.key, label: `${r.pot.label} · ${model.oopLabel}`, segments: model.groups.map((g) => ({ group: g, value: r.oopG.get(g.key) ?? 0 })), value: fmtPct(r.reach) });
      if (showIp && r.ipG) out.push({ key: showOop ? `${r.key}#ip` : r.key, label: `${r.pot.label} · ${model.ipLabel}`, segments: model.ipGroups.map((g) => ({ group: g, value: r.ipG?.get(g.key) ?? 0 })), dim: showOop, value: showOop ? '' : fmtPct(r.reach) });
    }
    return out;
  }, [model, passing, showOop, showIp]);

  const title = sol ? solutionTitle(sol) : '';
  const csv = () => toCsv(columns.filter((c) => c.key !== 'bar'), rows);
  const overall = allRow && model && (
    <StatList items={[
      { label: 'Pot types', value: String(model.rows.length) },
      { label: 'Reach covered', value: fmtPct(totalReach) },
      ...model.groups.map((g) => ({ label: `${model.oopLabel} ${g.label}`, value: fmtPct(allRow.oopG.get(g.key) ?? 0) })),
      { label: 'Snow / Break', value: `${fmtPct(allRow.snow)} / ${fmtPct(allRow.brk)}` },
    ]} />
  );

  return (
    <ReportFrame
      kind="pots" embedded={embedded} subtitle={title}
      metric={p.metric === 'eq' ? 's' : p.metric}
      metricsEnabled={{ s: true, ev: true, eq: 'Equity is not part of the Draw report: open the spot in Study for card-model equity' }}
      players={p.players} playerLabels={{ hero: `${model?.oopLabel ?? 'BB'} (OOP)`, opp: `${model?.ipLabel ?? 'LP'} (IP)` }}
      actions={ag} groupBy={by} groupOptions={[{ value: 'pot', label: 'Pot type' }, { value: 'matchup', label: 'Matchup' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined}
      allRow={overall} filteredRow={filtRow && <p className={s.muted}>{filtRow.pot.label}</p>}
      onChange={(c) => set({ metric: c.metric, players: c.players, ag: c.actions === 'graph' ? 'all' : c.actions, by: c.groupBy, hl: c.highlight, view: c.view, sort: c.sort })}
      filters={model ? { dims: [{ key: 'pot', label: 'Pot type', options: model.rows.map((r) => ({ value: r.pot.key, label: `${r.pot.label} (${r.pot.line})` })) }], value: filterValue, onChange: (f) => set({ filter: f }) } : undefined}
      csv={model ? csv : undefined} csvName={`mixwiz-draw-report-${sol.game}-${sol.fmt}-${sol.depth}`}
      selected={selected && data && (
        <div className={s.section}>
          <strong>{selected.pot.label}</strong>
          <StatList items={[{ label: 'Line', value: selected.pot.line }, { label: 'Pot', value: selected.potBb == null ? '—' : `${selected.potBb}bb` }, { label: 'Reach', value: fmtPct(selected.reach) }, { label: `${selected.oopLabel} EV`, value: fmtSigned(selected.nodeEv, 2, ' bb') }]} />
          <RowLinks sol={data.sol} tokens={selected.tokens} name={`${selected.pot.label} · BB draw`} />
        </div>
      )}
      captions={<>
        <p>Reach = probability that a hand takes this preflop line (both players’ class priors × their strategies). LP’s draw is averaged over the BB’s draw count, weighted by the BB’s mix.</p>
        <p>Snow = draws and trash that stand pat; Break = made hands that draw (shares of the BB’s range at the node). EV = net bb for the BB from the start of the hand (BB fold = −1.0 cash, −2.5 MTT).</p>
      </>}
      testId="report-pots"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open the 2-7 Cash 100 full tree', run: () => set({ a: DEFAULT_SOL }) }} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {() => base instanceof Error ? <Unsupported reason={`The draw nodes could not be scanned: ${base.message}`} /> : model && (
            p.view === 'chart' ? (
              <>
                <BarChart ariaLabel="Draw mix by pot type" data={chartData} legend={uniq([...(showOop ? model.groups : []), ...(showIp ? model.ipGroups : [])])} selected={selected?.key ?? null} onSelect={(k) => set({ expanded: k.replace(/#ip$/, '') })} />
                {selected && <div style={{ marginTop: 'var(--sp-6)' }}>{grid(selected)}</div>}
              </>
            ) : (
              <ReportTable<Row>
                testId="pots-table" caption="Draw report by pot type"
                columns={columns} rows={rows} sort={p.sort ?? { key: 'potbb', dir: 'asc' }} onSort={(x) => set({ sort: x })} highlight={p.hl}
                selectedKey={expanded} onSelect={(r) => { if (!r.pinned && !r.matchup) set({ expanded: expanded === r.key ? 'none' : r.key }); }}
                expanded={by === 'pot' ? expanded : null} renderExpanded={(r) => grid(r)}
                dimRow={(r) => !!r.matchup?.never}
                itemsEmpty={potFilter.length > 0 && passing.length === 0 ? <span>No pot types match the filters. <button type="button" className={s.linkBtn} onClick={() => set({ filter: { ...p.filter, pot: [] } })}>Clear filters</button></span> : undefined}
                rowActions={(r) => (r.pinned || !data ? null : (
                  <span className={s.rowActions}>
                    {!r.matchup && <a className={s.linkBtn} href={href({ area: 'reports', kind: 'pots', params: { ...params, x: r.key } })} onClick={(e) => { e.preventDefault(); e.stopPropagation(); set({ expanded: expanded === r.key ? 'none' : r.key }); }} aria-expanded={expanded === r.key}>Matchups {expanded === r.key ? '▾' : '▸'}</a>}
                    <RowLinks sol={data.sol} tokens={r.tokens} name={`${r.pot.label} · BB draw`} />
                  </span>
                ))}
              />
            )
          )}
        </SolGate>
      )}
    </ReportFrame>
  );
}

const noRows = (r: Row) => r.key === '__filtered' && r.reach === 0;

/** Pinned "Filtered (0% of reach)" row when no row passes the filters. */
function emptyFiltered(all: Row | null): Row | null {
  if (!all) return null;
  return { ...all, key: '__filtered', pinned: 'filtered', pot: { key: 'filtered', label: filteredLabel(0), line: '' }, reach: 0, oopG: new Map(), ipG: null, oopEvG: new Map(), snow: null, brk: null, nodeEv: null };
}

function uniq(gs: readonly ActionGroup[]): ActionGroup[] {
  const seen = new Set<string>();
  return gs.filter((g) => (seen.has(g.key) ? false : (seen.add(g.key), true)));
}
