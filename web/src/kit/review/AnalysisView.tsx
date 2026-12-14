// The result of analysing one hand (Wizard / Paste): status line and the graded steps. Owner: WP6.
import { GradeChip } from '@kit/practice';
import { Button } from '@ds';
import { GradeMark } from './GradeMark.tsx';
import { rowShort, seatOf, streetName } from './format.ts';
import type { ReviewAnalysis } from './types.ts';
import r from './review.module.css';
import s from './ReviewWizard.module.css';

export const STATUS_TEXT = { analyzed: 'Analyzed', partial: 'Partially analyzed', unsupported: 'Unsupported' } as const;
export const STATUS_TONE = { analyzed: 'ok', partial: 'warn', unsupported: 'bad' } as const;

export function statusLine(res: Pick<ReviewAnalysis, 'status' | 'reasons'>): string {
  const head = STATUS_TEXT[res.status];
  return res.status === 'analyzed' || res.reasons.length === 0 ? head : `${head}: ${res.reasons.join('; ')}`;
}

export function AnalysisView({ result, onOpen }: { result: ReviewAnalysis; onOpen?(id: string): void }) {
  const h = result.hand;
  const loss = h.decisions.reduce((a, d) => a + (d.grade && d.lossBb != null ? d.lossBb : 0), 0);
  const anyEv = h.decisions.some((d) => d.grade && d.basis === 'ev');
  return (
    <div className={s.analysis}>
      <div className={s.status} data-test="analysis-status" data-status={result.status} role="status">
        <span className={r.badge} data-tone={STATUS_TONE[result.status]}>{STATUS_TEXT[result.status]}</span>
        <span className={s.statusText}>{statusLine(result)}</span>
      </div>
      <p className={s.statusSub}>
        {result.graded} of {result.heroSteps} decision{result.heroSteps === 1 ? '' : 's'} graded
        {anyEv ? <> · EV loss <span className={r.mono}>{loss < 0.005 ? '0.00' : loss.toFixed(2)} bb</span></> : null}
        {h.status !== 'unsupported' && onOpen && <> · <Button size="sm" variant="ghost" onClick={() => onOpen(h.id)}>Open in Hands</Button></>}
      </p>
      <ol className={s.steps}>
        {result.steps.map((st) => {
          const d = st.decision;
          return (
            <li key={st.lineIdx} className={s.stepRow} data-hero={st.isHero ? '' : undefined} data-outside={st.outside ? '' : undefined}>
              <span className={`${r.mono} ${s.stepTok}`}>{st.token}</span>
              <span className={s.stepWho}>{st.isHero ? `${seatOf(h)} (you)` : 'Opponent'}</span>
              <span className={s.stepWhat}>
                {d ? <span>{streetName(h, d.street)} · <span className={r.dim}>{rowShort(h.sol.game, d.rowKey)}</span> · {d.options.find((o) => o.key === d.chosen)?.label ?? d.chosen}</span> : st.outside ? <span className={r.dim}>not in the solved tree</span> : st.action ? <span>{st.action.label}</span> : null}
                {st.matchedSize && <span className={s.matched}>matched size: {st.matchedSize}</span>}
              </span>
              <span className={s.stepGrade}>
                {d?.grade ? <GradeChip grade={d.grade} basis={d.basis} lossBb={d.lossBb} lossPct={d.lossPct} /> : st.preset ? <span className={r.dim}>Preset</span> : st.isHero ? <GradeMark grade={null} unscored={st.reason ?? d?.unscored} /> : null}
                {st.isHero && st.reason && <span className={s.reason}>{st.reason}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
