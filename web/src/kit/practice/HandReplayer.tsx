// HandReplayer (SPEC §2.10, §2.9.4): a finished hand step by step (read-only table). ←/→ (or the buttons) step
// through the hero's decisions; draw steps reveal the kept and drawn cards. Each step shows the grade, the solver mix
// with the user's choice, and offers [S Study this spot] and [+ Drill this]. "Copy as text" copies the hand in the
// Mix Wiz text format (`formatHandText`). Owner: WP5.
import type { KeyboardEvent } from 'react';
import type { DecisionRecord, HandRecord } from '@contracts';
import type { HandReplayerProps } from '@contracts';
import { useToast } from '@app';
import { afterDraws, dealtCards, fmtPlusMinus, formatHandText, gameLabel, isDrawToken, solutionTitle, splitStreets } from '@domain';
import { rowText, streetText } from './labels.ts';
import { OFFPATH_EV_TEXT } from './FeedbackStrip.tsx';
import { Button, FreqBar, Hand, IconButton } from '@ds';
import { GradeChip } from './GradeChip.tsx';
import { UNSCORED_TEXT } from './FeedbackStrip.tsx';
import { lossText } from './GradeChip.tsx';
import { fillsForKeys } from './actionKey.ts';
import { fmtScore } from './score.ts';
import s from './practice.module.css';

/**
 * Hero cards at decision i (draws of earlier rounds applied), from the decision's own line: the number of draw
 * streets in its tokens says which draws had happened, so decisions Rewind replaced read correctly too. For a draw
 * decision, `discarded` / `drawn` are that round's recorded draw.
 */
export function cardsAt(hand: HandRecord, i: number): { cards: string[] | null; discarded: string[]; drawn: string[] } {
  const d = hand.decisions[i];
  if (!hand.heroCards || !d) return { cards: hand.heroCards ? [...hand.heroCards] : null, discarded: [], drawn: [] };
  const drawStreets = splitStreets(d.tokens).filter((st) => isDrawToken(st[0])).length;
  const last = d.tokens[d.tokens.length - 1];
  const midDraw = last != null && isDrawToken(last);
  const upTo = d.decisionType === 'draw' ? drawStreets - (midDraw ? 1 : 0) : drawStreets;
  const cards = afterDraws(dealtCards(hand.heroCards, hand.draws), hand.draws, upTo);
  const dr = d.decisionType === 'draw' && d.chosen && d.unscored !== 'autopat' ? hand.draws.find((x) => x.round === upTo + 1) : undefined;
  return { cards, discarded: dr?.discarded ?? [], drawn: dr?.drawn ?? [] };
}

/** Whether decision i was replaced by Rewind (a later retried decision answers the same line). */
export function isSuperseded(hand: HandRecord, i: number): boolean {
  const key = hand.decisions[i]?.tokens.join('-');
  return hand.decisions.slice(i + 1).some((x) => x.unscored === 'retried' && x.tokens.join('-') === key);
}

/**
 * No equilibrium play to show (§5.3): an off-path node (A: nobody reaches it, C: pruned / raw profile only) or the
 * hero's own class never reaching an on-path node. Such decisions get no "Target" (the argmax of an empty row) and
 * their EVs read "—".
 */
function noEquilibrium(d: DecisionRecord): boolean {
  return d.offPath === 'A' || d.offPath === 'C' || (d.unscored === 'offpath' && d.offPath === 'on');
}

function Step({ d, replaced }: { d: DecisionRecord; replaced: boolean }) {
  const fills = fillsForKeys(d.options.map((o) => o.key));
  const chosen = d.options.find((o) => o.key === d.chosen);
  const noEq = noEquilibrium(d);
  const hasEv = d.options.some((o) => o.ev != null);
  return (
    <div className={s.replayStep}>
      <div className={s.fbLine}>
        {d.grade ? <GradeChip grade={d.grade} basis={d.basis} lossBb={d.lossBb} lossPct={d.lossPct} /> : <span className={s.unscored}>{d.unscored ? UNSCORED_TEXT[d.unscored] : 'Unscored'}</span>}
        {d.grade && lossText(d.lossBb, d.lossPct) && <span className={s.num}>{lossText(d.lossBb, d.lossPct)}</span>}
        {replaced && <span className={s.unscored}>replaced after Rewind</span>}
        <span>You: <strong>{chosen?.label ?? (d.chosen ? d.gradedAs : 'Skipped')}</strong></span>
        {d.target && !noEq && <span>Target{d.rngRoll != null ? ` (RNG ${d.rngRoll})` : ''}: <strong>{d.options.find((o) => o.key === d.target)?.label ?? d.target}</strong></span>}
        {d.score != null && <span className={s.dim}>Score <span className={s.num}>{fmtScore(d.score)}</span></span>}
      </div>
      {d.options.some((o) => o.freq > 0) && (
        <div className={s.replayBar}>
          <FreqBar
            segments={d.options.map((o, i) => ({ key: o.key, value: o.freq, color: fills[i].color, ink: fills[i].ink, label: o.label }))}
            outlineKey={d.chosen || undefined}
            markerAt={d.rngRoll}
            ariaLabel={`Solver mix: ${d.options.map((o) => `${o.label} ${Math.round(o.freq * 100)}%`).join(', ')}`}
          />
        </div>
      )}
      {hasEv && !noEq && (d.offPath == null || d.offPath === 'on' || d.offPath === 'B') && (
        <div className={s.fbLine}>
          <span className={s.num} data-dim={d.offPath === 'B' ? '' : undefined}>EV {d.options.filter((o) => o.ev != null).map((o) => `${o.label} ${fmtPlusMinus(o.ev, 2)}`).join(' · ')}</span>
          {d.offPath === 'B' && <span className={s.offTag}>{OFFPATH_EV_TEXT}</span>}
        </div>
      )}
      {hasEv && noEq && <div className={s.num}>EV — <span className={s.dim}>({d.offPath === 'on' ? 'your class never reaches this spot in equilibrium' : 'off-path: no equilibrium EV here'})</span></div>}
    </div>
  );
}

