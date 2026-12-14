// Snow report (SPEC §2.14.3; rc tab 5, default for legacy `#/snow`): solver-native snowing charts of the real-card HU
// solve. IP Pat % by the BB's draw; Pat % by blocker tier (IP/OOP); worst-hand bet % after a snow vs after drawing (empty
// state when post-draw betting is not modelled); "My hand" → class + blocker tier → highlighted cells and a sentence.
import { useState } from 'react';
import type { GameSlug, RowInfo, SolutionId } from '@contracts';
import { CardPicker, EmptyState, Icon, Segmented, inkFor, seqColor } from '@ds';
import { CertificateBadge, EstimateTag } from '@kit/honest';
import { AsyncFrame, Caption, Section, useAsync, useDrawSource } from '@kit/draw';
import { blockerTier, fmtPct0, gameLabel, FMT_LABEL } from '@domain';
import { BLK_COLS, blockerDefinition, blockerRanksOf, blockerRegion, blockerTierLocal, impossibleFooter, maxOf, myHandSentence, snowVisibleRows, vsDrawLabels, vsDrawTooltip } from './logic/snow.ts';
import { classImpossible, tierFeasible } from './logic/snowFeasibility.ts';
import s from './SnowReport.module.css';

export interface SnowReportProps {
  sol: SolutionId;
  hand?: string[] | null;
  /** Called when the user picks or clears "My hand" (the route may write `h=`). */
  onHand?(cards: string[] | null): void;
  /**
   * Show the solution's certificate chips in the header. Off by default: inside Study the global cert strip already shows
   * them directly above the tab; standalone / gallery mounts turn it on.
   */
  showCerts?: boolean;
}

function tierOf(game: GameSlug, hand: string[]): number {
  try { return blockerTier(game, hand); } catch { return blockerTierLocal(game, hand); }
}

const pct0 = (v: number) => fmtPct0(v);

