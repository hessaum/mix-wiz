// Triple Draw summary (SPEC §2.14.4; td tab 5): street tabs (←/→) over the `streets` array in file order, FL action
// headers, the pooled banner, omitted streets with their reason, the depth-equivalence note, and row click → Strategy at
// the first node of that street with the class pinned (via `onOpenStreet`).
import { useState } from 'react';
import type { ActionView, SolutionId } from '@contracts';
import { useHotkeys } from '@app';
import { Banner, FreqBar, Icon, Tabs, actionFill } from '@ds';
import { CertificateBadge, EstimateTag } from '@kit/honest';
import { AsyncFrame, Caption, useAsync, useDrawSource } from '@kit/draw';
import { FMT_LABEL, gameLabel, solutionKey } from '@domain';
import { TD_EQUIVALENCE_NOTE, equivalentPhrase, tdActionLabel, tdStreetShort, tdStreetTitle } from './logic/tdSummary.ts';
import s from './TdSummary.module.css';

export interface TdSummaryProps {
  /** Show the certificate chips in the header (off inside Study, where the global cert strip shows them; on in the gallery). */
  showCerts?: boolean;
  sol: SolutionId;
  onOpenStreet?(streetKey: string, rowKey: string): void;
  /** Street to show first (e.g. from the URL); defaults to the first street of the file. */
  initialStreet?: string;
}

export const TD_POOLED_TEXT = 'Pooled across every node of this street type, both raise levels and (for *_vs) both players; numbers won’t match a single tree node.';

function pctCell(v: number): string {
  if (!(v > 0)) return '0';
  if (v < 0.001) return '<0.1';
  return (v * 100).toFixed(1);
}

function actorText(actor: string, facing: boolean): string {
  const who = actor === 'both' ? 'SB and BB' : actor;
  return facing ? `${who} · facing a bet` : who;
}

function omittedTitle(key: string): string {
  const m = /^draw(\d)$/.exec(key);
  return m ? `Draw ${m[1]} (BB and SB)` : tdStreetTitle(key);
}

