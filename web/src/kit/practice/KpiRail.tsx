// KpiRail (SPEC §2.9.7): the right-rail session tiles. Score (with the score sparkline), Avg freq diff, EV loss
// bb/100 decisions (EV-graded only; denominator in the tooltip), EV loss % pot, Avg EV loss per mistake, Mistakes /
// 100 decisions, Streak; grade counts (glyph + number) and Unscored by reason; Hands and Decisions (EV / freq split).
// Labels wrap to two lines (never truncated) and carry the full name in a tooltip. In a frequency-graded drill the
// EV tiles are replaced by one line saying why there is no EV. ↺ clears the current session's counters only (the
// route shows the confirm toast with Undo). Owner: WP5.
import type { Grade, SessionRecord } from '@contracts';
import { fmtMinus, sessionKpis } from '@domain';
import { GRADE_META, IconButton, SparkLine, Tooltip } from '@ds';
import { unscoredSummary } from './labels.ts';
import { fmtScore } from './score.ts';
import s from './practice.module.css';

export { unscoredSummary } from './labels.ts';

export interface KpiRailProps {
  session: SessionRecord | null; onReset?(): void; scores?: number[]; streak?: number; bestStreak?: number; showStreak?: boolean;
  /** The drill's grading kind: 'freq' hides the EV tiles (no per-class EV exists). */
  grading?: 'ev' | 'freq' | 'mixed';
}

const GRADES: Grade[] = ['best', 'good', 'slip', 'miss', 'blunder', 'off'];
/** Frequency grading has no Miss / Blunder tiers (§2.9.5); they are listed only if a count somehow exists. */
const FREQ_GRADES: Grade[] = ['best', 'good', 'slip', 'off'];
/** The grade counters the rail lists for a drill's grading kind (all six for EV and mixed grading). */
export function railGrades(grading: 'ev' | 'freq' | 'mixed', counts: Partial<Record<Grade, number>>): Grade[] {
  return grading === 'freq' ? GRADES.filter((g) => FREQ_GRADES.includes(g) || (counts[g] ?? 0) > 0) : GRADES;
}
const fx = (v: number | null, d = 1, suf = '') => (v == null ? '–' : `${v.toFixed(d)}${suf}`);

function Kpi({ label, full, value, sub, big }: { label: string; full: string; value: string; sub?: string; big?: boolean }) {
  return (
    <Tooltip content={full}>
      <div className={s.kpi} data-big={big ? '' : undefined} tabIndex={0} aria-label={`${full}: ${value}${sub ? `, ${sub}` : ''}`}>
        <span className={s.kpiLabel}>{label}</span>
        <span className={s.kpiValue}>{value}</span>
        {sub && <span className={s.kpiSub}>{sub}</span>}
      </div>
    </Tooltip>
  );
}

export function KpiRail({ session, onReset, scores = [], streak = 0, bestStreak = 0, showStreak = true, grading = 'ev' }: KpiRailProps) {
  if (!session) return <aside className={s.rail} aria-label="Session"><div className={s.railHead}>Session</div><p className={s.dim}>No session yet.</p></aside>;
  const k = sessionKpis(session);
  const unsc = unscoredSummary(session.unscored);
  const ev = grading !== 'freq' || k.gradedEv > 0;
  return (
    <aside className={s.rail} aria-label="Session statistics">
      <div className={s.railHead}>
        <span>Session</span>
        {onReset && <IconButton icon="retry" size="sm" label="Reset session counters (history is kept)" onClick={onReset} />}
      </div>
      <div className={s.railScore}>
        <Kpi big label="Score" full="Mean decision score, −100 to 100 (How grading works)" value={fmtScore(k.score)} />
        <SparkLine points={scores.slice(-40)} width={96} height={24} />
      </div>
      <div className={s.railGrid}>
        <Kpi label="Freq diff" full="Average frequency difference f* − f over graded decisions" value={k.avgFreqDiff == null ? '–' : `${(k.avgFreqDiff * 100).toFixed(1)}%`} />
        <Kpi label="Mistakes /100" full="Slip, Miss, Blunder and Off-strategy per 100 graded decisions" value={fx(k.mistakesPer100, 1)} />
        {ev && <Kpi label="EV loss /100" full={`EV loss in bb per 100 decisions (EV-graded only: ${k.gradedEv} in the denominator)`} value={fx(k.evLossPer100, 1)} />}
        {ev && <Kpi label="EV loss % pot" full="Mean EV loss as a share of the pot (EV-graded decisions)" value={k.evLossPctPot == null ? '–' : `${fmtMinus(k.evLossPctPot, 1)}%`} />}
        {ev && <Kpi label="Loss / mistake" full="Average EV loss per Miss or Blunder (bb)" value={fmtMinus(k.avgLossPerMistake, 2)} sub={k.avgLossPerMistake == null ? undefined : 'bb'} />}
        {showStreak && <Kpi label="Streak" full="Best or Good answers in a row" value={String(streak)} sub={`best ${bestStreak}`} />}
      </div>
      {!ev && <div className={s.railSmall}>EV metrics: none. This drill is frequency-graded (the solution stores no per-class EV).</div>}
      <div className={s.gradeCounts} aria-label="Grade counts">
        {railGrades(grading, session.grades).map((g) => (
          <span key={g} className={s.gradeCount} data-grade={g} title={GRADE_META[g].label}>
            <span aria-hidden>{GRADE_META[g].glyph}</span>
            <span className="visually-hidden">{GRADE_META[g].label}</span>
            <span className={s.mono}>{session.grades[g] ?? 0}</span>
          </span>
        ))}
      </div>
      <div className={s.railSmall}>
        Hands <span className={s.mono}>{session.hands}</span> · Decisions <span className={s.mono}>{session.decisions}</span>
        {' '}(<span title="EV-graded">EV {k.gradedEv}</span> / <span title="frequency-graded">freq {k.gradedFreq}</span>)
      </div>
      {k.unscored > 0 && <div className={s.railSmall}>Unscored: {k.unscored} ({unsc})</div>}
    </aside>
  );
}
