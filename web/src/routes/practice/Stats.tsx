// Practice stats `#/practice/stats` (SPEC §2.9.7): filters (date, drill, family, game, grading kind, session); the
// KPI tiles as Draw decisions | Bet decisions side by side; breakdowns by street, decision type, seat, opponent draw
// and game; class × decision-type heatmap (score or EV loss); trend line per session; per-drill sparklines.
import { useMemo, useState } from 'react';
import type { GameSlug } from '@contracts';
import { useRouter } from '@app';
import { GAMES, FAMILY_LABEL, fmtMinus, type Kpis } from '@domain';
import { Button, EmptyState, HeatCell, IconButton, LineChart, Segmented, Select, Skeleton, SparkLine, StatTile, Toggle } from '@ds';
import { breakdown, DIM_LABEL, filterRows, heat, kpisOf, split, STATS_FILTER_DEFAULT, trend, type Dim, type StatsFilter } from './statsModel.ts';
import { useHands, useSessions } from './shared.ts';
import { plural } from '@kit/practice';
import s from './practice.module.css';

const ALL = '__all';
// Every figure goes through the shared signed formatter (U+2212 minus, never "−0"), like the Practice KPI rail.
const fmtPct = (v: number | null) => (v == null ? '–' : `${fmtMinus(v * 100, 1)}%`);
const fmtN = (v: number | null, d = 1) => fmtMinus(v, d);
const fmtUnit = (v: number | null, d: number, unit: string) => (v == null ? '–' : `${fmtMinus(v, d)}${unit}`);

function KpiPair({ label, draw, bet, tooltip }: { label: string; draw: string; bet: string; tooltip?: string }) {
  return (
    <div className={s.kpiPair} title={tooltip}>
      <div className={s.kpiLabel}>{label}</div>
      <div className={s.kpiVals}>
        <div><span className={s.kpiSide}>Draw</span><span className={s.kpiVal}>{draw}</span></div>
        <div><span className={s.kpiSide}>Bet</span><span className={s.kpiVal}>{bet}</span></div>
      </div>
    </div>
  );
}

function BreakdownTable({ rows, dim }: { rows: ReturnType<typeof breakdown>; dim: Dim }) {
  if (!rows.length) return <p className={s.dim}>No data.</p>;
  return (
    <table className={s.miniTable}>
      <thead><tr><th>{DIM_LABEL[dim]}</th><th>n</th><th>Score</th><th>Freq diff</th><th>EV loss bb/100</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.key}><td>{r.key}</td><td className={s.mono}>{r.n}</td><td className={s.mono}>{fmtN(r.k.score)}</td><td className={s.mono}>{fmtPct(r.k.avgFreqDiff)}</td><td className={s.mono}>{fmtN(r.k.evLossPer100)}</td></tr>
      ))}</tbody>
    </table>
  );
}

