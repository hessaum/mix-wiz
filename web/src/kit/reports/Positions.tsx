// Positions report (`positions`, §2.7; multiway, every game): rows = positions in table order; Open %, Fold % and
// the size mix FROM THE SHIPPED TREE (all-fold line, prior-weighted), dominant size, ε per seat (§5.1 wording via
// CertificateBadge); the opener × responder matrix of 3-bet / call / fold from the flat `vs_open` tables (positions
// order); the vs-3-bet table for the BB as 3-bettor only (data limit stated). For game = deuce only, a collapsed
// "Open-size research sweep" panel shows `open_sizing.json` (a separate 2-7 solve, never this solution). Owner: WP7.
import { useMemo, useState } from 'react';
import type { Certificate, SolutionId } from '@contracts';
import { usePrefs } from '@app';
import { loadOpenSizing, loadSixMax, mwFlat, useResource, type MwFlatView, type OpenSizing } from '@data';
import { solutionTitle } from '@domain';
import { actionFill } from '@ds';
import { CertificateBadge, EstimateTag } from '@kit/honest';
import { BarChart, StatList, type BarDatum } from './charts.tsx';
import { barCol, mixCols, pctCol, textCol } from './columns.tsx';
import { RowLinks, useReportParams } from './links.tsx';
import { fmtPct, groupMix, unionGroups } from './lib/actions.ts';
import { kindSupport } from './lib/params.ts';
import { openSizingKey, positionsFromTree, vs3betRows, vsOpenMatrix, type DefendCell, type PositionRow } from './lib/positions.ts';
import { toCsv } from './lib/table.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate, Unsupported } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData } from './useSolData.ts';
import s from './Report.module.css';

export interface PositionsReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

const DEFAULT_SOL: SolutionId = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 };

interface Row extends PositionRow { pinned?: 'all' | 'filtered'; g: Map<string, number> | null; cert: Certificate | null }

interface FlatData { flat: MwFlatView; positions: string[]; weights: Record<string, number>; note: string }

