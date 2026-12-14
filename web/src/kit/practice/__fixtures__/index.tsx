// Fixtures shown at `#/?gallery=1&kit=practice` (SPEC §4.1, §7.3): PokerTable (HU count-mode draw, HU facing a bet
// with sizes, cards mode, multiway oval, Triple Draw Badugi class card), FeedbackStrip, GradeChip, KpiRail and
// HandReplayer with synthetic data. Owner: WP5.
import { useState } from 'react';
import type { ActionView, DecisionRecord, Grade, HandRecord, SessionRecord, TableSeat, TableState } from '@contracts';
import { FeedbackStrip, GradeChip, HandReplayer, KpiRail, PokerTable } from '../index.ts';
import f from './fixtures.module.css';

const A = (key: string, label: string, family: ActionView['family'], level: number): ActionView =>
  ({ key, token: key, label, short: label, family, level, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node', id: null } });
const DRAWS = [A('pat', 'Pat', 'draw', 0), A('d1', 'Draw 1', 'draw', 1), A('d2', 'Draw 2', 'draw', 2), A('d3', 'Draw 3', 'draw', 3)];
const seat = (idx: number, label: string, p: Partial<TableSeat> = {}): TableSeat =>
  ({ idx, label, stackBb: 97.5, investedBb: 2.5, isHero: false, folded: false, allIn: false, toAct: false, cards: null, drawCounts: [], ...p });

const huDraw: TableState = {
  seats: [seat(0, 'LP', { isHero: true, toAct: true, cards: ['9s', '7d', '5c', '4h', '2c'] }), seat(1, 'BB', { drawCounts: [2], lastAction: 'Draw 2' })],
  pot: 5.5, toCall: 0, line: [{ seat: 0, label: 'Open 2.5', street: 'pre' }, { seat: 1, label: 'Call', street: 'pre' }, { seat: 1, label: 'Draw 2', street: 'draw1' }],
  heroCards: ['9s', '7d', '5c', '4h', '2c'], discards: [false, false, false, false, false], actions: DRAWS, phase: 'draw', street: 'draw1', drawInput: 'count',
};
const huBet: TableState = {
  ...huDraw, phase: 'bet', street: 'bet1', toCall: 2, pot: 5.5, drawInput: 'cards',
  actions: [A('fold', 'Fold', 'fold', 0), A('call', 'Call 2', 'passive', 0), A('raise:50', 'Raise 6 (50% pot)', 'aggressive', 2), A('raise:100', 'Raise 9.5 (100% pot)', 'aggressive', 4), A('allin', 'All-in 97.5', 'allin', 6)],
  seats: [seat(0, 'LP', { isHero: true, toAct: true, cards: huDraw.heroCards, drawCounts: [1] }), seat(1, 'BB', { drawCounts: [0], lastAction: 'Bet 2', investedBb: 4.5 })],
};
const huCards: TableState = { ...huDraw, drawInput: 'cards', discards: [true, false, false, false, false] };
const mw: TableState = {
  seats: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'].map((l, i) => seat(i, l, { isHero: i === 3, toAct: i === 3, investedBb: i === 4 ? 0.5 : i === 5 ? 1 : i === 1 ? 2.5 : 0, folded: i === 0, lastAction: i === 0 ? 'Fold' : i === 1 ? 'Raise 2.5' : i === 2 ? 'Fold' : undefined, cards: i === 3 ? ['8d', '6c', '4s', '3h', '2d'] : null })),
  pot: 4, toCall: 2.5, line: [{ seat: 0, label: 'Fold', street: 'pre' }, { seat: 1, label: 'Raise 2.5', street: 'pre' }, { seat: 2, label: 'Fold', street: 'pre' }],
  heroCards: ['8d', '6c', '4s', '3h', '2d'], discards: [], actions: [A('fold', 'Fold', 'fold', 0), A('call', 'Call 2.5', 'passive', 0), A('raise:2', 'Raise 7.5', 'aggressive', 2), A('raise:3', 'Raise 10', 'aggressive', 3)], phase: 'bet', street: 'pre', drawInput: 'cards',
};
const td: TableState = {
  seats: [seat(0, 'SB', { isHero: true, toAct: true, investedBb: 1, drawCounts: [] }), seat(1, 'BB', { investedBb: 1 })],
  pot: 2, toCall: 0, line: [{ seat: 0, label: 'Call', street: 'pre' }, { seat: 1, label: 'Check', street: 'pre' }],
  heroCards: null, discards: [], actions: DRAWS, phase: 'draw', street: 'draw1', drawInput: 'count', classLevel: true,
};

const dec = (p: Partial<DecisionRecord> = {}): DecisionRecord => ({
  solKey: 'hu:deuce:cash:100:full', tokens: ['r2.5', 'c', 'd2'], nodeId: 'n1', street: 'draw1', seat: 0, rowKey: 'pat9',
  options: [{ key: 'pat', label: 'Pat', freq: 0, ev: -1.1 }, { key: 'd1', label: 'Draw 1', freq: 0.88, ev: 0.35 }, { key: 'd2', label: 'Draw 2', freq: 0.12, ev: 0.33 }, { key: 'd3', label: 'Draw 3', freq: 0, ev: -2.4 }],
  chosen: 'd2', gradedAs: 'Draw 2', target: 'd1', rngRoll: 68, grade: 'miss', basis: 'ev', score: -40, lossBb: 0.02, lossPct: 0.36, freqDiff: 0.76,
  decisionType: 'draw', potBb: 5.5, offPath: 'on', close: { a: 'd1', b: 'd2', deltaBb: 0.02 }, ms: 2300, ...p,
});

const session: SessionRecord = {
  id: 's1', drill: { id: 'preset:hu-draw-srp' } as SessionRecord['drill'], seed: 42, startedAt: 0, hands: 14, decisions: 15,
  graded: { ev: 13, freq: 1 }, scoreSum: 1153.6, lossSumBb: 0.4, lossPctSum: 8, freqDiffSum: 0.85, mistakes: 2, mistakeLossBb: 0.31,
  byType: { draw: { graded: 9, scoreSum: 800, lossSumBb: 0.2, freqDiffSum: 0.4, mistakes: 1 }, bet: { graded: 5, scoreSum: 353.6, lossSumBb: 0.2, freqDiffSum: 0.45, mistakes: 1 } },
  grades: { best: 9, good: 3, slip: 1, miss: 1, blunder: 0 }, unscored: { revealed: 1 },
};

const hand: HandRecord = {
  id: 'h1', source: 'practice', sessionId: 's1', idx: 3, sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, seed: 99, heroSeat: 0,
  heroCards: ['8s', '5d', '3c', '2h', '7c'], heroClassStart: 'draw1_7', draws: [{ round: 1, discarded: ['Kd'], drawn: ['8s'] }],
  villains: [{ seat: 1, classLabel: 'Pat 9', tierLabel: '9-low', drawCounts: [0] }],
  decisions: [
    dec({ street: 'pre', decisionType: 'bet', chosen: 'open', gradedAs: 'Open 2.5', target: 'open', grade: 'best', score: 100, lossBb: 0, rngRoll: undefined, close: undefined,
      options: [{ key: 'open', label: 'Open 2.5', freq: 0.93, ev: 0.41 }, { key: 'fold', label: 'Fold', freq: 0.07, ev: 0 }] }),
    dec({ chosen: 'd1', gradedAs: 'Draw 1', grade: 'best', score: 100, lossBb: 0, chosenDiscard: ['Kd'] }),
    dec({ street: 'bet1', decisionType: 'bet', chosen: 'check', gradedAs: 'Check', target: 'bet:75', grade: 'blunder', score: -100, lossBb: 1.86, lossPct: 34, close: undefined, rngRoll: undefined,
      options: [{ key: 'bet:75', label: 'Bet 4.1', freq: 0.9, ev: 2.1 }, { key: 'check', label: 'Check', freq: 0.1, ev: 0.24 }] }),
  ],
  end: { kind: 'showdown', heroNetBb: 7.75, text: 'Showdown: your 8-low vs 9-low; you get 100% of the pot (card-model share).' }, at: 0,
};

const GRADES: Grade[] = ['best', 'good', 'slip', 'miss', 'blunder', 'off'];

export default function PracticeFixtures() {
  const [step, setStep] = useState(1);
  const [disc, setDisc] = useState<boolean[]>([true, false, false, false, false]);
  const noop = () => {};
  return (
    <div className={f.wrap}>
      <h2 className={f.h}>GradeChip</h2>
      <div className={f.row}>{GRADES.map((g) => <GradeChip key={g} grade={g} basis="ev" lossBb={g === 'best' ? 0 : 0.42} lossPct={7.6} />)}</div>

      <h2 className={f.h}>PokerTable · HU draw, count mode</h2>
      <div className={f.table}><PokerTable mode="play" state={huDraw} onAction={noop} extra={{ potNote: 'draws left 1' }} /></div>

      <h2 className={f.h}>PokerTable · facing a bet (sizes open, hints)</h2>
      <div className={f.table}><PokerTable mode="play" state={huBet} onAction={noop} extra={{ potNote: 'draws left 0', sizesOpen: true, hints: [0.1, 0.55, 0.2, 0.1, 0.05] }} /></div>

      <h2 className={f.h}>PokerTable · cards mode</h2>
      <div className={f.table}><PokerTable mode="play" state={{ ...huCards, discards: disc }} onAction={noop} onToggleDiscard={(i) => setDisc((d) => d.map((x, j) => (j === i ? !x : x)))} extra={{ keepText: '7-5-4-2' }} /></div>

      <h2 className={f.h}>PokerTable · 6-max</h2>
      <div className={f.table}><PokerTable mode="play" state={mw} onAction={noop} /></div>

      <h2 className={f.h}>PokerTable · Triple Draw Badugi (class-level)</h2>
      <div className={f.table}><PokerTable mode="play" state={td} onAction={noop} extra={{ potNote: 'draws left 3', cardCount: 4, classCard: { label: '3-card 7', sub: 'no class priors ship for Badugi (uniform)' } }} /></div>

      <h2 className={f.h}>FeedbackStrip</h2>
      <FeedbackStrip decision={dec()} onChange={noop} onStudy={noop} onDrill={noop} onContinue={noop}
        detail={{ kept: 'kept 7-5-4-2 (card-model pick)', rowLabel: 'Pat 9', note: 'Smooth three-card holdings draw two almost as well as the best four-card draw draws one; the gap is usually small.', discardCheck: 'best D1 throws 9♠ (keep 7-5-4-2)', canRewind: true }} />
      <FeedbackStrip decision={dec({ grade: null, unscored: 'timeout', chosen: 'pat', gradedAs: 'Pat', score: null, close: undefined, rngRoll: undefined })} onChange={noop} onStudy={noop} onDrill={noop} onContinue={noop} detail={{ banner: 'Time ran out: stood pat' }} />

      <h2 className={f.h}>KpiRail</h2>
      <div className={f.rail}><KpiRail session={session} onReset={noop} scores={[40, 60, 100, 70, 100, 82]} streak={5} bestStreak={7} /></div>

      <h2 className={f.h}>HandReplayer</h2>
      <HandReplayer hand={hand} step={step} onStep={setStep} onStudy={noop} onDrill={noop} />
    </div>
  );
}
