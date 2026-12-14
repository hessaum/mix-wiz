// Fixtures shown at `#/?gallery=1&kit=review` (SPEC §4.1, §7.3): HandsTable (grid at S / L density and the xs card
// list), LeakTable, LeakDrillDown, AnalysisView (analyzed and partial) and HandDetail, with synthetic data. Owner: WP6.
import { useMemo, useState } from 'react';
import type { DecisionRecord, HandRecord } from '@contracts';
import { computeLeaks, statKey } from '@domain';
import { AnalysisView, HandDetail, HandsTable, LeakDrillDown, LeakTable, type ReviewAnalysis } from '../index.ts';
import f from './fixtures.module.css';

const SOL = { family: 'hu' as const, game: 'deuce' as const, fmt: 'cash' as const, depth: 100, src: 'full' as const };
const T0 = Date.UTC(2026, 11, 4, 12, 0);

const OPEN = [{ key: 'open', label: 'Open to 2.5', freq: 0.62, ev: 0.41 }, { key: 'limp', label: 'Limp', freq: 0, ev: 0.12 }, { key: 'fold', label: 'Fold', freq: 0.38, ev: 0 }];
const DRAW = (pat: number) => [
  { key: 'pat', label: 'Pat', freq: pat, ev: 1.2 }, { key: 'd1', label: 'Draw 1', freq: 1 - pat, ev: 1.25 - pat * 0.3 },
  { key: 'd2', label: 'Draw 2', freq: 0, ev: 0.2 }, { key: 'd3', label: 'Draw 3', freq: 0, ev: -0.5 },
];
const FACING = [{ key: 'raise:13', label: 'Raise to 13', freq: 0.05, ev: 1.1 }, { key: 'call', label: 'Call 4.1', freq: 0.35, ev: 0.4 }, { key: 'fold', label: 'Fold', freq: 0.6, ev: 0 }];

function dec(p: Partial<DecisionRecord> & Pick<DecisionRecord, 'tokens' | 'chosen' | 'options' | 'rowKey'>): DecisionRecord {
  const best = p.options.reduce((a, o) => (o.freq > a.freq ? o : a), p.options[0]);
  return {
    solKey: 'hu:deuce:cash:100:full', nodeId: `n${p.tokens.length}`, street: 'pre', seat: 0, gradedAs: p.chosen, target: best.key,
    grade: 'best', basis: 'ev', score: 100, lossBb: 0, lossPct: 0, freqDiff: 0, decisionType: 'bet', potBb: 1.5, offPath: 'on', ms: 0, ...p,
  };
}

function hand(i: number, cards: string[], cls: string, opts: { pat: boolean; loss: number; fold?: boolean; net: number }): HandRecord {
  const d0 = dec({ tokens: [], chosen: 'open', options: OPEN, rowKey: cls });
  const d1 = dec({
    tokens: ['r', 'c', 'd2'], chosen: opts.pat ? 'pat' : 'd1', options: DRAW(opts.pat ? 0.3 : 0.7), rowKey: cls, street: 'draw1', decisionType: 'draw', potBb: 5.5,
    grade: opts.loss > 0.2 ? 'miss' : opts.loss > 0 ? 'slip' : 'best', score: opts.loss > 0.2 ? -40 : opts.loss > 0 ? 0 : 100, lossBb: opts.loss, lossPct: opts.loss / 5.5,
  });
  const d2 = dec({
    tokens: ['r', 'c', 'd2', opts.pat ? 'p' : 'd1', 'b75'], chosen: opts.fold ? 'fold' : 'call', options: FACING, rowKey: 'm4', street: 'bet1', potBb: 9.6,
    grade: opts.fold ? 'best' : 'slip', score: opts.fold ? 100 : 0, lossBb: opts.fold ? 0 : 0.08, lossPct: 0.01,
  });
  const kept = cards.slice(0, 4);
  const draws = opts.pat ? [] : [{ round: 1, discarded: [cards[4]], drawn: ['3d'] }];
  return {
    id: `fx_${i}`, source: 'practice', sessionId: 's_fx', idx: i, sol: SOL, seed: i, heroSeat: 0, heroCards: opts.pat ? cards : [...kept, '3d'], heroClassStart: cls,
    draws, villains: [{ seat: 1, classLabel: '', drawCounts: [2] }], decisions: [d0, d1, d2],
    end: opts.fold ? { kind: 'fold', heroNetBb: -2.5, text: 'You fold' } : { kind: 'showdown', heroNetBb: opts.net, text: 'Showdown' }, at: T0 + i * 60_000, ...(i === 1 ? { starred: true } : {}),
  };
}

const HANDS: HandRecord[] = [
  hand(0, ['9s', '7d', '5c', '4h', '2c'], 'pat9', { pat: true, loss: 0, net: 9.6 }),
  hand(1, ['Ts', '7d', '5c', '4h', '2c'], 'pat10', { pat: true, loss: 0.45, fold: true, net: -2.5 }),
  hand(2, ['8s', '7d', '4c', '2h', 'Kc'], 'draw1_8', { pat: false, loss: 0, net: -6.6 }),
  hand(3, ['9s', '6d', '4c', '2h', 'Qc'], 'draw1_9', { pat: false, loss: 0.12, net: 6.6 }),
];

