// End-of-session summary modal (SPEC §2.9.7): score, grade distribution bar, unscored by reason, Worst 3 / Best 3
// decisions (with their loss) and [Rewind] [Study] [+ Drill], Retry all mistakes, Review all, Run again, per-street
// and draw-vs-bet splits. Every decision carries the hero's cards at decision time (not the hand's final cards).
import type { DecisionRecord, Drill, Grade } from '@contracts';
import { fmtMinus, isMistake, sessionKpis, typeKpis } from '@domain';
import { Button, FreqBar, GRADE_META, INK_DARK, Modal } from '@ds';
import { GradeChip, decisionWhere, streetText, unscoredSummary, fmtScore } from '@kit/practice';
import type { SessionView } from './engine/session.ts';
import { decisionLoss, rankDecisions } from './shared.ts';
import s from './practice.module.css';

const GRADES: Grade[] = ['best', 'good', 'slip', 'miss', 'blunder', 'off'];
type Spot = Extract<Drill['start'], { kind: 'spots' }>['spots'][number];
export interface SummaryItem { d: DecisionRecord; cards: string[] | null; seed?: number }

export function GradeBar({ grades, label }: { grades: Partial<Record<Grade, number>>; label: string }) {
  return (
    <FreqBar
      height={18}
      segments={GRADES.map((g) => ({ key: g, value: grades[g] ?? 0, color: GRADE_META[g].hex, ink: INK_DARK, label: `${GRADE_META[g].glyph} ${GRADE_META[g].label}` }))}
      ariaLabel={`${label}: ${GRADES.map((g) => `${GRADE_META[g].label} ${grades[g] ?? 0}`).join(', ')}`}
    />
  );
}

const spotOf = (it: SummaryItem): Spot => ({ solKey: it.d.solKey, tokens: it.d.tokens, rowKey: it.d.rowKey || undefined, hand: it.cards?.join('') ?? undefined, seed: it.seed });

