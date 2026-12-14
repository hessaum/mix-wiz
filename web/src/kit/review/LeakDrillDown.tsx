// Review › Leak drill-down (SPEC §2.10.2): breakdowns by seat, opponent draw and class / tier (a heat row of user −
// solver), the Facing toggle for stats with facing variants, the 10 costliest decisions with [Replay] [Study] [Drill],
// and "Show all n hands". Rendered as a panel below the table at ≥ md and inside a Sheet at xs (by the route). Owner: WP6.
import type { DecisionRecord, GameSlug, HandRecord, LeakDrillDownProps, LeakRow } from '@contracts';
import { Button, PlayingCard, Segmented } from '@ds';
import { FACING_LABEL, fmtMinus, leakDirection, LOW_SAMPLE_N, rowOrder, statDef, statLabel } from '@domain';
import { GradeMark } from './GradeMark.tsx';
import { LineText } from './LineText.tsx';
import { Deviation, DIR_GLYPH, heatStyle } from './LeakTable.tsx';
import { cardsAtDecision, fmtDateTime, rowLong, rowShort, seatOf, solShort, streetName } from './format.ts';
import r from './review.module.css';
import s from './LeakDrillDown.module.css';

export interface LeakDrillDownExtraProps {
  game?: GameSlug;
  mode?: 'relative' | 'absolute';
  /** Hand lookup for the costliest decisions. */
  hands?: ReadonlyMap<string, HandRecord>;
  onStudyDecision?(h: HandRecord, d: DecisionRecord): void;
  onDrillDecision?(h: HandRecord, d: DecisionRecord): void;
  onClose?(): void;
  /** Number of hands behind the stat ("Show all n hands"); defaults to n decisions. */
  handCount?: number;
  /** Hide the stat title (inside a Sheet whose own title names the stat). */
  hideTitle?: boolean;
}

type Cell = LeakRow['breakdown'][number];

