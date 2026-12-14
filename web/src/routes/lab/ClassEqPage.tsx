// Lab › Class equity (`#/lab/classeq?g=&opp=`; SPEC §2.8): the `equity_research` matrix, pre-draw class × opponent
// draw count, for 1–3 opponents. High uses its own opponent-draw labels (`oppDrawLabels('high')`). Owner: WP8.
import { useState } from 'react';
import type { GameSlug } from '@contracts';
import { useMemory, useRouter } from '@app';
import { Banner, EmptyState, HeatCell, Segmented, Skeleton } from '@ds';
import { CLASS_CATALOG, GAMES, filePrefix, gameLabel, isGameSlug, oppDrawLabels } from '@domain';
import { loadEquityResearch, researchCertificate, useResource } from '@data';
import { CertificateBadge, EstimateTag, researchText } from '@kit/honest';
import { classSwatch, fmtPct, isZeroWeightClass } from '@kit/lab';
import s from './Lab.module.css';

const COLS = ['pat', 'draw1', 'draw2', 'draw3'] as const;
const RESEARCH_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];

export function ClassEqPage({ params }: { params: Record<string, string> }) {
  const { navigate } = useRouter();
  const { memory } = useMemory();
  const game: GameSlug = isGameSlug(params.g) ? params.g : memory.game;
  const opp = params.opp === '2' || params.opp === '3' ? params.opp : '1';
  const [view, setView] = useState<'heat' | 'bars'>('heat');
  const set = (p: Record<string, string>) => navigate({ area: 'lab', page: 'classeq', params: { g: game, opp, ...p } }, { replace: true });
  const has = RESEARCH_GAMES.includes(game);
  const res = useResource(has ? `research:${game}` : null, (signal) => loadEquityResearch(filePrefix(game), { signal }).then((r) => r.data));
  const labels = oppDrawLabels(game);
  const classes = CLASS_CATALOG[game] ?? [];
  const rows = classes.map((c, ci) => ({ c, ci })).filter(({ c }) => res.data?.table[c.slug] && !isZeroWeightClass(game, c.slug));

  return (
    <section className={s.section} aria-labelledby="classeq-title">
      <div className={s.sectionHead}>
        <span className={s.sectionTitle} id="classeq-title">Class equity · <b>{gameLabel(game)}</b> · vs {opp} opponent{opp === '1' ? '' : 's'}
          {res.data && <>{' '}<EstimateTag kind="research" detail={researchText(res.data.samples)} /> <CertificateBadge cert={researchCertificate(res.data.samples)} compact /></>}
        </span>
        <span className={s.bar}>
          <label className={s.field}>Game
            <select className={s.select} aria-label="Game" value={game} onChange={(e) => set({ g: e.target.value })}>
              {GAMES.map((g) => <option key={g.slug} value={g.slug} disabled={!RESEARCH_GAMES.includes(g.slug)}>{g.label}{RESEARCH_GAMES.includes(g.slug) ? '' : ' (no table)'}</option>)}
            </select>
          </label>
          <Segmented size="sm" ariaLabel="Opponents" value={opp} options={['1', '2', '3'].map((v) => ({ value: v, label: `${v} opp` }))} onChange={(v) => set({ opp: v })} />
          <Segmented size="sm" ariaLabel="Heat map or bars" value={view} options={[{ value: 'heat', label: 'Heat' }, { value: 'bars', label: 'Bars' }]} onChange={(v) => setView(v as 'heat' | 'bars')} />
        </span>
      </div>
      <span className={s.caption}>Equity of each pre-draw class at showdown against opponents who draw the given count (rows: hero class; columns: what the opponent does). Research table, not tied to any solution or depth.</span>
      {!has ? (
        <EmptyState icon="table" title={`No class-equity table ships for ${gameLabel(game)}`} body="Pick a single-draw game." />
      ) : res.status === 'error' ? (
        <Banner kind="error" title="The research table failed to load" body={res.error} action={{ label: 'Retry', run: res.retry }} />
      ) : !res.data ? (
        <Skeleton shape="table" rows={11} cols={5} />
      ) : (
        <>
          <div className={`${s.matrixWrap} ${s.wideOnly}`}>
            <table className={`${s.matrix} ${s.matrixFull}`} data-test="classeq-table">
              <thead><tr><th>Class</th>{COLS.map((c) => <th key={c} scope="col">{labels[c]}</th>)}</tr></thead>
              <tbody>
                {rows.map(({ c, ci }) => (
                  <tr key={c.slug}>
                    <th scope="row" className={s.rowTh}>
                      <span className={s.rowHead}><span className={s.sw} style={{ background: classSwatch(game, c.slug, ci, classes.length) }} aria-hidden />{c.label}</span>
                    </th>
                    {COLS.map((col) => {
                      const v = res.data?.table[c.slug]?.[opp]?.[col] ?? null;
                      return (
                        <td key={col} title={`${c.label} vs ${labels[col]}: ${fmtPct(v)}`}>
                          {view === 'heat' ? <HeatCell value={v} scale="seq" domain={[0, 1]} format={(x) => fmtPct(x)} /> : <Mini v={v} />}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* xs: one card per class, the opponent columns as labelled bars (§2.13: Lab tables become cards) */}
          <div className={`${s.eqCards} ${s.narrowOnly}`} data-test="classeq-cards">
            {rows.map(({ c, ci }) => (
              <div key={c.slug} className={s.eqCard}>
                <span className={s.rowHead}><span className={s.sw} style={{ background: classSwatch(game, c.slug, ci, classes.length) }} aria-hidden /><b>{c.label}</b></span>
                {COLS.map((col) => (
                  <div key={col} className={s.eqCardRow}><span className={s.eqCardLabel}>{labels[col]}</span><Mini v={res.data?.table[c.slug]?.[opp]?.[col] ?? null} /></div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Mini({ v }: { v: number | null }) {
  return (
    <span className={s.mini}>
      <span className={s.miniTrack}><span className={s.miniFill} style={{ width: `${(v ?? 0) * 100}%` }} /></span>
      <span className={s.miniVal}>{fmtPct(v)}</span>
    </span>
  );
}