export function TdSummary({ sol, onOpenStreet, initialStreet, showCerts = false }: TdSummaryProps) {
  const source = useDrawSource();
  const res = useAsync(`td:${solutionKey(sol)}`, () => source.tdSummary(sol));
  const [street, setStreet] = useState<string | null>(initialStreet ?? null);
  const keys = res.data?.view.streets.map((x) => x.key) ?? [];
  const cur = street && keys.includes(street) ? street : keys[0] ?? null;
  const step = (dir: 1 | -1) => {
    if (!keys.length || cur == null) return;
    const i = keys.indexOf(cur);
    setStreet(keys[(i + dir + keys.length) % keys.length]);
  };
  useHotkeys('study', [
    { id: 'td.summary.next', keys: 'ArrowRight', label: 'Next street (TD streets)', group: 'Triple Draw', enabled: () => keys.length > 1, run: () => step(1) },
    { id: 'td.summary.prev', keys: 'ArrowLeft', label: 'Previous street (TD streets)', group: 'Triple Draw', enabled: () => keys.length > 1, run: () => step(-1) },
  ], [keys.length]);

  return (
    <div className={s.page} data-test="td-summary">
      <AsyncFrame res={res} rows={10} errorTitle="Triple Draw summary unavailable">
        {({ view, certs, equivalent, file }) => {
          const st = view.streets.find((x) => x.key === cur) ?? view.streets[0];
          const n = st?.actions.length ?? 0;
          const labelOf = (a: ActionView) => a.label || tdActionLabel(a.key, st.key);
          const eq = equivalentPhrase(solutionKey(sol), equivalent);
          return (
            <>
              <div className={s.top}>
                <div className={s.titleBlock}>
                  <h2 className={s.h}>Street summary · {gameLabel(sol.game)} Triple Draw · {FMT_LABEL[sol.fmt]} {sol.depth}bb</h2>
                  <p className={s.intro}>
                    <span className={s.introLine}>Fixed limit heads-up: small bets pre-draw and after draw 1, <b>big bets after draws 2 and 3</b>, <span className={s.nowrap}>cap {view.cap} raises a street.</span></span>
                    <span className={s.introLine}>SB = button (in position after the draw), BB out of position.</span>
                  </p>
                </div>
                {showCerts && <div className={s.certs}>{certs.map((c) => <CertificateBadge key={c.id} cert={c} />)}</div>}
              </div>
              <div data-test="td-pooled"><Banner kind="info" title={TD_POOLED_TEXT} /></div>
              <div className={s.tabsRow}>
                <div className={s.tabsWrap}>
                  <Tabs
                    variant="pill"
                    value={st?.key ?? ''}
                    onChange={setStreet}
                    tabs={view.streets.map((x) => ({ value: x.key, label: tdStreetShort(x.key) }))}
                  />
                </div>
              </div>
              {st && (
                <div className={s.panel} role="tabpanel" aria-label={tdStreetTitle(st.key)} data-test={`td-street-${st.key}`}>
                  <div className={s.panelHead}>
                    <h3 className={s.streetTitle}>{tdStreetTitle(st.key)}</h3>
                    <span className={s.meta}>
                      <span><b>{actorText(st.actor, st.facing)}</b></span>
                      <span>{st.rows.length} {st.space === 'pre' ? 'classes' : 'post-draw tiers'}</span>
                      <EstimateTag kind="pooled" />
                      {st.space === 'post' && sol.game !== 'badugi' && <EstimateTag kind="borrowed" detail="Tier labels from the heads-up abstraction; TD tier equality is unverified." />}
                    </span>
                    <span className={s.legend}>
                      {st.actions.map((a) => <span key={a.key}><span className={s.sw} style={{ background: actionFill(a).color }} />{labelOf(a)}</span>)}
                    </span>
                  </div>
                  <div className={s.table} role="table" aria-label={`${tdStreetTitle(st.key)}: strategy by ${st.space === 'pre' ? 'class' : 'tier'}`} style={{ ['--n' as string]: n }}>
                    <div className={s.head} role="row">
                      <span role="columnheader">{st.space === 'pre' ? 'Class' : 'Tier'}</span>
                      <span role="columnheader">Mix</span>
                      {st.actions.map((a) => <span key={a.key} role="columnheader" className={s.hNum} aria-label={labelOf(a)}><span className={s.hFull}>{labelOf(a)}</span><span className={s.hShort} aria-hidden>{a.short}</span></span>)}
                      <span aria-hidden />
                    </div>
                    {st.rows.map((r, i) => {
                      const row = st.strategy[i] ?? [];
                      const top = row.reduce((b, v, j) => (v > (row[b] ?? -1) ? j : b), 0);
                      const segs = st.actions.map((a, j) => { const f = actionFill(a); return { key: a.key, value: row[j] ?? 0, color: f.color, ink: f.ink, label: labelOf(a) }; });
                      const body = (
                        <>
                          <span className={s.label} title={r.label}>{r.label}</span>
                          <span className={s.barCell}><FreqBar segments={segs} height={18} ariaLabel={`${r.label} mix`} /></span>
                          {st.actions.map((a, j) => (
                            <span key={a.key} className={s.num} data-top={j === top && (row[j] ?? 0) > 0 ? '' : undefined} data-zero={!(row[j] > 0) ? '' : undefined}>{pctCell(row[j] ?? 0)}</span>
                          ))}
                          <span className={s.go} aria-hidden>{onOpenStreet && <Icon name="chevron-right" size={16} />}</span>
                          <span className={s.barMobile}><FreqBar segments={segs} height={8} showLabels="never" ariaLabel={`${r.label} mix`} /></span>
                        </>
                      );
                      return onOpenStreet ? (
                        <button key={r.key} type="button" role="row" className={s.row} onClick={() => onOpenStreet(st.key, r.key)}
                          title={`Open ${tdStreetTitle(st.key)} in Strategy with ${r.label} pinned`} data-test="td-row">
                          {body}
                        </button>
                      ) : <div key={r.key} role="row" className={s.row} data-test="td-row">{body}</div>;
                    })}
                  </div>
                  {onOpenStreet && <Caption>Click a row to open the first {tdStreetTitle(st.key)} node in Strategy with that row pinned.</Caption>}
                </div>
              )}
              <div className={s.foot}>
                {view.omitted.length > 0 && (
                  <div className={s.omitted} data-test="td-omitted">
                    <span>Omitted streets ({view.omitted.length}): {view.omitted[0].reason}.</span>
                    <ul>{view.omitted.map((o) => <li key={o.key} title={o.reason}>{omittedTitle(o.key)}</li>)}</ul>
                  </div>
                )}
                <Caption><strong>Depth:</strong> {eq ? <span data-test="td-equivalence">{TD_EQUIVALENCE_NOTE} {eq}</span> : `${FMT_LABEL[sol.fmt]} ${sol.depth}bb`} · {file.iterations.toLocaleString('en-US')} CFR iterations · draw model: {view.lateDraws} draw (later draws pat).</Caption>
              </div>
            </>
          );
        }}
      </AsyncFrame>
    </div>
  );
}
