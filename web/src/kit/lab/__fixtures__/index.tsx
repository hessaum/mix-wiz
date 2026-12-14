// Fixtures of `@kit/lab` (`#/?gallery=1&kit=lab`, SPEC §4.1, §7.3): player rows of every kind, policy select, history
// chips, Require-that clauses, question chips, the range composition panel, result panels (idle, running, done with
// compare / acceptance / best discard, error) and the range library. Owned by WP8.
import { useState } from 'react';
import type { Clause, DrawPolicy, EquityRequest, EquityResult, PlayerSpec, Question } from '@contracts';
import {
  HistoryChips, PlayerRow, PolicySelect, QuestionChips, RangeComposition, RangeLibrary, RequireClauses, ResultPanel, classSwatch,
} from '../index.ts';
import s from './fixtures.module.css';

const CLASSES = [
  ['pat7', 'Pat 7'], ['pat8', 'Pat 8'], ['pat9', 'Pat 9'], ['pat10', 'Pat 10'], ['draw1_7', '1-card draw to 7'], ['draw1_8', '1-card draw to 8'],
  ['draw1_9', '1-card draw to 9'], ['draw1_10', '1-card draw to 10'], ['draw2_strong', '2-card draw (7/8)'], ['draw2_weak', '2-card draw (9/10)'], ['draw3_plus', 'trash / 3+ draw'],
].map(([slug, label]) => ({ slug, label }));
const COUNTS = [4080, 14280, 34680, 70380, 82100, 119464, 198280, 315392, 451920, 632688, 675696];
const TIERS = ['wheel (7-5-4-3-2)', '7-low', 'smooth 8', 'rough 8 (8-7)', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair or worse'];

const REQ: EquityRequest = {
  game: 'deuce', players: [{ kind: 'hand', cards: ['7s', '5d', '4c', '3h', '9s'], policy: { kind: 'fixed', k: 1 } }, { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 1 }], policy: { kind: 'pat' } }],
  drawsRemaining: 1, dead: [], method: 'auto', questions: ['equity', 'tiers', 'bestDiscard'], budget: 200000,
};
const RESULT: EquityResult = {
  method: 'mc', samples: 180000, se: 0.0011, policyText: ['P1 fixed D1', 'P2 pat'], warnings: [], acceptance: 0.234,
  players: [
    { equity: 0.584, win: 0.579, tie: 0.01, tiers: [0.04, 0.08, 0.06, 0.07, 0.1, 0.1, 0.1, 0.2, 0.2, 0.05] },
    { equity: 0.416, win: 0.411, tie: 0.01, tiers: [0, 0, 0.3, 0.2, 0.5, 0, 0, 0, 0, 0] },
  ],
  compare: { policyText: 'Break the 9: pat', equity: 0.563, se: 0.003, delta: -0.021 },
  bestDiscard: [
    { keep: ['7s', '5d', '4c', '3h'], discard: ['9s'], k: 1, equity: 0.584, se: 0.002, pAtMost: 0.38 },
    { keep: ['5d', '4c', '3h', '9s'], discard: ['7s'], k: 1, equity: 0.41, se: 0.002, pAtMost: 0.12 },
    { keep: ['7s', '5d', '4c', '3h', '9s'], discard: [], k: 0, equity: 0.47, se: 0.002 },
    { keep: ['5d', '4c', '3h'], discard: ['7s', '9s'], k: 2, equity: 0.35, se: 0.002 },
  ],
};

