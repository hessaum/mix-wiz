// Sessions `#/practice/sessions` (SPEC §2.9.1a): one expandable row per session (newest first): drill, date, hands,
// score, avg freq diff, EV loss bb/100 decisions, grade distribution bar, unscored by reason. Expanded: per-street
// and draw-vs-bet split and the worst 3 decisions; [Show hands] [Run again (same seed)] [Run again (new seed)].
import { useState } from 'react';
import type { SessionRecord } from '@contracts';
import { useRouter } from '@app';
import { fmtMinus, sessionKpis, typeKpis } from '@domain';
import { Button, EmptyState, Icon, IconButton, Skeleton } from '@ds';
import { GradeChip, decisionWhere, plural, streetText, unscoredSummary, fmtScore } from '@kit/practice';
import { GradeBar } from './SessionSummary.tsx';
import { dropLive } from './liveSession.ts';
import { decisionLoss, drillRefOf, fmtDate, rankDecisions, useHands, useSessions } from './shared.ts';
import s from './practice.module.css';

function Expanded({ x }: { x: SessionRecord }) {
  const { navigate } = useRouter();
  const { hands, loading } = useHands({ sessionId: x.id });
  const ds = hands.flatMap((h) => h.decisions);
  const { worst } = rankDecisions(ds);
  const streets = new Map<string, { n: number; score: number; loss: number }>();
  for (const d of ds) if (d.score != null && d.unscored == null) { const e = streets.get(d.street) ?? { n: 0, score: 0, loss: 0 }; e.n++; e.score += d.score; e.loss += d.lossBb ?? 0; streets.set(d.street, e); }
  const draw = typeKpis(x, 'draw');
  const bet = typeKpis(x, 'bet');
  const ref = drillRefOf(x.drill);
  return (
    <div className={s.expanded}>
      <div className={s.sumCols}>
        <section>
          <h3 className={s.h3}>By street</h3>
          {loading ? <Skeleton shape="line" rows={3} /> : (
            <table className={s.miniTable}><thead><tr><th>Street</th><th>n</th><th>Score</th><th>EV loss</th></tr></thead>
              <tbody>{[...streets].map(([st, e]) => <tr key={st}><td>{streetText(x.drill.sol.family, st)}</td><td className={s.mono}>{e.n}</td><td className={s.mono}>{fmtScore(e.score / e.n)}</td><td className={s.mono}>{fmtMinus(e.loss, 2)}</td></tr>)}</tbody></table>
          )}
        </section>
        <section>
          <h3 className={s.h3}>Draw | Bet</h3>
          <table className={s.miniTable}><thead><tr><th /><th>Draw</th><th>Bet</th></tr></thead>
            <tbody>
              <tr><td>Graded</td><td className={s.mono}>{draw.graded}</td><td className={s.mono}>{bet.graded}</td></tr>
              <tr><td>Score</td><td className={s.mono}>{fmtScore(draw.score)}</td><td className={s.mono}>{fmtScore(bet.score)}</td></tr>
              <tr><td>Freq diff</td><td className={s.mono}>{draw.avgFreqDiff == null ? '–' : `${(draw.avgFreqDiff * 100).toFixed(1)}%`}</td><td className={s.mono}>{bet.avgFreqDiff == null ? '–' : `${(bet.avgFreqDiff * 100).toFixed(1)}%`}</td></tr>
            </tbody>
          </table>
        </section>
        <section>
          <h3 className={s.h3}>Worst 3</h3>
          {worst.length ? <ul className={s.sumList}>{worst.map((d, i) => (
            <li key={i} className={s.sumRow}>{d.grade && <GradeChip grade={d.grade} basis={d.basis} lossBb={d.lossBb} lossPct={d.lossPct} />}<span>{d.options.find((o) => o.key === d.chosen)?.label ?? d.gradedAs}</span>{decisionLoss(d) && <span className={s.num}>{decisionLoss(d)}</span>}<span className={s.dim}>{decisionWhere(d)}</span></li>
          ))}</ul> : <p className={s.dim}>{loading ? 'Loading…' : 'No losing decisions.'}</p>}
        </section>
      </div>
      <div className={s.fbButtons}>
        <Button size="sm" onClick={() => navigate({ area: 'review', page: 'hands', params: { f: `session:${x.id}` } })}>Show hands</Button>
        <Button size="sm" onClick={() => { dropLive(); navigate({ area: 'practice', page: 'play', drill: ref, seed: x.seed }); }}>Run again (same seed)</Button>
        <Button size="sm" onClick={() => { dropLive(); navigate({ area: 'practice', page: 'play', drill: ref, seed: (Math.random() * 2 ** 31) >>> 0 }); }}>Run again (new seed)</Button>
      </div>
    </div>
  );
}

export function SessionRows({ sessions }: { sessions: SessionRecord[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (sessions.length === 0) return <p className={s.dim}>No sessions yet.</p>;
  return (
    <ul className={s.sessionList}>
      {sessions.map((x) => {
        const k = sessionKpis(x);
        const isOpen = open === x.id;
        const unsc = unscoredSummary(x.unscored);
        return (
          <li key={x.id} className={s.sessionItem}>
            <div className={s.sessionGrid}>
              <button type="button" className={s.expandBtn} aria-expanded={isOpen} aria-controls={`sess-${x.id}`} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${x.drill.name}, ${fmtDate(x.startedAt)}`} onClick={() => setOpen(isOpen ? null : x.id)}>
                <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} />
              </button>
              <span className={s.sessionName}>{x.drill.name}</span>
              <span className={s.mono}>{fmtDate(x.startedAt)}</span>
              <span>{plural(x.hands, 'hand')}</span>
              <span>Score <span className={s.mono}>{fmtScore(k.score)}</span></span>
              <span className={s.hideXs}>Freq diff <span className={s.mono}>{k.avgFreqDiff == null ? '–' : `${(k.avgFreqDiff * 100).toFixed(1)}%`}</span></span>
              <span className={s.hideXs}>EV loss {k.evLossPer100 == null ? <span className={s.dim}>– (freq-graded)</span> : <><span className={s.mono}>{fmtMinus(k.evLossPer100, 1)}</span> bb/100 dec</>}</span>
              <span className={s.gradeMini}><GradeBar grades={x.grades} label={`Grades of ${x.drill.name}`} /></span>
              <span className={s.dim}>{unsc ? `Unscored: ${unsc}` : ''}</span>
            </div>
            {isOpen && <div id={`sess-${x.id}`}><Expanded x={x} /></div>}
          </li>
        );
      })}
    </ul>
  );
}

export default function Sessions() {
  const { navigate } = useRouter();
  const { sessions, loading } = useSessions(1000);
  return (
    <div className={s.page}>
      <header className={s.homeTop}>
        <IconButton icon="chevron-left" size="sm" label="Practice home" onClick={() => navigate({ area: 'practice', page: 'home' })} />
        <h1 className={s.h1}>Sessions</h1>
        <span className={s.spacer} />
        <Button icon="chart" onClick={() => navigate({ area: 'practice', page: 'stats' })}>Stats</Button>
      </header>
      {loading ? <Skeleton shape="table" rows={6} /> : sessions.length === 0
        ? <EmptyState icon="play" title="No sessions yet" body="Finished practice hands are saved here." action={{ label: 'Practice home', run: () => navigate({ area: 'practice', page: 'home' }) }} />
        : <SessionRows sessions={sessions} />}
    </div>
  );
}