export default function Stats() {
  const { navigate } = useRouter();
  const { hands, loading } = useHands({ source: 'practice', limit: 5000 });
  const { sessions } = useSessions(1000);
  const [f, setF] = useState<StatsFilter>(STATS_FILTER_DEFAULT);
  const [dim, setDim] = useState<Dim>('street');
  const [heatMetric, setHeatMetric] = useState<'score' | 'loss'>('score');
  const [now] = useState(() => Date.now());
  const rows = useMemo(() => filterRows(hands, sessions, f, now), [hands, sessions, f, now]);
  const all = useMemo(() => kpisOf(rows), [rows]);
  const sp = useMemo(() => split(rows), [rows]);
  const br = useMemo(() => breakdown(rows, dim), [rows, dim]);
  const hm = useMemo(() => heat(rows), [rows]);
  const tr = useMemo(() => trend(rows), [rows]);
  const drills = useMemo(() => {
    const m = new Map<string, { name: string; scores: number[] }>();
    for (const x of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
      const e = m.get(x.drill.id) ?? { name: x.drill.name, scores: [] };
      if (x.graded.ev + x.graded.freq > 0) e.scores.push(x.scoreSum / (x.graded.ev + x.graded.freq));
      m.set(x.drill.id, e);
    }
    return [...m].map(([id, e]) => ({ id, ...e }));
  }, [sessions]);
  const set = (p: Partial<StatsFilter>) => setF((x) => ({ ...x, ...p }));
  const tile = (k: Kpis, pick: (k: Kpis) => string) => pick(k);

  return (
    <div className={s.page}>
      <header className={s.homeTop}>
        <IconButton icon="chevron-left" size="sm" label="Practice home" onClick={() => navigate({ area: 'practice', page: 'home' })} />
        <h1 className={s.h1}>Practice stats</h1>
        <span className={s.spacer} />
        <Button onClick={() => navigate({ area: 'practice', page: 'sessions' })}>Sessions</Button>
      </header>
      <div className={s.filters} role="group" aria-label="Filters">
        <Select ariaLabel="Date" value={f.days == null ? ALL : String(f.days)} options={[{ value: ALL, label: 'All time' }, { value: '1', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} onChange={(v) => set({ days: v === ALL ? null : Number(v) })} />
        <Select ariaLabel="Drill" value={f.drill ?? ALL} options={[{ value: ALL, label: 'All drills' }, ...drills.map((d) => ({ value: d.id, label: d.name }))]} onChange={(v) => set({ drill: v === ALL ? null : v })} />
        <Select ariaLabel="Family" value={f.family ?? ALL} options={[{ value: ALL, label: 'All formats' }, ...Object.entries(FAMILY_LABEL).map(([k, l]) => ({ value: k, label: l }))]} onChange={(v) => set({ family: v === ALL ? null : v })} />
        <Select ariaLabel="Game" value={f.game ?? ALL} options={[{ value: ALL, label: 'All games' }, ...GAMES.map((g) => ({ value: g.slug, label: g.label }))]} onChange={(v) => set({ game: v === ALL ? null : (v as GameSlug) })} />
        <Select ariaLabel="Grading" value={f.grading ?? ALL} options={[{ value: ALL, label: 'Any grading' }, { value: 'ev', label: 'EV-graded' }, { value: 'freq', label: 'Frequency-graded' }]} onChange={(v) => set({ grading: v === ALL ? null : (v as 'ev' | 'freq') })} />
        <Select ariaLabel="Session" value={f.session ?? ALL} options={[{ value: ALL, label: 'All sessions' }, ...sessions.slice(0, 50).map((x) => ({ value: x.id, label: `${x.drill.name} · ${new Date(x.startedAt).toLocaleDateString('en')}` }))]} onChange={(v) => set({ session: v === ALL ? null : v })} />
        <Toggle label="Include hinted" checked={f.includeHinted} onChange={(v) => set({ includeHinted: v })} />
      </div>
      {loading ? <Skeleton shape="table" rows={6} /> : rows.length === 0 ? (
        <EmptyState icon="chart" title="No practice decisions match" body="Play a drill, or widen the filters." action={{ label: 'Practice home', run: () => navigate({ area: 'practice', page: 'home' }) }} />
      ) : (
        <>
          <section className={s.section} aria-label="Overview">
            <div className={s.overview}>
              <StatTile label="Score" value={fmtN(all.score)} sub={`${all.graded} graded · ${all.unscored} unscored`} />
              <StatTile label="Avg freq diff" value={fmtPct(all.avgFreqDiff)} />
              <StatTile label="EV loss bb/100 dec" value={fmtN(all.evLossPer100)} tooltip={`EV-graded decisions only: ${all.gradedEv}`} />
              <StatTile label="Mistakes /100" value={fmtN(all.mistakesPer100)} />
            </div>
          </section>
          <section className={s.section} aria-labelledby="split-h">
            <div className={s.sectionHead}><h2 id="split-h" className={s.h2}>Draw decisions | Bet decisions</h2></div>
            <div className={s.kpiGrid}>
              <KpiPair label="Score" draw={tile(sp.draw, (k) => fmtN(k.score))} bet={tile(sp.bet, (k) => fmtN(k.score))} />
              <KpiPair label="Avg freq diff" draw={fmtPct(sp.draw.avgFreqDiff)} bet={fmtPct(sp.bet.avgFreqDiff)} />
              <KpiPair label="EV loss bb/100 dec" draw={fmtN(sp.draw.evLossPer100)} bet={fmtN(sp.bet.evLossPer100)} tooltip="EV-graded decisions only" />
              <KpiPair label="EV loss % pot" draw={fmtUnit(sp.draw.evLossPctPot, 1, '%')} bet={fmtUnit(sp.bet.evLossPctPot, 1, '%')} />
              <KpiPair label="Loss / mistake" draw={fmtUnit(sp.draw.avgLossPerMistake, 2, ' bb')} bet={fmtUnit(sp.bet.avgLossPerMistake, 2, ' bb')} />
              <KpiPair label="Mistakes /100" draw={fmtN(sp.draw.mistakesPer100)} bet={fmtN(sp.bet.mistakesPer100)} />
              <KpiPair label="Decisions" draw={String(sp.draw.graded)} bet={String(sp.bet.graded)} />
            </div>
          </section>
          <section className={s.section} aria-labelledby="bd-h">
            <div className={s.sectionHead}>
              <h2 id="bd-h" className={s.h2}>Results by</h2>
              <Segmented ariaLabel="Group results by" size="sm" value={dim} onChange={(v) => setDim(v as Dim)} options={(Object.keys(DIM_LABEL) as Dim[]).map((d) => ({ value: d, label: DIM_LABEL[d] }))} />
            </div>
            <BreakdownTable rows={br} dim={dim} />
          </section>
          <section className={s.section} aria-labelledby="heat-h">
            <div className={s.sectionHead}>
              <h2 id="heat-h" className={s.h2}>Class × decision type</h2>
              <Segmented ariaLabel="Heat colour" size="sm" value={heatMetric} onChange={(v) => setHeatMetric(v as 'score' | 'loss')} options={[{ value: 'score', label: 'Score' }, { value: 'loss', label: 'Avg EV loss' }]} />
            </div>
            <table className={s.miniTable}>
              <thead><tr><th>Class</th><th>Draw</th><th>Bet</th></tr></thead>
              <tbody>{hm.classes.slice(0, 24).map((c) => (
                <tr key={c}>
                  <td>{hm.labels[c] ?? c}</td>
                  {(['draw', 'bet'] as const).map((t) => {
                    const e = hm.cells[c][t];
                    return (
                      <td key={t} title={`${e.n} decisions`}>
                        {heatMetric === 'score'
                          ? <HeatCell value={e.score} scale="div" domain={[-100, 100]} format={(v) => fmtMinus(v, 0)} />
                          : <HeatCell value={e.loss == null ? null : -e.loss} scale="div" domain={[-1, 1]} format={(v) => fmtMinus(-v, 2)} />}
                      </td>
                    );
                  })}
                </tr>
              ))}</tbody>
            </table>
          </section>
          <section className={s.section} aria-labelledby="trend-h">
            <div className={s.sectionHead}><h2 id="trend-h" className={s.h2}>Trend per session</h2></div>
            {tr.length >= 2
              ? <div className={s.chart}><LineChart series={[{ key: 'score', label: 'Score', color: 'var(--brand)', points: tr.map((p) => ({ x: p.x, y: p.y })) }]} xLabel="Session" yLabel="Score" yDomain={[-100, 100]} xTicks={tr.map((p) => p.x)} format={(y) => fmtMinus(y, 0)} /></div>
              : <p className={s.dim}>Two or more sessions draw a trend.</p>}
          </section>
          <section className={s.section} aria-labelledby="perdrill-h">
            <div className={s.sectionHead}><h2 id="perdrill-h" className={s.h2}>Per drill</h2></div>
            <ul className={s.drillList}>
              {drills.map((d) => (
                <li key={d.id} className={s.sessionRow}>
                  <span className={s.sessionName}>{d.name}</span>
                  <SparkLine points={d.scores.slice(-20)} width={120} height={22} />
                  <span className={s.dim}>{plural(d.scores.length, 'session')}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