export default function LabFixtures() {
  const [players, setPlayers] = useState<PlayerSpec[]>([
    { kind: 'hand', cards: ['7s', '5d', '4c', '3h', '9s'], discards: ['9s'], policy: { kind: 'keep', keep: ['7s', '5d', '4c', '3h'] } },
    { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'pat9', weight: 0.5 }], policy: null, history: [2] },
    { kind: 'range', text: '#pat8,#pat99', policy: null },
    { kind: 'node', sol: 'hu:deuce:cash:100:full', tokens: ['r', 'c'], seat: 1, policy: { kind: 'solver', sol: 'hu:deuce:cash:100:full', tokens: ['r', 'c'], seat: 1 } },
  ]);
  const [policy, setPolicy] = useState<DrawPolicy | null>({ kind: 'heuristic', id: 'break9' });
  const [hist, setHist] = useState<(0 | 1 | 2 | 3)[]>([2, 1]);
  const [clauses, setClauses] = useState<Clause[]>([{ p: 1, pred: 'drew', round: 1, k: 2 }, { p: 1, pred: 'classAt', classes: ['draw2_strong', 'draw2_weak'] }]);
  const [qs, setQs] = useState<Question[]>(['equity', 'tiers']);
  const [unit, setUnit] = useState<'pct' | 'combos'>('pct');
  const [cum, setCum] = useState(false);
  const [view, setView] = useState<'graph' | 'table'>('graph');
  const total = COUNTS.reduce((a, b) => a + b, 0);
  return (
    <div className={s.page} data-test="lab-fixtures">
      <section className={s.card}>
        <h3>PlayerRow (hand with discards · classes · range with error · from Study)</h3>
        {players.map((p, i) => (
          <PlayerRow key={i} index={i} game="deuce" value={p} focused={i === 1} dr={1} historyRounds={i === 1 ? 2 : 0} classes={CLASSES}
            count={p.kind === 'classes' ? { combos: 31620, share: 0.0122, pending: false, needsTable: false, exact: true } : null}
            rangeError={p.kind === 'range' ? { message: 'Unknown class "#pat99"', at: 6 } : null}
            defaultPolicyText={p.kind === 'hand' ? 'max equity' : 'natural (pat)'} resolvedPolicyText={i === 0 ? 'keep 7-5-4-3' : undefined}
            onChange={(np) => setPlayers(players.map((x, j) => (j === i ? np : x)))} onRemove={() => setPlayers(players.filter((_, j) => j !== i))} />
        ))}
      </section>
      <section className={s.card}>
        <h3>PolicySelect · HistoryChips · RequireClauses · QuestionChips</h3>
        <PolicySelect value={policy} onChange={setPolicy} game="deuce" kind="classes" defaultText="natural (pat)" />
        <HistoryChips value={hist} rounds={2} onChange={setHist} label="P2" />
        <RequireClauses value={clauses} players={2} onChange={setClauses} classes={CLASSES} tiers={TIERS} rounds={2} />
        <QuestionChips value={qs} onChange={setQs} disabled={{ nextDraw: 'Needs P1 as an exact hand', research: 'No table for Badugi' }} />
      </section>
      <section className={s.card}>
        <h3>RangeComposition</h3>
        <RangeComposition game="deuce" unit={unit} cumulative={cum} onToggleUnit={() => setUnit(unit === 'pct' ? 'combos' : 'pct')} onCumulative={setCum} onAdd={() => {}}
          rows={CLASSES.map((c, i) => ({ key: c.slug, label: c.label, swatch: classSwatch('deuce', c.slug, i, CLASSES.length), combos: COUNTS[i], share: COUNTS[i] / total, equity: i < 4 ? 0.7 - i * 0.08 : null }))} />
      </section>
      <section className={s.card}>
        <h3>ResultPanel · idle</h3>
        <ResultPanel request={REQ} result={null} running={false} policyHeader="P1 fixed D1 · P2 pat" queryText="2-7 · 1 draw · P1 7s5d4c3h9s fixed D1 · P2 #pat8,#pat9 pat" />
      </section>
      <section className={s.card}>
        <h3>ResultPanel · done (compare, acceptance, best discard)</h3>
        <ResultPanel request={REQ} result={RESULT} running={false} tierLabels={TIERS} playerLabels={['7s5d4c3h9s · fixed D1', '#pat8,#pat9 · pat']} view={view} onView={setView}
          queryText="2-7 · 1 draw · P1 7s5d4c3h9s fixed D1 · P2 #pat8,#pat9 pat" onCopyText={() => {}} onCopyLink={() => {}} onTrain={() => {}} />
      </section>
      <section className={s.card}>
        <h3>ResultPanel · running (stale) and error</h3>
        <ResultPanel request={REQ} result={RESULT} running stale tierLabels={TIERS} />
        <ResultPanel request={REQ} result={null} running={false} error="Worker crashed" onRetry={() => {}} policyHeader="P1 fixed D1 · P2 pat" />
      </section>
      <section className={s.card}>
        <h3>RangeLibrary</h3>
        <RangeLibrary game="deuce" />
      </section>
    </div>
  );
}
