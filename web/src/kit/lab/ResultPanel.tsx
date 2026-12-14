// Lab result (SPEC §2.8 RESULT): header with method, samples, ±SE, the resolved policies and the acceptance rate;
// per-player equity bars (win / tie, scoop and halves for split games); the compare-policy Δ row; Graph | Table of the
// final-tier histogram or the equity distribution; best-discard ranking; class table; How often answers; tools.
import { useState, type ReactNode } from 'react';
import type { EquityRequest, EquityResult, GameSlug } from '@contracts';
import { Banner, Button, Segmented, Skeleton } from '@ds';
import { CertificateBadge } from '@kit/honest';
import { fmtPct, playerColor } from './util.ts';
import { labResultCertificate } from './resultCert.ts';
import s from './lab.module.css';

export interface ResultPanelProps {
  request: EquityRequest | null;
  result: EquityResult | null;
  running: boolean;
  game?: GameSlug;
  /** Previous result shown greyed while a new run is pending or inputs changed. */
  stale?: boolean;
  error?: string | null;
  onRetry?(): void;
  /** "P1 fixed D1 · P2 pat": the §2.8 resolved policies of the run's situation (always printed in the header). */
  policyHeader?: string;
  /** Post tier labels (m0…). */
  tierLabels?: string[];
  /** Short description of each player ("7s5d4c3h9s", "#pat8,#pat9"). */
  playerLabels?: string[];
  /** P1 class labels (classTable keys → label). */
  classLabel?(key: string): string;
  view?: 'graph' | 'table';
  onView?(v: 'graph' | 'table'): void;
  queryText?: string;
  onCopyText?(): void;
  onCopyLink?(): void;
  onTrain?(): void;
  /** Extra sections (Next-draw map, Research) rendered under the main result. */
  children?: ReactNode;
  /** Tier-model fallback note (D12). */
  evaluatorNote?: string | null;
  /** Run status of the shown result; 'cancelled' marks a stopped (partial) run (§2.8 States). */
  status?: 'idle' | 'running' | 'done' | 'cancelled' | 'error';
  /** Sample budget of the shown run ("Stopped at N of M samples"). */
  budget?: number;
  /** The engine's own policy text (tooltip of the header; the header prints `policyHeader`). */
  engineHeader?: string;
  /** Why Run is disabled; replaces the idle "Press Run" prompt. */
  blocker?: string | null;
  /** Runs again (offered after a stop). */
  onRun?(): void;
  /** The result's method certificate chip (a CertificateBadge of `labResultCertificate`, §5.4); when omitted the panel
   *  derives it from `result` and the run state. */
  certificate?: ReactNode;
}

const SPLIT: readonly GameSlug[] = ['badeucy', 'badacey', 'archie'];

/** Index of the tier where the cumulative distribution first reaches 50%. */
function medianTier(t: number[] | undefined): number | null {
  if (!t || !t.length) return null;
  const tot = t.reduce((a, b) => a + b, 0);
  if (!(tot > 0)) return null;
  let c = 0;
  for (let i = 0; i < t.length; i++) { c += t[i] / tot; if (c >= 0.5) return i; }
  return t.length - 1;
}