export function SessionSummary({ view, items, onClose, onRunAgain, onReview, onRetryMistakes, onRewind, onStudy, onDrill }: {
  view: SessionView; items: SummaryItem[]; onClose(): void; onRunAgain(): void; onReview(): void; onRetryMistakes(spots: Spot[]): void;
  onRewind(spot: Spot): void; onStudy(it: SummaryItem): void; onDrill(it: SummaryItem): void;
}) {
  const r = view.record;
  const k = sessionKpis(r);
  const { worst, best } = rankDecisions(items.map((x) => x.d));
  const itemOf = (d: DecisionRecord) => items.find((x) => x.d === d) as SummaryItem;
  const mistakes: Spot[] = items.filter((x) => isMistake(x.d.grade)).map(spotOf);
  const family = r.drill.sol.family;
  const streets = new Map<string, { n: number; score: number }>();
  for (const { d } of items) if (d.score != null && d.unscored !== 'hinted') { const e = streets.get(d.street) ?? { n: 0, score: 0 }; e.n++; e.score += d.score; streets.set(d.street, e); }
  const draw = typeKpis(r, 'draw');
  const bet = typeKpis(r, 'bet');
  const row = (d: DecisionRecord, i: number) => {
    const it = itemOf(d);
    const loss = decisionLoss(d);
    return (
      <li key={i} className={s.sumRow}>
        {/* one template for Worst and Best rows: grade · action · loss on line 1; where (class) and the actions,
            right-aligned, on line 2 */}
        <div className={s.sumRowMain}>
          {d.grade && <GradeChip grade={d.grade} basis={d.basis} lossBb={d.lossBb} lossPct={d.lossPct} />}
          <span className={s.sumAction}>{d.options.find((o) => o.key === d.chosen)?.label ?? d.gradedAs}</span>
          {loss && <span className={s.num}>{loss}</span>}
        </div>
        <div className={s.sumRowActs}>
          <span className={`${s.dim} ${s.sumWhere}`}>{decisionWhere(d)}</span>
          <Button size="sm" icon="undo" onClick={() => onRewind(spotOf(it))} title="Replay this decision with the same hand">Rewind</Button>
          <Button size="sm" onClick={() => onStudy(it)}>Study</Button>
          <Button size="sm" onClick={() => onDrill(it)}>+ Drill</Button>
        </div>
      </li>
    );
  };
  return (
    // Initial focus goes to the (non-actionable) summary body, not to Close or a footer button: the user has been
    // pressing Space after every hand, and a focused button would turn the next Space into Close / Run again.
    <Modal open title="Session complete" size="lg" onClose={onClose} initialFocus="[data-summary-body]"
      footer={<>
        <Button onClick={() => onRetryMistakes(mistakes)} disabled={mistakes.length === 0} disabledReason="No mistakes to retry">Retry all mistakes ({mistakes.length})</Button>
        <Button onClick={onReview}>Review all</Button>
        <Button variant="primary" onClick={onRunAgain}>Run again</Button>
      </>}>
      <div className={s.summary} tabIndex={-1} data-summary-body="">
        <div className={s.sumTop}>
          <div><div className={s.dim}>Score</div><div className={s.bigNum}>{fmtScore(k.score)}</div></div>
          <div><div className={s.dim}>Avg freq diff</div><div className={s.bigNum}>{k.avgFreqDiff == null ? '–' : `${(k.avgFreqDiff * 100).toFixed(1)}%`}</div></div>
          <div><div className={s.dim}>EV loss bb/100 dec</div><div className={s.bigNum}>{fmtMinus(k.evLossPer100, 1)}</div></div>
          <div><div className={s.dim}>Hands · decisions</div><div className={s.bigNum}>{r.hands} · {r.decisions}</div></div>
        </div>
        <GradeBar grades={r.grades} label="Grade distribution" />
        {k.unscored > 0 && <p className={s.dim}>Unscored: {k.unscored} ({unscoredSummary(r.unscored)})</p>}
        <div className={s.sumCols}>
          <section><h3 className={s.h3}>Worst 3</h3>{worst.length ? <ul className={s.sumList}>{worst.map(row)}</ul> : <p className={s.dim}>No losing decisions.</p>}</section>
          <section><h3 className={s.h3}>Best 3</h3>{best.length ? <ul className={s.sumList}>{best.map(row)}</ul> : <p className={s.dim}>No graded decisions.</p>}</section>
        </div>
        <div className={s.sumCols}>
          <section>
            <h3 className={s.h3}>By street</h3>
            <table className={s.miniTable}><thead><tr><th>Street</th><th>Graded</th><th>Score</th></tr></thead><tbody>{[...streets].map(([st, e]) => <tr key={st}><td>{streetText(family, st)}</td><td className={s.num}>{e.n}</td><td className={s.num}>{fmtScore(e.score / e.n)}</td></tr>)}</tbody></table>
          </section>
          <section>
            <h3 className={s.h3}>Draw | Bet</h3>
            <table className={s.miniTable}>
              <thead><tr><th /><th>Draw</th><th>Bet</th></tr></thead>
              <tbody>
                <tr><td>Graded</td><td className={s.num}>{draw.graded}</td><td className={s.num}>{bet.graded}</td></tr>
                <tr><td>Score</td><td className={s.num}>{fmtScore(draw.score)}</td><td className={s.num}>{fmtScore(bet.score)}</td></tr>
                <tr><td>Freq diff</td><td className={s.num}>{draw.avgFreqDiff == null ? '–' : `${(draw.avgFreqDiff * 100).toFixed(1)}%`}</td><td className={s.num}>{bet.avgFreqDiff == null ? '–' : `${(bet.avgFreqDiff * 100).toFixed(1)}%`}</td></tr>
                <tr><td>Mistakes /100</td><td className={s.num}>{draw.mistakesPer100?.toFixed(1) ?? '–'}</td><td className={s.num}>{bet.mistakesPer100?.toFixed(1) ?? '–'}</td></tr>
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </Modal>
  );
}
