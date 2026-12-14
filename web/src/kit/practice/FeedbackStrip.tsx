// FeedbackStrip (SPEC §2.9.4): the verdict of one practice decision. Grade chip (or the unscored reason), EV loss,
// "You: …" with the solver's frequency for it, the target (RNG bucket when RNG is on), "Graded as: …" (Simple /
// Grouped resolution, count-mode kept cards), the solver mix bar with the user's choice outlined and the RNG marker,
// the EV list with its basis caption (§5.3; off-path class B dimmed and tagged, A / C "—"), the ≈ Close chip with its
// heuristic note, the ungraded Discard check, §5.4 estimate tags, and [Z Rewind] [S Study this spot] [+ Drill this]
// [Space Continue]. Announced politely to screen readers. Extra, optional detail beyond the frozen props comes in
// `detail`. Owner: WP5.
import type { EstimateTagProps, FeedbackStripProps, Unscored } from '@contracts';
import { fmtMinus, fmtPlusMinus } from '@domain';
import { Button, FreqBar } from '@ds';
import { EstimateTag } from '@kit/honest';
import { GradeChip, lossText } from './GradeChip.tsx';
import { fillsForKeys } from './actionKey.ts';
import s from './practice.module.css';

export interface FeedbackDetail {
  /** What the user clicked when it differs from the graded action (Simple / Grouped groups). */
  clicked?: string;
  /** "kept 8-5-3-2 (card-model pick)" (count mode) or "kept 7-5-4-2 (your pick)". */
  kept?: string | null;
  /** Hero row label for the solver line ("Pat 9"). */
  rowLabel?: string;
  /** Strategy is class-level (always true for Mix Wiz solutions; "class-level" tag). */
  classLevel?: boolean;
  /** Heuristic sentence for a close decision. */
  note?: string | null;
  /** Discard check text (ungraded), e.g. "best D1 throws 9♠". */
  discardCheck?: string | null;
  /** "Time ran out: auto-checked". */
  banner?: string | null;
  canRewind?: boolean;
  /** Key hint for Study (S, or G in the legacy preset). */
  studyKey?: string;
  continueLabel?: string;
  /** §5.3 EV basis caption of the family (EV families only), e.g. "net bb for the actor from the start of the hand …". */
  evBasis?: string | null;
  /** §5.4 estimate tags that apply to this decision (borrowed priors, model tiers, illustrative cards …). */
  tags?: { kind: EstimateTagProps['kind']; text: string; caption?: string }[];
  /** Frequency input: the submitted distribution (0..1 per option) and the action played from it. */
  dist?: number[] | null;
  played?: string | null;
  /** One-line extra facts (hu/pre draw note, real-card blocker tier). */
  facts?: string[];
}

export const UNSCORED_TEXT: Record<Unscored, string> = {
  revealed: 'Unscored: solution revealed',
  skipped: 'Unscored: skipped',
  offpath: 'Unscored: off the solver’s path',
  retried: 'Unscored: retried after Rewind',
  autopat: 'Unscored: forced pat',
  pruned: 'Unscored: pruned line',
  fallback: 'Unscored: your class has only a uniform fallback at this node',
  hinted: 'Unscored: hints were on',
  timeout: 'Unscored: time ran out',
};

/** §5.4 texts used by the strip. */
export const FREQ_GRADED_TEXT = 'Graded by frequency: this solution stores no per-class EV.';
export const DISCARD_CHOICE_TEXT = 'The solver chooses how many cards per class; which cards is a Mix Wiz card-model ranking.';
export const OFFPATH_EV_TEXT = 'off-path EV (vs raw profile, not an equilibrium value)';

const BASIS_SHORT = { ev: 'Graded by EV (class EV)', freq: 'Graded by frequency', freqInput: 'Graded by distance (frequency input)' } as const;
const pct = (x: number) => `${Math.round(x * 100)}`;
/** Frequency with one decimal below 10 % ("0.9%"), whole percent above. */
export const freqText = (x: number) => (x > 0 && x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);
const evText = (x: number) => fmtPlusMinus(x, 2);
/** A loss that rounds to 0.00 bb is not shown (a Best answer never reads "−0.00 bb"). */
export const visibleLoss = (lossBb: number | null | undefined) => lossBb != null && lossBb >= 0.005;