function Heat({ rows, cols, values, max, mineRow, mineCol, colTips, label, feasible }: {
  rows: RowInfo[]; cols: readonly string[]; values: number[][]; max: number; mineRow: number | null; mineCol: number | null;
  colTips?: string[]; label: string;
  /** False for a (row, column) cell no hand can reach: rendered "—" (no hands), never as a 0 % Pat. */
  feasible?(row: number, col: number): boolean;
}) {
  return (
    <table className={s.heat} aria-label={label}>
      <thead>
        <tr>
          <th className={s.rowh} scope="col">Class</th>
          {cols.map((c, j) => <th key={c} scope="col" className={s.th} data-col={mineCol === j ? '' : undefined} title={colTips?.[j]}>{c}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.key} data-mine={mineRow === i ? '' : undefined}>
            <td className={s.lab} title={r.label}>{r.label}</td>
            {cols.map((c, j) => {
              const v = values[i]?.[j];
              if (feasible && !feasible(i, j)) {
                return (
                  <td key={c} className={s.hc} data-impossible="" data-mine={mineRow === i && mineCol === j ? '' : undefined}
                    title={`${r.label} · ${c}: no hand of this class has this blocker tier`} aria-label={`${r.label}, ${c}: no hands`}>—</td>
                );
              }
              if (v == null || !Number.isFinite(v)) return <td key={c} className={s.hc} data-zero="">—</td>;
              const bg = seqColor(Math.min(1, v / max));
              const mine = mineRow === i && (mineCol == null || mineCol === j);
              return (
                <td key={c} className={s.hc} style={{ background: bg, color: inkFor(bg) }} data-zero={v < 0.005 ? '' : undefined}
                  data-mine={mine ? '' : undefined} data-col={mineCol === j && !mine ? '' : undefined}
                  title={`${r.label} · ${c}: ${(v * 100).toFixed(1)}%`}>
                  {pct0(v)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Ramp({ max, hatch }: { max: number; hatch?: boolean }) {
  const stops = Array.from({ length: 9 }, (_, i) => seqColor(i / 8)).join(', ');
  return (
    <div className={s.scale}>
      <span>0%</span><span className={s.ramp} style={{ background: `linear-gradient(90deg, ${stops})` }} /><span>{Math.round(max * 100)}%</span>
      <span>· cell = Pat % (snow rate)</span>
      {hatch && <span className={s.noHands}><span className={s.hatchSw} aria-hidden />— no hands at this tier</span>}
    </div>
  );
}

export function SnowReport({ sol, hand = null, onHand, showCerts = false }: SnowReportProps) {
  const source = useDrawSource();
  const res = useAsync(`humc:${sol.game}:${sol.fmt}:${sol.depth}`, () => source.humc(sol));
  const [side, setSide] = useState<'ip' | 'oop'>('ip');
  // "My hand" follows the `hand` prop (the route's h=) whenever it changes; local picks in between stay local until the
  // picker holds 5 cards (or is cleared), which is when `onHand` reports them.
  const propKey = hand ? hand.join('') : '';
  const [seen, setSeen] = useState(propKey);
  const [mine, setMine] = useState<string[] | null>(hand);
  if (seen !== propKey) { setSeen(propKey); setMine(hand); }
  const game = sol.game;
  const cards = mine && mine.length === 5 ? mine : null;
  const handKey = cards ? `${game}:${cards.join('')}` : null;
  const cls = useAsync(handKey, () => source.classOfHand(game, cards!.map(cardIdOf)));
  const tier = cards ? tierOf(game, cards) : null;
  const pick = (c: string[]) => {
    setMine(c);
    if (c.length === 5) onHand?.(c);
    else if (c.length === 0) onHand?.(null);
  };

  return (
    <div className={s.page} data-test="snow-report">
      <AsyncFrame res={res} rows={10} errorTitle="Snow report unavailable">
        {({ file, view, certs }) => {
          // Impossible classes (prior 0 / no hands) are hidden and counted; class × tier cells without hands read "—".
          const { keep, hidden } = snowVisibleRows(file.classes.map((c) => c.slug), file.class_weights, (i) => classImpossible(game, i));
          const pickRows = <T,>(xs: T[]): T[] => keep.map((i) => xs[i]);
          const rows = pickRows(view.rows);
          const feasible = (vi: number, t: number) => tierFeasible(game, keep[vi] ?? -1, t);
          const mask = (m: number[][]) => m.map((r, vi) => r.map((v, t) => (feasible(vi, t) ? v : NaN)));
          const byVs = pickRows(view.byVsDraw);
          const ipBlk = mask(pickRows(view.ipByBlocker));
          const oopBlk = mask(pickRows(view.oopByBlocker));
          const pos = cls.data != null ? keep.indexOf(cls.data) : -1;
          const mineRow = pos >= 0 ? pos : null;
          const vs = vsDrawLabels(game);
          const blk = side === 'ip' ? ipBlk : oopBlk;
          const at = (m: number[][]) => {
            const v = mineRow != null && tier != null ? m[mineRow]?.[tier] : null;
            return v != null && Number.isFinite(v) ? v : null;
          };
          const ipPat = at(ipBlk);
          const oopPat = at(oopBlk);
          const maxVs = maxOf(byVs);
          const maxBlk = maxOf([...ipBlk, ...oopBlk]);
          const anyInfeasible = rows.some((_, vi) => BLK_COLS.some((_c, t) => !feasible(vi, t)));
          const footer = impossibleFooter(hidden);
          return (
            <>
              <div className={s.top}>
                <div className={s.titleBlock}>
                  <h2 className={s.h}>Snowing · {gameLabel(game)} real-card HU · {FMT_LABEL[sol.fmt]} {sol.depth}bb</h2>
                  <p className={s.intro}>
                    <b>Snowing</b> = standing pat with a hand you would normally draw to, to represent a made hand. This solve uses
                    real cards (shared deck), so <b>card removal</b> and the <b>public draw count</b> shape the strategy. Cells are Pat
                    frequencies of the in-position opener (LP) unless marked OOP.
                  </p>
                </div>
                {showCerts && (
                  <div className={s.certs} data-test="snow-certs">
                    {certs.map((c) => <CertificateBadge key={c.id} cert={c} />)}
                  </div>
                )}
              </div>
              <div className={s.def} data-test="blocker-definition"><Icon name="info" size={16} />{blockerDefinition(game)}</div>

              <div className={s.grid}>
                <div className={s.card}>
                  <Section title="IP Pat % by BB’s draw" sub="class × BB’s public draw count" tags={game === 'high' ? <EstimateTag kind="est" detail="High: BB's draw count is not monotone in strength, so columns are labelled by what BB holds." /> : undefined}>
                    <Heat rows={rows} cols={vs} values={byVs} max={maxVs} mineRow={mineRow} mineCol={null}
                      colTips={[0, 1, 2, 3].map((k) => vsDrawTooltip(game, k))} label="IP Pat percentage by the BB's draw count" />
                    <Ramp max={maxVs} />
                  </Section>
                </div>
                <div className={s.card}>
                  <Section
                    title="Pat % by blocker tier"
                    sub={`your cards in ${blockerRegion(game).label}`}
                    actions={<Segmented ariaLabel="Player" size="sm" value={side} onChange={(v) => setSide(v === 'oop' ? 'oop' : 'ip')} options={[{ value: 'ip', label: 'IP (LP)' }, { value: 'oop', label: 'OOP (BB)' }]} />}
                  >
                    <Heat rows={rows} cols={BLK_COLS.map((c) => `blk ${c}`)} values={blk} max={maxBlk} mineRow={mineRow} mineCol={tier}
                      label={`${side === 'ip' ? 'IP' : 'OOP'} Pat percentage by blocker tier`} feasible={feasible} />
                    <Ramp max={maxBlk} hatch={anyInfeasible} />
                  </Section>
                </div>

                {footer && <div className={`${s.footer} ${s.wide}`} data-test="snow-impossible">{footer}</div>}

                <div className={`${s.card} ${s.wide}`}>
                  <Section title="Worst-hand bet % after a snow vs after drawing" sub="by blocker tier · IP">
                    {view.hasBluff ? (
                      <>
                        <div className={s.bars} role="img" aria-label={`Bet percentage by blocker tier: ${view.bluffAfterPat.map((p, i) => `tier ${BLK_COLS[i]} after a snow ${pct0(p)}%, after drawing ${pct0(view.bluffAfterDraw[i] ?? 0)}%`).join('; ')}`}>
                          {view.bluffAfterPat.map((p, i) => {
                            const d = view.bluffAfterDraw[i] ?? 0;
                            return (
                              <div key={i} className={s.bGroup} data-mine={tier === i ? '' : undefined}>
                                <div className={s.bv}><span className={s.bvPat}>{pct0(p)}</span><span className={s.bvDraw}>{pct0(d)}</span></div>
                                <div className={s.bPair}>
                                  <span className={`${s.b} ${s.bPat}`} style={{ height: `${p * 100}%` }} title={`after a snow ${(p * 100).toFixed(1)}%`} />
                                  <span className={`${s.b} ${s.bDraw}`} style={{ height: `${d * 100}%` }} title={`after drawing ${(d * 100).toFixed(1)}%`} />
                                </div>
                                <span className={s.bLabel}>blk {BLK_COLS[i]}</span>
                              </div>
                            );
                          })}
                        </div>
                        <div className={s.legend}>
                          <span><span className={s.sw} style={{ background: 'var(--draw-0)' }} />after standing pat (a snow)</span>
                          <span><span className={s.sw} style={{ background: 'var(--draw-3)' }} />after drawing</span>
                          <span>A pat bet is believed more often, so the snowing hand bluffs more.</span>
                        </div>
                      </>
                    ) : (
                      <div data-test="snow-bluff-empty">
                        <EmptyState icon="info" title="No post-draw betting in this solve: bluffing is not modeled" body="This file checks the hand down after the draw, so there is no bet to make after a snow." />
                      </div>
                    )}
                  </Section>
                </div>

                <div className={`${s.card} ${s.wide}`}>
                  <Section title="My hand" sub="class and blocker tier from the hand tables">
                    <div className={s.mine}>
                      <div className={s.mineRow}>
                        <div className={s.picker}>
                          <CardPicker value={mine ?? []} max={5} game={game} layout="compact" onChange={pick} />
                        </div>
                        <div className={s.result} data-test="snow-my-hand">
                          {cards ? (
                            <>
                              <p className={s.big}>
                                {cls.status === 'loading' ? 'Looking up the class…'
                                  : cls.status === 'error' ? `Class lookup unavailable (${cls.error})`
                                    : cls.data != null && mineRow == null && cls.data < view.rows.length ? `${view.rows[cls.data].label}: an impossible class in this solve (weight 0).`
                                    : mineRow != null ? (
                                      <span aria-label={myHandSentence(rows[mineRow].label, tier ?? 0, ipPat, oopPat)}>
                                        {rows[mineRow].label} · blocker tier {tier != null && tier >= 4 ? '4+' : tier}:{' '}
                                        {ipPat != null ? <>IP stands pat <b>{Math.round(ipPat * 100)}%</b> with your blockers{oopPat != null ? ` (OOP ${Math.round(oopPat * 100)}%)` : ''}.</> : 'not in this table.'}
                                      </span>
                                    ) : 'Class not in this table.'}
                              </p>
                              <div className={s.chips}>
                                <span>Blocker tier {tier != null && tier >= 4 ? '4+' : tier}:</span>
                                {blockerRanksOf(game, cards).map((r, i) => <span key={i} className={s.rk}>{r}</span>)}
                                <span>lie in {blockerRegion(game).label}</span>
                              </div>
                            </>
                          ) : <Caption>Pick 5 cards (or paste e.g. 9s7d5c4h2c) to highlight your class and blocker tier in the tables.</Caption>}
                        </div>
                      </div>
                    </div>
                  </Section>
                </div>
              </div>
              <Caption>{file.iterations.toLocaleString('en-US')} MCCFR iterations over real cards; the blocker table is averaged over BB’s draw count.</Caption>
            </>
          );
        }}
      </AsyncFrame>
    </div>
  );
}

function cardIdOf(c: string): number { return ('23456789TJQKA'.indexOf(c[0].toUpperCase())) * 4 + 'cdhs'.indexOf(c[1].toLowerCase()); }