function BreakdownTable({ title, cells, label }: { title: string; cells: Cell[]; label(k: string): string }) {
  return (
    <section className={s.block} aria-label={title}>
      <h4 className={s.blockTitle}>{title}</h4>
      {cells.length === 0 ? <p className={s.none}>No decisions.</p> : (
        <table className={s.mini}>
          <thead><tr><th scope="col">{title.replace(/^By /, '')}</th><th scope="col" data-align="right">You</th><th scope="col" data-align="right">Solver</th><th scope="col" data-align="right">n</th></tr></thead>
          <tbody>
            {cells.map((c) => {
              const dir = leakDirection(c);
              return (
                <tr key={c.key} data-low={c.n < LOW_SAMPLE_N ? '' : undefined}>
                  <th scope="row">{label(c.key)}</th>
                  <td data-align="right" data-dir={dir} className={r.mono}><span aria-hidden className={s.glyph}>{dir === 'ok' ? '' : DIR_GLYPH[dir]}</span>{(c.user * 100).toFixed(0)}%</td>
                  <td data-align="right" className={`${r.mono} ${r.dim}`}>{(c.solver * 100).toFixed(0)}%</td>
                  <td data-align="right" className={`${r.mono} ${r.faint}`}>{c.n}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ClassHeatRow({ cells, game }: { cells: Cell[]; game: GameSlug }) {
  return (
    <section className={`${s.block} ${s.blockWide}`} aria-label="By class or tier">
      <h4 className={s.blockTitle}>By class / tier <span className={r.faint}>· user − solver</span></h4>
      {cells.length === 0 ? <p className={s.none}>No decisions.</p> : (
        <div className={s.heatRow} role="list">
          {cells.map((c) => {
            const dir = leakDirection(c);
            const pct = Math.round((c.user - c.solver) * 100);
            return (
              <div key={c.key} role="listitem" className={s.heat} data-dir={dir} data-low={c.n < LOW_SAMPLE_N ? '' : undefined} style={heatStyle(c.user, c.solver)}
                title={`${rowLong(game, c.key)}: you ${(c.user * 100).toFixed(1)}% · solver ${(c.solver * 100).toFixed(1)}% · n ${c.n}${c.n < LOW_SAMPLE_N ? ' (low sample)' : ''}`}>
                <span className={s.heatKey}>{rowShort(game, c.key)}</span>
                <span className={s.heatDelta}><span aria-hidden>{dir === 'ok' ? '≈' : DIR_GLYPH[dir]}</span>{`${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}`}</span>
                <span className={s.heatSub}>{(c.user * 100).toFixed(0)} / {(c.solver * 100).toFixed(0)}</span>
                <span className={s.heatN}>n {c.n}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

const OPP_ORDER = ['Pat', 'D1', 'D2', 'D3'];

export function LeakDrillDown({ row, facing, onFacing, onReplay, onShowAll, game = 'deuce', mode = 'absolute', hands, onStudyDecision, onDrillDecision, onClose, handCount, hideTitle }: LeakDrillDownProps & LeakDrillDownExtraProps) {
  const def = statDef(row.stat, row.scope);
  const seat = row.breakdown.filter((b) => b.dim === 'seat');
  const opp = row.breakdown.filter((b) => b.dim === 'oppDraw').sort((a, b) => OPP_ORDER.indexOf(a.key) - OPP_ORDER.indexOf(b.key));
  const cls = row.breakdown.filter((b) => b.dim === 'class').sort((a, b) => rowOrder(game, a.key) - rowOrder(game, b.key));
  const variants = row.facing ?? [];
  const bases = new Set(row.worst.map((w) => hands?.get(w.handId)?.decisions[w.decisionIdx]?.basis).filter(Boolean));
  const mixedBasis = bases.has('ev') && bases.size > 1;
  const caption = mixedBasis ? 'by EV loss, then by score (frequency-graded)' : bases.has('ev') ? 'by EV loss' : 'by lowest score';

  return (
    <div className={s.root} data-test="leak-drilldown">
      <header className={s.head}>
        <div className={s.headMain}>
          {!hideTitle && <h3 className={s.title}>{statLabel(row.stat, row.scope)}</h3>}
          {def && <p className={s.help}>{def.help}</p>}
        </div>
        <div className={s.summary}>
          <span><span className={s.k}>You</span> <span className={r.mono}>{(row.user * 100).toFixed(1)}%</span></span>
          <span><span className={s.k}>Solver</span> <span className={r.mono}>{(row.solver * 100).toFixed(1)}%</span></span>
          <Deviation row={row} mode={mode} />
          <span className={row.lowSample ? s.lowN : r.dim}>n {row.n}{row.lowSample ? ' · low sample' : ''}</span>
        </div>
        {variants.length > 1 && onFacing && (
          <div className={s.facing}>
            <span className={s.k}>Facing</span>
            <Segmented size="sm" ariaLabel="Facing" value={facing ?? row.scope} options={variants.map((v) => ({ value: v, label: FACING_LABEL[v] ?? v }))} onChange={onFacing} />
          </div>
        )}
        {onClose && <Button size="sm" variant="ghost" icon="close" title="Close the drill-down (Esc)" onClick={onClose}>Close</Button>}
      </header>

      <div className={s.grid}>
        <BreakdownTable title="By seat" cells={seat} label={(k) => k} />
        {opp.length > 0 ? <BreakdownTable title="By opponent draw" cells={opp} label={(k) => (k === 'Pat' ? 'Opp pat' : `Opp ${k}`)} />
          : <section className={s.block} aria-label="By opponent draw"><h4 className={s.blockTitle}>By opponent draw</h4><p className={s.none}>Not applicable: these decisions come before the opponent draws.</p></section>}
        <ClassHeatRow cells={cls} game={game} />
      </div>

      <section className={s.worst} aria-label="Costliest decisions">
        <h4 className={s.blockTitle}>Costliest decisions{row.worst.length > 0 && <span className={r.faint}> · {caption}</span>}</h4>
        {row.worst.length === 0 ? <p className={s.none}>No costly decisions in this stat.</p> : (
          <ol className={s.worstList}>
            {row.worst.map((w, i) => {
              const h = hands?.get(w.handId);
              const d = h?.decisions[w.decisionIdx];
              const cards = h && d ? cardsAtDecision(h, d) : null;
              return (
                <li key={`${w.handId}:${w.decisionIdx}`} className={s.worstItem} data-test="costly-decision">
                  <span className={s.rank}>{i + 1}</span>
                  {h && d ? (
                    <div className={s.worstMain}>
                      <div className={s.worstTop}>
                        <span className={s.worstSol}>{solShort(h.sol)}</span>
                        <span className={r.badge}>{seatOf(h)}</span>
                        <span className={r.dim}>{streetName(h, d.street)}</span>
                        <span className={r.faint}>{fmtDateTime(h.at)}</span>
                      </div>
                      <div className={s.worstMid}>
                        {cards ? <span className={s.cards}>{cards.map((c) => <PlayingCard key={c} card={c} size="xs" />)}</span> : <span className={r.faint}>class-level</span>}
                        <span className={`${r.mono} ${r.dim}`}>{rowShort(h.sol.game, d.rowKey)}</span>
                        {d.tokens.length ? <LineText tokens={d.tokens} /> : <span className={r.faint}>first action</span>}
                      </div>
                      <div className={s.worstGrade}>
                        <span>chose <strong>{d.options.find((o) => o.key === d.chosen)?.label ?? d.chosen}</strong></span>
                        <span className={r.faint}>· best {d.options.find((o) => o.key === d.target)?.label ?? d.target}</span>
                        <GradeMark grade={d.grade} />
                        <span className={`${r.mono} ${d.lossBb && d.lossBb > 0.005 ? r.neg : r.dim}`}>{d.basis === 'ev' && d.lossBb != null ? (d.lossBb < 0.005 ? '0.00 bb' : `−${d.lossBb.toFixed(2)} bb`) : d.score != null ? `score ${fmtMinus(d.score)}` : ''}</span>
                        {mixedBasis && d.basis !== 'ev' && <span className={r.faint}>frequency-graded</span>}
                      </div>
                    </div>
                  ) : <div className={s.worstMain}><span className={r.faint}>Hand {w.handId} (decision {w.decisionIdx + 1}) is no longer in history.</span></div>}
                  <span className={s.worstActs}>
                    <Button size="sm" variant="ghost" icon="play" onClick={() => onReplay(w.handId, w.decisionIdx)} disabled={!h} disabledReason="Hand deleted">Replay</Button>
                    {onStudyDecision && <Button size="sm" variant="ghost" onClick={() => h && d && onStudyDecision(h, d)} disabled={!h}>Study</Button>}
                    {onDrillDecision && <Button size="sm" variant="ghost" icon="plus" onClick={() => h && d && onDrillDecision(h, d)} disabled={!h}>Drill</Button>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <footer className={s.foot}>
        <Button variant="secondary" icon="filter" onClick={onShowAll}>{`Show all ${handCount ?? row.n} hands`}</Button>
      </footer>
    </div>
  );
}