export function PositionsReport({ params, embedded, onParams }: PositionsReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const sol = p.a ?? DEFAULT_SOL;
  const support = kindSupport('positions', sol);
  const res = useSolData(support === true ? sol : null);
  const data = res.data ?? res.prev;
  const spotKey = `${sol.game}_${sol.seats ?? 6}max_${sol.fmt}_${sol.depth}bb`;
  const flatRes = useResource<FlatData>(support === true ? `flat:${spotKey}` : null, async (signal) => {
    const f = (await loadSixMax(spotKey, { signal })).data;
    return { flat: mwFlat(f), positions: f.positions, weights: f.class_weights, note: f.note };
  });
  const flat = flatRes.data ?? flatRes.prev;
  const ag = p.ag;
  const by = p.by === 'opener' ? 'opener' : 'position';

  const model = useMemo(() => {
    if (!data) return null;
    const pos = positionsFromTree(data.adapter);
    const certs = data.adapter.certificates;
    const rows: Row[] = pos.map((r) => ({
      ...r,
      g: r.nodeId ? new Map(groupMix(r.actions, r.mix, ag, 'pre').map((x) => [x.group.key, x.value])) : null,
      cert: certs.find((c) => c.scope === 'seat' && (c.label === `ε ${r.pos}` || c.id.endsWith(`:${r.pos}`) || c.id.endsWith(`.${r.seat}`))) ?? null,
    }));
    const groups = unionGroups(pos.filter((r) => r.nodeId).map((r) => groupMix(r.actions, r.mix, ag, 'pre').map((x) => x.group)));
    const meanRow = (members: Row[], key: string, pinned: 'all' | 'filtered', label: string): Row => {
      const live = members.filter((r) => r.nodeId);
      const mean = (get: (r: Row) => number | null) => { const v = live.map(get).filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
      const g = new Map<string, number>();
      if (live.length) for (const gr of groups) g.set(gr.key, mean((r) => r.g?.get(gr.key) ?? 0) ?? 0);
      return { ...rows[0], key, pinned, pos: label, nodeId: null, path: [], open: mean((r) => r.open), limp: mean((r) => r.limp), fold: mean((r) => r.fold), g: live.length ? g : null, dominant: null, cert: null, status: 'node', sizes: [] };
    };
    const all = meanRow(rows, '__all', 'all', 'All positions (mean)');
    return { rows, groups, all, certs, meanRow };
  }, [data, ag]);

  // unknown positions in `f=` are dropped
  const posFilter = (p.filter.pos ?? []).filter((x) => !model || model.rows.some((r) => r.pos === x));
  const items = model ? (posFilter.length ? model.rows.filter((r) => posFilter.includes(r.pos)) : model.rows) : [];
  const filtRow = model && posFilter.length ? model.meanRow(items, '__filtered', 'filtered', `Filtered (${items.length} of ${model.rows.length} positions, mean)`) : null;
  const columns = useMemo<ReportColumn<Row>[]>(() => {
    if (!model) return [];
    return [
      { ...textCol<Row>('pos', 'Position', (r) => r.pos, (r) => <strong>{r.pos}</strong>), num: (r) => (r.pinned ? null : r.seat), firstDir: 'asc' },
      pctCol<Row>('open', 'Open', (r) => r.open, { never: (r) => !r.nodeId && !r.pinned }),
      // the SB complete (contract C): shown only when some first-in node offers a limp
      ...(model.rows.some((r) => r.actions.some((a) => a.key === 'limp')) ? [pctCol<Row>('limp', 'Limp', (r) => r.limp, { never: (r) => !r.nodeId && !r.pinned })] : []),
      pctCol<Row>('fold', 'Fold', (r) => r.fold, { never: (r) => !r.nodeId && !r.pinned }),
      ...mixCols<Row>(model.groups.filter((g) => g.family !== 'fold'), (r) => r.g),
      barCol<Row>('bar', 'Mix', model.groups, (r) => r.g),
      textCol<Row>('dom', 'Dominant size', (r) => r.dominant ?? '', (r) => (r.nodeId ? r.dominant ?? '—' : <span className={s.dimText}>{r.pinned ? '' : r.reason}</span>), { hideXs: true }),
      { ...textCol<Row>('eps', 'ε (seat)', (r) => r.cert?.value ?? '', (r) => (r.cert ? <CertificateBadge cert={r.cert} compact /> : <span className={s.dimText}>{r.pinned ? '' : '—'}</span>), { hideXs: true }), num: (r) => { const v = Number.parseFloat(String(r.cert?.value ?? '').replace(/[^0-9.eE+-]/g, '')); return Number.isFinite(v) ? v : null; } },
    ];
  }, [model]);
  const rows = model ? [model.all, ...(filtRow ? [filtRow] : []), ...items] : [];
  const selected = model?.rows.find((r) => r.key === p.expanded) ?? null;

  const chart: BarDatum[] = model ? items.filter((r) => r.g).map((r) => ({ key: r.key, label: r.pos, segments: model.groups.map((g) => ({ group: g, value: r.g?.get(g.key) ?? 0 })), value: `open ${fmtPct(r.open)}` })) : [];

  const matrix = useMemo(() => {
    if (!flat) return null;
    const prior = (k: string) => flat.weights[k] ?? 0;
    return {
      vsOpen: vsOpenMatrix(flat.flat.vsOpen, flat.positions, prior),
      vs3: vs3betRows(flat.flat.vs3bet, flat.flat.rfi, flat.positions, prior),
    };
  }, [flat]);

  const mcBr = model?.certs.find((c) => c.scope === 'solution' && /best-response/i.test(c.label)) ?? null;
  return (
    <ReportFrame
      kind="positions" embedded={embedded} subtitle={solutionTitle(sol)}
      metric="s" metricsEnabled={{ s: true, ev: 'No per-class EV in multiway solutions (preflop MCCFR stores strategies only)', eq: 'Multiway equity is an all-in draw-equity leaf; no per-node equity ships' }}
      players="hero" actions={ag} groupBy={by} groupOptions={[{ value: 'position', label: 'Position' }, { value: 'opener', label: 'Opener' }]}
      highlight={p.hl} view={p.view} sort={p.sort ?? undefined}
      allRow={model && <StatList items={[{ label: 'Positions', value: String(model.rows.length) }, { label: 'Mean open', value: fmtPct(model.all.open) }, ...(mcBr ? [{ label: 'Real-game ε', value: <CertificateBadge cert={mcBr} compact /> }] : [])]} />}
      onChange={(c) => set({ metric: c.metric, ag: c.actions === 'graph' ? 'all' : c.actions, by: c.groupBy, hl: c.highlight, view: c.view, sort: c.sort })}
      hide={{ players: true }}
      filters={model ? { dims: [{ key: 'pos', label: 'Position', options: model.rows.map((r) => ({ value: r.pos, label: r.pos })) }], value: { ...p.filter, pos: posFilter }, onChange: (f) => set({ filter: f }) } : undefined}
      filteredRow={filtRow && <StatList items={[{ label: filtRow.pos, value: '' }, { label: 'Mean open', value: fmtPct(filtRow.open) }]} />}
      csv={model ? () => toCsv(columns.filter((c) => c.key !== 'bar' && c.key !== 'eps'), rows) : undefined}
      csvName={`mixwiz-positions-${spotKey}`}
      selected={selected && data && (
        <div className={s.section}>
          <strong>{selected.pos} first in</strong>
          <StatList items={[{ label: 'Open', value: fmtPct(selected.open) }, ...(selected.actions.some((a) => a.key === 'limp') ? [{ label: 'Limp', value: fmtPct(selected.limp) }] : []), { label: 'Fold', value: fmtPct(selected.fold) }, ...selected.sizes.map((x) => ({ label: x.label, value: fmtPct(x.freq) }))]} />
          {selected.nodeId && <RowLinks sol={data.sol} tokens={data.adapter.tokensOf(selected.path)} name={`${selected.pos} RFI`} />}
        </div>
      )}
      captions={<>
        <p>Open and fold rates and the size mix come from the solution’s own tree: the first node of each position on the all-fold line, weighted by the class priors (fallback and impossible rows excluded).{model?.rows.some((r) => r.actions.some((a) => a.key === 'limp')) ? ' This solve lets the small blind limp (complete) when folded to: open + limp + fold = 100%.' : ''}</p>
        <p>Flat tables merge open sizes and are display-purified (&lt; 0.1% removed); tree strategies are shown raw, as solved (no cell below 0.1% exists today).</p>
        <p>ε per seat: how much that seat could gain (bb/hand) by best-responding to the other seats’ fixed strategies (Monte Carlo); the solution’s real-game exploitability is the maximum over seats.</p>
      </>}
      testId="report-positions"
    >
      {support !== true ? <Unsupported reason={support} action={{ label: 'Open 2-7 6-max Cash 100', run: () => set({ a: DEFAULT_SOL }) }} /> : (
        <SolGate res={res} sol={sol} onSnap={(x) => set({ a: x })}>
          {() => model && (
            <div className={s.section} style={{ gap: 'var(--sp-7)' }}>
              {by === 'opener' ? (
                <DefendMatrixView matrix={matrix?.vsOpen ?? null} loading={!flat} title="Opener × responder (flat vs-open tables)" />
              ) : p.view === 'chart' ? (
                <BarChart ariaLabel="Open mix by position" data={chart} legend={model.groups} selected={selected?.key ?? null} onSelect={(k) => set({ expanded: k })} />
              ) : (
                <ReportTable<Row>
                  testId="positions-table" caption="Positions: open, fold and size mix from the tree"
                  columns={columns} rows={rows} sort={p.sort} onSort={(x) => set({ sort: x })} highlight={p.hl}
                  selectedKey={selected?.key ?? null} onSelect={(r) => { if (!r.pinned) set({ expanded: r.key }); }}
                  dimRow={(r) => !r.nodeId && !r.pinned}
                  rowActions={(r) => (r.nodeId && data ? <RowLinks sol={data.sol} tokens={data.adapter.tokensOf(r.path)} name={`${r.pos} RFI`} /> : null)}
                />
              )}
              {by !== 'opener' && <DefendMatrixView matrix={matrix?.vsOpen ?? null} loading={!flat} title="Opener × responder (flat vs-open tables)" />}
              <section className={s.section}>
                <h3 className={s.sectionTitle}>Facing a 3-bet (BB as 3-bettor)</h3>
                <p className={s.sectionNote}>The flat tables hold the big blind as 3-bettor only (keys *_v_BB); 3-bets by other seats exist only in the tree (Study › multiway line). Opener ranges are weighted by their open rate.</p>
                {matrix ? (
                  <table className={`${s.table} ${s.matrix}`} style={{ maxWidth: 620 }}>
                    <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Opener vs BB 3-bet</th><th scope="col">4-bet</th><th scope="col">Call</th><th scope="col">Fold</th><th scope="col">Verdict</th></tr></thead>
                    <tbody>
                      {matrix.vs3.map((r) => (
                        <tr key={r.opener}>
                          <th scope="row" style={{ textAlign: 'left' }}>{r.opener}</th>
                          <td className={s.num}>{fmtPct(r.cell.threeBet)}</td><td className={s.num}>{fmtPct(r.cell.call)}</td><td className={s.num}>{fmtPct(r.cell.fold)}</td>
                          <td>{r.cell.verdict === '3-bet' ? '4-bet' : r.cell.verdict}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className={s.muted}>Loading flat tables…</p>}
              </section>
              {sol.game === 'deuce' && <ResearchPanel sol={sol} />}
            </div>
          )}
        </SolGate>
      )}
    </ReportFrame>
  );
}

function DefendMatrixView({ matrix, loading, title }: { matrix: ReturnType<typeof vsOpenMatrix> | null; loading: boolean; title: string }) {
  const { prefs } = usePrefs();
  if (loading || !matrix) return <p className={s.muted}>Loading flat tables…</p>;
  const fill = (c: DefendCell) => actionFill(c.verdict === 'fold' ? { family: 'fold', level: 0 } : c.verdict === 'call' ? { family: 'passive', level: 0, key: 'call' } : { family: 'aggressive', level: 4 }, prefs.theme);
  return (
    <section className={s.section} data-test="vs-open-matrix">
      <h3 className={s.sectionTitle}>{title}</h3>
      <p className={s.sectionNote}>Rows: opener; columns: responder (positions order). Each cell: 3-bet / call / fold of the responder’s whole range (prior-weighted; the responder has not acted yet). The tint is the defend verdict.</p>
      <div className={s.tableWrap}>
        <table className={`${s.table} ${s.matrix}`}>
          <thead><tr><th scope="col" className={s.stickyCol} style={{ textAlign: 'left' }}>Opener ↓ · responder →</th>{matrix.heroes.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {matrix.openers.map((o) => (
              <tr key={o}>
                <th scope="row" className={s.stickyCol} style={{ textAlign: 'left' }}>{o}</th>
                {matrix.heroes.map((h) => {
                  const c = matrix.cells[`${o}_v_${h}`];
                  if (!c) return <td key={h} className={s.dimText}>—</td>;
                  const f = fill(c);
                  return (
                    <td key={h} title={`${h} vs ${o} open: 3-bet ${fmtPct(c.threeBet)} · call ${fmtPct(c.call)} · fold ${fmtPct(c.fold)}`}>
                      <span className={s.heat} style={{ background: `color-mix(in srgb, ${f.color} 28%, transparent)` }}>
                        <span className={s.num}>{Math.round(c.threeBet * 100)} / {Math.round(c.call * 100)} / {Math.round(c.fold * 100)}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={s.sectionNote}>Cell format: 3-bet % / call % / fold %.</p>
    </section>
  );
}

const SEAT_ORDER = ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];

function ResearchPanel({ sol }: { sol: SolutionId }) {
  const [opened, setOpened] = useState(false);
  const res = useResource<OpenSizing>(opened ? 'open_sizing' : null, (signal) => loadOpenSizing({ signal }).then((l) => l.data));
  const key = openSizingKey(sol.fmt, sol.seats ?? 6, sol.depth);
  const entry = res.data?.[key] ?? null;
  return (
    <details className={s.details} data-test="research-panel" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setOpened(true); }}>
      <summary>
        <span aria-hidden>▸</span> Open-size research sweep (separate 2-7 solve used to choose the deployed sizes; not this solution)
      </summary>
      <div className={s.detailsBody}>
        <div className={s.inlineRow}><EstimateTag kind="est" detail="A separate 2-7 research sweep with its own solves and seeds; it is not the shipped solution's sizing" /><span className={s.muted}>Key {key}</span></div>
        {!opened ? null : res.status === 'loading' && !res.data ? <p className={s.muted}>Loading open_sizing.json…</p>
          : res.status === 'error' || res.status === 'missing' ? <p className={s.muted}>The research sweep file is not available.</p>
            : !entry ? <p className={s.muted}>The research sweep has no entry for {key}.</p>
              : (
                <table className={s.table} style={{ maxWidth: 640 }}>
                  <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Position</th><th scope="col">Open</th><th scope="col">Fold</th><th scope="col" style={{ textAlign: 'left' }}>Size mix</th><th scope="col" style={{ textAlign: 'left' }}>Dominant</th></tr></thead>
                  <tbody>
                    {Object.entries(entry).sort(([a], [b]) => SEAT_ORDER.indexOf(a) - SEAT_ORDER.indexOf(b)).map(([pos, v]) => (
                      <tr key={pos}>
                        <th scope="row" style={{ textAlign: 'left' }}>{pos}</th>
                        <td className={s.num} style={{ textAlign: 'right' }}>{fmtPct(v.open_pct > 1 ? v.open_pct / 100 : v.open_pct)}</td>
                        <td className={s.num} style={{ textAlign: 'right' }}>{fmtPct(v.fold_pct > 1 ? v.fold_pct / 100 : v.fold_pct)}</td>
                        <td>{v.mix.map((m) => `${m.size} ${fmtPct(m.freq > 1 ? m.freq / 100 : m.freq)}`).join(' · ')}</td>
                        <td>{v.dominant}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
      </div>
    </details>
  );
}