export function ResultPanel(props: ResultPanelProps) {
  const { request, result, running, game = 'deuce', stale, error, onRetry, policyHeader, tierLabels = [], playerLabels = [], classLabel,
    view = 'graph', onView, queryText, onCopyText, onCopyLink, onTrain, children, evaluatorNote, status, budget, engineHeader, blocker, onRun, certificate } = props;
  const [showQuery, setShowQuery] = useState(false);
  const [eqCum, setEqCum] = useState(false);
  const qs = request?.questions ?? [];
  const split = SPLIT.includes(game);
  const cancelled = status === 'cancelled' && !running;
  const inputError = !!error && error.startsWith('Invalid input:');

  if (!result && !running && !error && !cancelled) {
    return (
      <div className={s.result} data-test="lab-result">
        <div className={s.resultHead} data-test="result-header"><b>RESULT</b><span className={s.headSep}>·</span>
          <span>{blocker ? `Set up the situation: ${blocker}` : 'Press Run (Enter) to compute.'}</span>
          {policyHeader && !blocker && <><span className={s.headSep}>·</span><span>{policyHeader}</span></>}
        </div>
        {queryText && <div className={s.queryBox}>{queryText}</div>}
      </div>
    );
  }

  const header = policyHeader ?? '';
  const progressPct = result && request && result.method !== 'exact' ? Math.min(1, result.samples / request.budget) : running ? 0.05 : 1;
  const stopBudget = cancelled ? (budget ?? request?.budget) : undefined;
  const cert = certificate !== undefined ? certificate
    : result ? <CertificateBadge cert={labResultCertificate(result, { running, cancelled, stoppedOf: stopBudget })} /> : null;

  return (
    <div className={s.result} data-stale={stale || cancelled ? '' : undefined} data-cancelled={cancelled ? '' : undefined} aria-busy={running || undefined} data-test="lab-result">
      <div className={s.resultHead} data-test="result-header">
        <b>RESULT</b>
        {cancelled && <span className={s.stoppedTag} data-test="result-stopped">Stopped</span>}
        {cert && <span data-test="result-cert">{cert}</span>}
        {!result && running && <span>running…</span>}
        {!result && cancelled && <span>Stopped before the first estimate</span>}
        {header && <><span className={s.headSep}>·</span><span title={engineHeader && engineHeader !== header ? `Engine: ${engineHeader}` : undefined}>{header}</span></>}
        {result?.acceptance != null && <><span className={s.headSep}>·</span><span>accept {fmtPct(result.acceptance, 1)}</span></>}
      </div>
      {cancelled && (
        <div className={s.stoppedLine} role="status">
          <span>{result ? 'Partial estimate: the run was stopped before its sample budget.' : 'The run was stopped before it produced an estimate.'}</span>
          {onRun && <Button size="sm" variant="secondary" icon="play" kbd="⏎" onClick={onRun}>Run again</Button>}
        </div>
      )}
      {stale && !running && !cancelled && <div className={s.stoppedLine} role="status" data-test="result-stale"><span>Inputs changed: press Enter to update. The numbers below are for the previous situation.</span></div>}
      {running && <div className={s.progress} role="progressbar" aria-label="Run progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progressPct * 100)}><div className={s.progressFill} style={{ width: `${Math.max(4, progressPct * 100)}%` }} /></div>}
      {error && (inputError
        // the engine rejected the inputs ("Invalid input: …"): retrying the same request cannot help
        ? <Banner kind="warn" title="Cannot run yet" body={error.replace(/^Invalid input:\s*/, '')} />
        : <Banner kind="error" title="The equity engine failed" body={error} action={onRetry ? { label: 'Retry', run: onRetry } : undefined} />)}
      {evaluatorNote && result?.method === 'tier-model' && <Banner kind="info" title={evaluatorNote} />}
      {result?.acceptance != null && result.acceptance < 0.01 && (
        <Banner kind="warn" title={`Only ${fmtPct(result.acceptance, 2)} of trials pass the history / Require-that conditions`} body="Widen the range or change the policy: the estimate rests on few accepted trials." />
      )}
      {result?.warnings.map((w) => <Banner key={w} kind="warn" title={w} />)}
      {!result && running && <Skeleton shape="block" height={96} />}
      {result && (
        <div className={s.resultBody}>
          {(qs.includes('equity') || qs.length === 0) && (
            <div className={s.eqRows}>
              {result.players.map((p, i) => {
                const med = medianTier(p.tiers);
                return (
                  <div key={i} style={{ ['--p-color' as string]: playerColor(i) }}>
                    <div className={s.eqRow}>
                      <span className={s.playerTag} style={{ cursor: 'default' }} aria-hidden>{i + 1}</span>
                      <div className={s.eqTrack} role="img" aria-label={`P${i + 1} equity ${fmtPct(p.equity)}`}>
                        <div className={s.eqFill} style={{ width: `${p.win * 100}%` }} />
                        <div className={s.eqTie} style={{ left: `${p.win * 100}%`, width: `${Math.max(0, p.equity - p.win) * 100}%` }} />
                      </div>
                      <span className={s.eqVal}>{fmtPct(p.equity)}</span>
                    </div>
                    <div className={s.eqRow} style={{ marginTop: 2 }}>
                      <span />
                      <div className={s.eqSub}>
                        {playerLabels[i] && <span className={s.mono}>{playerLabels[i]}</span>}
                        {/* split pots: win is the scoop and tie a genuinely shared half (halves below) */}
                        <span>{split ? 'Scoop' : 'Win'} <b>{fmtPct(p.win)}</b></span>
                        <span>Tie <b>{fmtPct(p.tie)}</b></span>
                        {split && p.halfLow != null && <span>Low half <b>{fmtPct(p.halfLow)}</b></span>}
                        {split && p.halfHigh != null && <span>High half <b>{fmtPct(p.halfHigh)}</b></span>}
                        {med != null && <span>median final <b>{tierLabels[med] ?? `m${med}`}</b></span>}
                        {p.howOften != null && <span>how often <b>{fmtPct(p.howOften)}</b></span>}
                      </div>
                      <span />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {result.compare && (
            <div className={s.compareRow} data-test="compare-row">
              <span className={s.micro}>Δ P1</span>
              <b>{result.compare.policyText}</b>
              <span>{fmtPct(result.compare.equity)}</span>
              <span className={s.mono} style={{ color: result.compare.delta >= 0 ? 'var(--ok)' : 'var(--danger)' }}>
                {result.compare.delta >= 0 ? '+' : '−'}{Math.abs(result.compare.delta * 100).toFixed(1)}%{result.compare.se != null ? ` ± ${(result.compare.se * 100).toFixed(1)}` : ''}
              </span>
              <span className={s.faint}>same random numbers for both policies</span>
            </div>
          )}
          {(qs.includes('tiers') || qs.includes('eqDist')) && (
            <div className={s.section}>
              <div className={s.sectionTitle}>
                <span className={s.micro}>{qs.includes('eqDist') && result.eqDist ? `Equity distribution (P1 vs each ${result.players.length > 2 ? 'P2 hand, the others averaged over' : 'opponent hand'})` : 'Final-tier histogram'}</span>
                <span className={s.row}>
                  {qs.includes('eqDist') && result.eqDist && <Segmented size="sm" ariaLabel="Absolute or cumulative" value={eqCum ? 'cum' : 'abs'} options={[{ value: 'abs', label: 'Abs' }, { value: 'cum', label: 'Cum' }]} onChange={(v) => setEqCum(v === 'cum')} />}
                  {onView && <Segmented size="sm" ariaLabel="Graph or table (W)" value={view} options={[{ value: 'graph', label: 'Graph', kbd: 'W' }, { value: 'table', label: 'Table' }]} onChange={onView} />}
                </span>
              </div>
              {qs.includes('eqDist') && result.eqDist ? <EqDist bins={result.eqDist.bins} cum={eqCum} table={view === 'table'} />
                : <Tiers result={result} labels={tierLabels} table={view === 'table'} />}
            </div>
          )}
          {result.bestDiscard && result.bestDiscard.length > 0 && <BestDiscard rows={result.bestDiscard} />}
          {result.classTable && result.classTable.length > 0 && (
            <div className={s.section}>
              <span className={s.micro}>Class table · P1 classes vs P2</span>
              <div className={s.bars}>
                {result.classTable.map((c) => (
                  <div key={c.key} className={s.barRow}>
                    <span className={s.barLabel}>{classLabel?.(c.key) ?? c.key}</span>
                    <span className={s.barTrack}><span className={s.barFill} style={{ width: `${c.equity * 100}%`, ['--p-color' as string]: playerColor(0) }} /></span>
                    <span className={s.num}>{fmtPct(c.equity)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {children}
        </div>
      )}
      <div className={s.resultTools}>
        <Button size="sm" variant="ghost" onClick={() => setShowQuery((x) => !x)}>{showQuery ? 'Hide query' : 'Show query'}</Button>
        <span className={s.resultToolsRight}>
          {onCopyText && <Button size="sm" variant="ghost" icon="copy" onClick={onCopyText}>Copy as text</Button>}
          {onCopyLink && <Button size="sm" variant="ghost" icon="link" kbd="Y" onClick={onCopyLink}>Copy link</Button>}
          {onTrain && <Button size="sm" variant="secondary" onClick={onTrain}>Train ▸</Button>}
        </span>
      </div>
      {showQuery && queryText && <div className={s.queryBox} data-test="query-text">{queryText}</div>}
    </div>
  );
}

function Tiers({ result, labels, table }: { result: EquityResult; labels: string[]; table: boolean }) {
  const n = Math.max(0, ...result.players.map((p) => p.tiers?.length ?? 0));
  if (n === 0) return <span className={s.faint} style={{ fontSize: 'var(--fs-sm)' }}>No tier histogram in this result.</span>;
  const norm = result.players.map((p) => { const t = p.tiers ?? []; const tot = t.reduce((a, b) => a + b, 0) || 1; return t.map((x) => x / tot); });
  if (table) {
    return (
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th>Final tier</th>{result.players.map((_, i) => <th key={i}>P{i + 1}</th>)}{result.players.map((_, i) => <th key={`c${i}`}>P{i + 1} ≤</th>)}</tr></thead>
          <tbody>
            {Array.from({ length: n }, (_, t) => (
              <tr key={t}>
                <td>{labels[t] ?? `m${t}`}</td>
                {norm.map((v, i) => <td key={i}>{fmtPct(v[t] ?? 0)}</td>)}
                {norm.map((v, i) => <td key={`c${i}`}>{fmtPct(v.slice(0, t + 1).reduce((a, b) => a + b, 0))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const max = Math.max(1e-9, ...norm.flat());
  return (
    <div className={s.histos}>
      {norm.map((v, i) => (
        <div key={i} className={s.histo} style={{ ['--p-color' as string]: playerColor(i) }}>
          <span className={s.micro}>P{i + 1}</span>
          <div className={s.bars} role="img" aria-label={`P${i + 1} final-tier histogram`}>
            {v.map((x, t) => (
              <div key={t} className={s.barRow}>
                <span className={s.barLabel} title={labels[t]}>{labels[t] ?? `m${t}`}</span>
                <span className={s.barTrack}><span className={s.barFill} style={{ width: `${(x / max) * 100}%` }} /></span>
                <span className={s.num}>{fmtPct(x)}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function EqDist({ bins, cum, table }: { bins: number[]; cum: boolean; table: boolean }) {
  const vals = cum ? bins.map((_, i) => bins.slice(0, i + 1).reduce((a, b) => a + b, 0)) : bins;
  const max = Math.max(1e-9, ...vals);
  const label = (i: number) => `${i * 5}–${i * 5 + 5}%`;
  if (table) {
    return (
      <div className={s.tableWrap}><table className={s.table}><thead><tr><th>P1 equity</th><th>{cum ? 'Share ≤' : 'Share'}</th></tr></thead>
        <tbody>{vals.map((v, i) => <tr key={i}><td>{label(i)}</td><td>{fmtPct(v)}</td></tr>)}</tbody></table></div>
    );
  }
  return (
    <div className={s.bars} role="img" aria-label="Equity distribution of P1" style={{ ['--p-color' as string]: playerColor(0) }}>
      {vals.map((v, i) => (
        <div key={i} className={s.barRow}>
          <span className={s.barLabel}>{label(i)}</span>
          <span className={s.barTrack}><span className={s.barFill} style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className={s.num}>{fmtPct(v)}</span>
        </div>
      ))}
    </div>
  );
}

function BestDiscard({ rows }: { rows: NonNullable<EquityResult['bestDiscard']> }) {
  const byK = new Map<number, typeof rows>();
  for (const r of rows) byK.set(r.k, [...(byK.get(r.k) ?? []), r]);
  const bestOf = new Map<number, number>();
  for (const [k, list] of byK) bestOf.set(k, Math.max(...list.map((r) => r.equity)));
  const overall = Math.max(...rows.map((r) => r.equity));
  const hasP = rows.some((r) => r.pAtMost != null);
  return (
    <div className={s.section}>
      <span className={s.micro}>Best discard · P1 ({rows.length} options) · which cards is a card-model ranking</span>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th>Draw</th><th>Keep</th><th>Discard</th><th>Equity</th><th>±SE</th>{hasP && <th>P(≤ target)</th>}</tr></thead>
          <tbody>
            {[...byK.entries()].sort((a, b) => a[0] - b[0]).flatMap(([k, list]) => [...list].sort((a, b) => b.equity - a.equity).map((r, j) => (
              <tr key={`${k}-${j}`} data-best={r.equity === bestOf.get(k) ? '' : undefined}>
                <td>{j === 0 ? (k === 0 ? 'Pat' : `Draw ${k}`) : ''}{r.equity === overall && j === 0 ? ' ◆' : ''}</td>
                <td className={s.mono}>{r.keep.join(' ') || '—'}</td>
                <td className={s.mono}>{r.discard.join(' ') || '—'}</td>
                <td>{fmtPct(r.equity)}</td>
                <td>{r.se != null ? `±${(r.se * 100).toFixed(2)}` : '—'}</td>
                {hasP && <td>{r.pAtMost != null ? fmtPct(r.pAtMost) : '—'}</td>}
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