const ANALYZED: ReviewAnalysis = {
  hand: { ...HANDS[0], id: 'fx_m', source: 'manual', status: 'analyzed' }, status: 'analyzed', reasons: [], graded: 2, heroSteps: 2,
  steps: [
    { lineIdx: 0, token: 'r', isHero: true, outside: false, offPath: 'on', graded: true, decision: HANDS[0].decisions[0] },
    { lineIdx: 1, token: 'c', isHero: false, outside: false, offPath: 'on', graded: false, action: { label: 'Call 2.5' } },
    { lineIdx: 2, token: 'd2', isHero: false, outside: false, offPath: 'on', graded: false, action: { label: 'Draw 2' } },
    { lineIdx: 3, token: 'p', isHero: true, outside: false, offPath: 'on', graded: true, decision: HANDS[0].decisions[1] },
    { lineIdx: 4, token: 'b70', isHero: false, outside: false, offPath: 'on', graded: false, matchedSize: 'Bet 75% (you: 70%)', action: { label: 'Bet 7.2 (75% pot)' } },
  ],
};
const PARTIAL: ReviewAnalysis = {
  hand: { ...HANDS[0], id: 'fx_p', source: 'manual', status: 'partial', decisions: [HANDS[0].decisions[0]], partialReason: 'off-path (BB never stands pat in a single-raised pot)' },
  status: 'partial', reasons: ['off-path (BB never stands pat in a single-raised pot)'], graded: 1, heroSteps: 1,
  steps: [
    { lineIdx: 0, token: 'r', isHero: true, outside: false, offPath: 'on', graded: true, decision: HANDS[0].decisions[0] },
    { lineIdx: 1, token: 'c', isHero: false, outside: false, offPath: 'on', graded: false, action: { label: 'Call 2.5' } },
    { lineIdx: 2, token: 'p', isHero: false, outside: false, offPath: 'on', graded: false, action: { label: 'Pat' } },
  ],
};

export default function ReviewFixtures() {
  const [sel, setSel] = useState<string | undefined>('fx_1');
  const [checked, setChecked] = useState<Set<string>>(new Set(['fx_2']));
  const [step, setStep] = useState(1);
  const rows = useMemo(() => computeLeaks(HANDS, { mode: 'absolute', minSample: 30 }), []);
  const [stat, setStat] = useState(rows.find((r) => r.stat === 'pat') ? 'pat/all' : undefined);
  const row = rows.find((r) => statKey(r.stat, r.scope) === stat) ?? rows[0];
  const byId = useMemo(() => new Map(HANDS.map((h) => [h.id, h])), []);
  const noop = () => {};
  const onCheck = (ids: string[], on: boolean) => setChecked((c) => { const n = new Set(c); ids.forEach((x) => (on ? n.add(x) : n.delete(x))); return n; });
  return (
    <div className={f.page} data-test="review-fixtures">
      <section className={f.sec}><h2 className={f.h}>HandsTable · density M, sort EV loss desc</h2>
        <HandsTable hands={HANDS} selected={sel} onSelect={setSel} checked={checked} onCheck={onCheck} onStar={noop} sort={{ key: 'evloss', dir: 'desc' }} onSort={noop} density="M" />
      </section>
      <section className={f.sec}><h2 className={f.h}>HandsTable · density S with Freq diff and Status columns</h2>
        <HandsTable hands={HANDS.slice(0, 2)} onSelect={setSel} density="S" columns={['time', 'solution', 'seat', 'class', 'line', 'result', 'worst', 'evloss', 'freqdiff', 'status']} />
      </section>
      <section className={f.sec}><h2 className={f.h}>HandsTable · xs card list</h2>
        <div className={f.narrow}><HandsTable hands={HANDS.slice(0, 2)} selected={sel} onSelect={setSel} cards onCheck={onCheck} checked={checked} onStar={noop} /></div>
      </section>
      <section className={f.sec}><h2 className={f.h}>HandsTable · empty</h2>
        <HandsTable hands={[]} onSelect={noop} empty="No hands match these filters." />
      </section>
      <section className={f.sec}><h2 className={f.h}>LeakTable · absolute</h2>
        <LeakTable rows={rows} mode="absolute" deviation="all" selected={stat} onSelect={(r) => setStat(statKey(r.stat, r.scope))} onStudy={noop} onDrill={noop} game="deuce" />
      </section>
      {row && (
        <section className={f.sec}><h2 className={f.h}>LeakDrillDown</h2>
          <LeakDrillDown row={row} facing={row.scope} onFacing={(x) => setStat(statKey(row.stat, x))} onReplay={noop} onShowAll={noop} hands={byId} game="deuce" onStudyDecision={noop} onDrillDecision={noop} />
        </section>
      )}
      <section className={f.sec}><h2 className={f.h}>AnalysisView · analyzed with a matched size</h2><AnalysisView result={ANALYZED} onOpen={noop} /></section>
      <section className={f.sec}><h2 className={f.h}>AnalysisView · partially analyzed</h2><AnalysisView result={PARTIAL} /></section>
      <section className={f.sec}><h2 className={f.h}>HandDetail · stale solution</h2>
        <div className={f.side}>
          <HandDetail hand={HANDS[1]} step={step} onStep={setStep} expanded={false} stale position={{ index: 1, total: 4 }} onExpand={noop} onClose={noop}
            onStar={noop} onDelete={noop} onCopyLink={noop} onPrev={noop} onNext={noop} onStudy={noop} onDrill={noop} />
        </div>
      </section>
    </div>
  );
}