export function HandReplayer({ hand, step, onStep, onStudy, onDrill }: HandReplayerProps) {
  const toast = useToast();
  const n = hand.decisions.length;
  const i = Math.max(0, Math.min(n - 1, step));
  const d = hand.decisions[i];
  const at = cardsAt(hand, i);
  const copy = () => {
    const text = formatHandText(hand);
    navigator.clipboard?.writeText(text).then(
      () => toast.show({ kind: 'success', title: 'Hand copied as text' }),
      () => toast.show({ kind: 'error', title: 'Copy failed', body: 'The clipboard is not available here.' }),
    );
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); onStep(i - 1); }
    else if (e.key === 'ArrowRight' && i < n - 1) { e.preventDefault(); onStep(i + 1); }
  };
  const discards = at.cards?.map((c) => at.discarded.includes(c));
  return (
    <section className={s.replayer} tabIndex={0} onKeyDown={onKeyDown} aria-label={`Hand replay, decision ${i + 1} of ${n}`}>
      <header className={s.replayHead}>
        {/* one growing text block + the button: the texts wrap inside it, so Copy stays on the header row at 390 px */}
        <span className={s.spacer}>
          <span className={s.dim}>{solutionTitle(hand.sol)} · {gameLabel(hand.sol.game)}</span>
          {hand.heroClassStart && <> · <span>Start: {rowText(hand.sol.game, hand.heroClassStart)}</span></>}
        </span>
        <IconButton icon="copy" size="sm" label="Copy as text" onClick={copy} />
      </header>
      {d ? (
        <>
          <div className={s.fbLine}>
            <IconButton icon="chevron-left" size="sm" label="Previous decision" onClick={() => onStep(Math.max(0, i - 1))} />
            <span className={s.num}>{i + 1} / {n}</span>
            <IconButton icon="chevron-right" size="sm" label="Next decision" onClick={() => onStep(Math.min(n - 1, i + 1))} />
            <span className={s.dim}>{streetText(hand.sol.family, d.street)}{d.rowKey ? ` · ${rowText(hand.sol.game, d.rowKey)}` : ''} · {d.decisionType === 'draw' ? 'draw' : 'betting'} · pot {d.potBb ?? '–'} bb</span>
          </div>
          {at.cards && (
            <div className={s.replayCards}>
              <Hand cards={at.cards} size="md" discards={discards} />
              {at.drawn.length > 0 && <><span aria-hidden>→</span><Hand cards={at.drawn} size="md" newIdx={at.drawn.map((_, k) => k)} label="drawn" /></>}
            </div>
          )}
          <Step d={d} replaced={isSuperseded(hand, i)} />
          <div className={s.fbButtons}>
            <Button size="sm" kbd="S" onClick={() => onStudy(d)}>Study this spot</Button>
            <Button size="sm" onClick={() => onDrill(d)}>+ Drill this</Button>
          </div>
        </>
      ) : <p className={s.dim}>No decisions in this hand.</p>}
      <footer className={s.replayEnd}>
        <span>{hand.end.text}</span>
        {hand.end.heroNetBb != null && <span className={s.num}> · result {fmtPlusMinus(hand.end.heroNetBb, 2)} bb</span>}
        {hand.villains.map((v) => {
          const parts = [v.classLabel, ...v.drawCounts.map((k) => (k === 0 ? 'stood pat' : `drew ${k}`)), v.tierLabel ? `tier ${v.tierLabel}` : ''].filter(Boolean).join(' → ');
          return <div key={v.seat} className={s.dim}>Opponent (solver, class-level){parts ? `: ${parts}` : ''}</div>;
        })}
      </footer>
    </section>
  );
}