export function FeedbackStrip({ decision: d, onChange, onStudy, onDrill, onContinue, detail = {} }: FeedbackStripProps & { detail?: FeedbackDetail }) {
  const opt = (k: string) => d.options.find((o) => o.key === k);
  const freqInput = d.basis === 'freqInput' && !!detail.dist;
  const chosenOpt = opt(d.chosen);
  const chosenLabel = d.chosen ? detail.clicked ?? chosenOpt?.label ?? d.gradedAs : 'Skipped';
  const target = opt(d.target);
  const fills = fillsForKeys(d.options.map((o) => o.key));
  const segments = d.options.map((o, i) => ({ key: o.key, value: o.freq, color: fills[i].color, ink: fills[i].ink, label: o.label }));
  const hasMix = d.options.some((o) => o.freq > 0);
  const hasEv = d.options.some((o) => o.ev != null);
  const showGradedAs = !freqInput && !!d.chosen && (detail.kept || d.gradedAs !== chosenLabel || d.decisionType === 'draw');
  const loss = lossText(d.lossBb, d.lossPct);
  const f = chosenOpt?.freq ?? null;
  // the outlined segment is visible only above ~2 % of the bar
  const youVisible = !freqInput && !!d.chosen && f != null && f >= 0.02;
  const offB = d.offPath === 'B';
  const evDash = (d.offPath === 'A' || d.offPath === 'C') && !!detail.evBasis;
  const youText = freqInput
    ? `${d.options.map((o, i) => `${o.label} ${Math.round((detail.dist?.[i] ?? 0) * 100)}`).join(' · ')}${d.freqDiff != null ? ` (TVD ${d.freqDiff.toFixed(2)})` : ''}`
    : chosenLabel;
  return (
    <section className={s.feedback} aria-label="Feedback" data-grade={d.grade ?? 'unscored'}>
      <div aria-live="polite" className={s.fbLine}>
        <span className={s.fbTitle}>Feedback</span>
        {d.grade ? <GradeChip grade={d.grade} basis={d.basis} lossBb={d.lossBb} lossPct={d.lossPct} /> : <span className={s.unscored}>{d.unscored ? UNSCORED_TEXT[d.unscored] : 'Unscored'}</span>}
        {d.grade && d.unscored === 'hinted' && <span className={s.unscored}>hinted: excluded from stats by default</span>}
        {d.grade && loss && visibleLoss(d.lossBb) && <span className={s.num}>{loss}</span>}
        <span>
          You: <strong>{youText}</strong>
          {!freqInput && d.chosen && f != null && hasMix && <span className={s.dim}> (solver {freqText(f)})</span>}
        </span>
        {target && (
          <span>
            {d.rngRoll != null ? `Target (RNG ${d.rngRoll}): ` : 'Target: '}<strong>{target.label}</strong>
          </span>
        )}
        <span className={s.dim}>{BASIS_SHORT[d.basis]}</span>
        {d.score != null && <span className={s.dim}>Score <span className={s.num}>{fmtMinus(d.score, 1)}</span></span>}
      </div>
      {detail.banner && <div className={s.fbBanner} role="status">{detail.banner}</div>}
      {freqInput && detail.played && (
        <div className={s.fbLine}><span>Played (sampled from your mix): <strong>{detail.played}</strong></span></div>
      )}
      {showGradedAs && (
        <div className={s.fbLine}>
          <span>
            Graded as: <strong>{d.gradedAs}</strong>{detail.kept ? ` · ${detail.kept}` : ''}
            {detail.kept && /card-model pick/.test(detail.kept) && <EstimateTag kind="model" detail={DISCARD_CHOICE_TEXT} />}
          </span>
        </div>
      )}
      {hasMix && (
        <div className={s.fbSolver}>
          <span className={s.fbLabel}>
            Solver{detail.rowLabel ? ` (${detail.rowLabel}${detail.classLevel !== false ? ', class-level' : ''})` : ''}
          </span>
          <div className={s.fbBar}>
            <FreqBar
              segments={segments}
              height={22}
              outlineKey={youVisible ? d.chosen : undefined}
              markerAt={d.rngRoll}
              ariaLabel={`Solver mix: ${d.options.map((o) => `${o.label} ${pct(o.freq)}%`).join(', ')}`}
            />
          </div>
          <span className={s.dim} aria-hidden>{youVisible ? '▢ you' : ''}{d.rngRoll != null ? ' ▼ RNG' : ''}</span>
        </div>
      )}
      {(hasEv || evDash || d.close) && (
        <div className={s.fbLine}>
          {hasEv && (
            <span className={s.num} data-dim={offB ? '' : undefined}>
              EV {d.options.filter((o) => o.ev != null).map((o) => `${o.label} ${evText(o.ev as number)}`).join(' · ')}
            </span>
          )}
          {hasEv && offB && <span className={s.offTag}>{OFFPATH_EV_TEXT}</span>}
          {evDash && <span className={s.num}>EV — <span className={s.dim}>(off-path: no equilibrium EV here)</span></span>}
          {d.close && (
            <span className={s.closeChip}>
              ≈ Close: {opt(d.close.a)?.label ?? d.close.a} / {opt(d.close.b)?.label ?? d.close.b}
              {d.close.deltaBb != null ? ` (Δ ${fmtMinus(d.close.deltaBb, 2)} bb)` : ''}
            </span>
          )}
        </div>
      )}
      {hasEv && detail.evBasis && <p className={s.fbCaption}>EV basis: {detail.evBasis}</p>}
      {d.basis === 'freq' && <p className={s.fbCaption}>{FREQ_GRADED_TEXT}</p>}
      {d.close && detail.note && <div className={s.fbNote}><span className={s.noteTag}>heuristic note</span> {detail.note}</div>}
      {detail.discardCheck && (
        <div className={s.fbNote}>
          <span className={s.noteTag}>Discard check (ungraded)</span> {detail.discardCheck}
          <EstimateTag kind="model" detail={DISCARD_CHOICE_TEXT} />
        </div>
      )}
      {(detail.facts?.length || detail.tags?.length) ? (
        <div className={s.fbFacts}>
          {detail.facts?.map((t) => <span key={t}>{t}</span>)}
          {detail.tags?.map((t) => <span key={t.text}><EstimateTag kind={t.kind} detail={t.text} />{t.caption ? ` ${t.caption}` : ''}</span>)}
        </div>
      ) : null}
      <div className={s.fbButtons}>
        <Button size="sm" kbd="Z" icon="undo" onClick={onChange} disabled={detail.canRewind === false} disabledReason="Nothing to rewind">Rewind</Button>
        <Button size="sm" kbd={detail.studyKey ?? 'S'} onClick={onStudy}>Study this spot</Button>
        <Button size="sm" onClick={onDrill}>+ Drill this</Button>
        <Button size="sm" variant="primary" kbd="Space" onClick={onContinue}>{detail.continueLabel ?? 'Continue'}</Button>
      </div>
    </section>
  );
}
