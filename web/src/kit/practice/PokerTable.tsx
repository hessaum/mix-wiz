// PokerTable (SPEC §2.9.4): the practice / replay table. Heads-up and Triple Draw use a two-row layout (villain on
// top, hero at the bottom); multiway uses the oval felt with seats placed by the ported `seatStyle` (hero bottom
// centre). The centre shows the pot line ("POT 5.5 · to call 2 · odds 26.7%", plus draws left / TD bet unit) and the
// line so far. The action bar depends on the step: betting [F Fold] [C Check/Call] [R Bet ▸ sizes 1–n] [A All-in];
// draw steps in count mode [P/0 Pat] [1 Draw 1] [2 Draw 2] [3 Draw 3] (submitted at once); in cards mode the hero's
// cards toggle (1–5) and [⏎ confirm] relabels live ("Draw 1 — keep 7-5-4-2"). Frequency input swaps the bar for a
// StackedInput. Class-level tables (Badugi) show a class card instead of cards. Keys are bound by the route; this
// component shows their hints and calls `onAction`. Owner: WP5.
import { useEffect, useRef, useState } from 'react';
import type { ActionView, HeroAction, PokerTableProps, TableSeat } from '@contracts';
import { actionFill, Button, Hand, Kbd, PlayingCard, StackedInput } from '@ds';
import { sizesAscending } from './actionKey.ts';
import s from './practice.module.css';

export interface TableExtra {
  /** Extra pot-line parts ("draws left 1", "Bet 2 · 1 SB · raises left 2/3"). */
  potNote?: string;
  /** "illustrative cards: TD plays at class level". */
  illustrative?: string | null;
  /** Badugi / class-level hero: class card instead of cards. */
  classCard?: { label: string; sub?: string } | null;
  /** Action frequencies shown on the buttons (Display › hints). */
  hints?: (number | null)[] | null;
  /** Legacy hotkey preset (A bet / S call / D fold). */
  legacy?: boolean;
  /** The bar is inactive (feedback pause, dealing, hand over). */
  inactive?: boolean;
  /** Sizes row open (R pressed); controlled by the route when given. */
  sizesOpen?: boolean;
  onSizesOpen?(v: boolean): void;
  /** Frequency input (Modes › Input = Frequency). */
  freq?: { value: number[]; onChange(v: number[]): void; onSubmit(): void } | null;
  /** Kept ranks text for the cards-mode confirm button ("7-5-4-2"). */
  keepText?: string;
  /** Count-mode caption. */
  countNote?: string;
  /** Hero cards just drawn (glow). */
  newIdx?: number[];
  /** Cards per hand when the hero's cards are not shown (Badugi 4). */
  cardCount?: number;
  /** Status line in the bar when inactive ("Hand over · Space for the next hand"). */
  status?: string | null;
  /** RNG mode: the roll of the pending decision (shown before answering; the target is its bucket, §2.9.6). */
  rng?: { roll: number; mode: 'high' | 'low' } | null;
  /** Primary button in the inactive bar (touch: "Next hand" / "Continue"). */
  next?: { label: string; run(): void } | null;
}

export function seatStyle(offset: number, n: number): { top: string; left: string } {
  const cx = 50, cy = 46, rx = 41, ry = 38;
  const t = offset / n;
  return { top: `${cy + ry * Math.cos(2 * Math.PI * t)}%`, left: `${cx - rx * Math.sin(2 * Math.PI * t)}%` };
}

export function potLine(pot: number, toCall: number | null, note?: string): string {
  const parts = [`POT ${fmt(pot)}`, `to call ${fmt(toCall ?? 0)}`];
  if (toCall != null && toCall > 0) parts.push(`odds ${((toCall / (pot + toCall)) * 100).toFixed(1)}%`);
  if (note) parts.push(note);
  return parts.join(' · ');
}

/** Chips with at most one decimal ("96.1", "5.5", "100"). */
function fmt(x: number): string { return String(Math.round(x * 10) / 10); }

function drawHistory(d: number[]): string { return d.map((k) => (k === 0 ? 'pat' : String(k))).join(' → '); }

function SeatBox({ seat, compact }: { seat: TableSeat; compact?: boolean }) {
  const who = seat.isHero ? `${seat.label} (you)` : `${seat.label} (solver)`;
  const meta = [`stack ${fmt(seat.stackBb)}`];
  if (seat.investedBb > 0) meta.push(`in ${fmt(seat.investedBb)}`);
  if (seat.drawCounts.length) meta.push(seat.drawCounts.length === 1 ? (seat.drawCounts[0] === 0 ? 'stood pat' : `drew ${seat.drawCounts[0]}`) : drawHistory(seat.drawCounts));
  return (
    <div className={s.seat} data-hero={seat.isHero ? '' : undefined} data-folded={seat.folded ? '' : undefined} data-toact={seat.toAct ? '' : undefined} data-compact={compact ? '' : undefined}
      aria-label={`${who}, ${meta.join(', ')}${seat.lastAction ? `, last action ${seat.lastAction}` : ''}${seat.folded ? ', folded' : ''}`}>
      <div className={s.seatName}>{who}{seat.allIn && <span className={s.tag}>all-in</span>}</div>
      <div className={s.seatMeta}>{meta.join(' · ')}</div>
      {seat.lastAction && <div className={s.seatLast}>{seat.lastAction}</div>}
      {seat.classLabel && <div className={s.seatClass}>{seat.isHero ? 'your class: ' : ''}{seat.classLabel}</div>}
    </div>
  );
}

function VillainCards({ n }: { n: number }) {
  return (
    <div className={s.backs} role="img" aria-label="Opponent cards face down (class-level opponent)">
      {Array.from({ length: n }, (_, i) => <PlayingCard key={i} card="" size="sm" state="back" />)}
    </div>
  );
}

const KEY_DEFAULT = { fold: 'F', passive: 'C', aggressive: 'R', allin: 'A' } as const;
const KEY_LEGACY = { fold: 'D', passive: 'S', aggressive: 'A', allin: 'Shift+A' } as const;

function actionColor(a: ActionView) { return actionFill({ family: a.family, level: a.level, key: a.key }); }

export function PokerTable({ mode, state, onAction, onToggleDiscard, compact, extra = {} }: PokerTableProps & { extra?: TableExtra }) {
  const [sizesLocal, setSizesLocal] = useState(false);
  const sizesOpen = extra.sizesOpen ?? sizesLocal;
  const setSizes = (v: boolean) => { extra.onSizesOpen?.(v); setSizesLocal(v); };
  const hero = state.seats.find((x) => x.isHero);
  const others = state.seats.filter((x) => !x.isHero);
  const multiway = state.seats.length > 2;
  const play = mode === 'play' && !extra.inactive && !!onAction;
  const act = (a: HeroAction) => { if (play) { setSizes(false); onAction?.(a); } };
  const line = state.line.map((l) => `${state.seats[l.seat]?.label ?? ''} ${l.label}`).join(' › ');
  const lineRef = useRef<HTMLDivElement>(null);
  // the chip scroller keeps the latest action in view (§2.13)
  useEffect(() => { const el = lineRef.current; if (el) el.scrollLeft = el.scrollWidth; }, [line]);
  const cardsN = state.heroCards?.length ?? extra.cardCount ?? 5;

  const heroArea = (
    <div className={s.heroArea}>
      {hero && <SeatBox seat={hero} compact={compact} />}
      {extra.classCard ? (
        <div className={s.classCard} role="img" aria-label={`Your class: ${extra.classCard.label}`}>
          <span className={s.classCardLabel}>{extra.classCard.label}</span>
          {extra.classCard.sub && <span className={s.dim}>{extra.classCard.sub}</span>}
          <span className={s.tag}>class-level</span>
        </div>
      ) : state.heroCards ? (
        <Hand
          cards={state.heroCards}
          size={compact ? 'md' : 'lg'}
          discards={state.discards}
          newIdx={extra.newIdx}
          onToggle={play && state.phase === 'draw' && state.drawInput === 'cards' && onToggleDiscard ? onToggleDiscard : undefined}
        />
      ) : (
        <div className={s.backs} role="img" aria-label="Your cards are dealt at class level">
          {Array.from({ length: cardsN }, (_, i) => <PlayingCard key={i} card="" size="md" state="back" />)}
        </div>
      )}
      {extra.illustrative && <div className={s.illustrative}><span className={s.tag}>illustrative</span> {extra.illustrative}</div>}
    </div>
  );

  const centre = (
    <div className={s.centre}>
      <div className={s.pot} aria-live="polite">{potLine(state.pot, state.toCall, extra.potNote)}</div>
      {line && (
        <div className={s.lineChips} ref={lineRef} title={line} aria-label={`Line: ${line}`} role="group">
          <span className={s.lineLead} aria-hidden>Line</span>
          {state.line.map((l, i) => (
            <span key={i} className={s.lineChip} aria-hidden>{i > 0 && <span className={s.lineSep}>›</span>}{state.seats[l.seat]?.label ?? ''} {l.label}</span>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className={s.table} data-mode={mode} data-layout={multiway ? 'mw' : 'hu'} data-compact={compact ? '' : undefined}>
      {multiway ? (
        <div className={s.felt}>
          {state.seats.map((seat) => {
            const heroIdx = hero?.idx ?? 0;
            const off = (seat.idx - heroIdx + state.seats.length) % state.seats.length;
            if (seat.isHero) return null;
            return <div key={seat.idx} className={s.mwSeat} style={seatStyle(off, state.seats.length)}><SeatBox seat={seat} compact /></div>;
          })}
          <div className={s.feltCentre}>{centre}</div>
          <div className={s.mwHero}>{heroArea}</div>
        </div>
      ) : (
        <div className={s.felt} data-layout="hu">
          {others.map((v) => (
            <div key={v.idx} className={s.villain}>
              <SeatBox seat={v} compact={compact} />
              <VillainCards n={cardsN} />
            </div>
          ))}
          {centre}
          {heroArea}
        </div>
      )}
      {mode === 'play' && <ActionBar state={state} play={play} act={act} sizesOpen={sizesOpen} setSizes={setSizes} extra={extra} />}
    </div>
  );
}

function ActionBar({ state, play, act, sizesOpen, setSizes, extra }: { state: PokerTableProps['state']; play: boolean; act(a: HeroAction): void; sizesOpen: boolean; setSizes(v: boolean): void; extra: TableExtra }) {
  const keys = extra.legacy ? KEY_LEGACY : KEY_DEFAULT;
  const hint = (i: number) => {
    const h = extra.hints?.[i];
    return h != null ? ` ${Math.round(h * 100)}%` : '';
  };
  if (!play) {
    return (
      <div className={s.bar} data-inactive="" data-has-next={extra.next ? '' : undefined}>
        <span className={s.dim}>{extra.status ?? ''}</span>
        {extra.next && <span className={s.barNext}><Button variant="primary" kbd="Space" onClick={extra.next.run}>{extra.next.label}</Button></span>}
      </div>
    );
  }
  const rng = extra.rng ? (
    <span className={s.rngChip} title={`RNG ${extra.rng.mode === 'high' ? 'High: high rolls map to the aggressive end' : 'Low: low rolls map to the aggressive end'}; the target is the action whose share of the mix covers the roll`}>
      <span aria-hidden>⚄</span> RNG <span className={s.num}>{extra.rng.roll}</span>
    </span>
  ) : null;
  if (extra.freq) {
    const parts = state.actions.map((a) => { const f = actionColor(a); return { key: a.key, label: a.short || a.label, color: f.color, ink: f.ink }; });
    return (
      <div className={s.bar} role="group" aria-label="Your frequencies">
        <span className={s.barLabel}>Frequencies</span>
        {rng}
        <div className={s.freqInput}><StackedInput parts={parts} value={extra.freq.value} onChange={extra.freq.onChange} onSubmit={extra.freq.onSubmit} /></div>
      </div>
    );
  }
  if (state.phase === 'draw') {
    const draws = state.actions.map((a, i) => ({ a, i })).filter((x) => x.a.family === 'draw');
    if (state.drawInput === 'count') {
      return (
        <div className={s.bar} role="group" aria-label="Draw: choose how many cards to draw">
          <span className={s.barLabel}>Draw</span>
          {rng}
          {draws.map(({ a, i }) => {
            const f = actionColor(a);
            const k = Math.min(3, a.level) as 0 | 1 | 2 | 3;
            return (
              <Button key={a.key} variant="action" actionColor={f.color} ink={f.ink} kbd={k === 0 ? 'P/0' : String(k)} onClick={() => act({ kind: 'drawCount', k })}>
                {a.label}{hint(i)}
              </Button>
            );
          })}
          <span className={s.barNote}>{extra.countNote ?? 'kept cards auto-picked (Discard check ranking)'}</span>
        </div>
      );
    }
    const marked = state.discards.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
    const legal = draws.some(({ a }) => a.level === marked.length);
    const pat = draws.find(({ a }) => a.level === 0);
    const confirmLabel = marked.length === 0 ? 'Stand pat' : `Draw ${marked.length}${extra.keepText ? ` — keep ${extra.keepText}` : ''}`;
    return (
      <div className={s.bar} role="group" aria-label="Draw: mark discards, then confirm">
        <span className={s.barLabel}>Draw</span>
        {rng}
        {pat && <Button variant="action" actionColor={actionColor(pat.a).color} ink={actionColor(pat.a).ink} kbd="P" onClick={() => act({ kind: 'drawCount', k: 0 })}>Pat{hint(pat.i)}</Button>}
        <Button variant="primary" kbd="Enter" disabled={!legal} disabledReason={`Drawing ${marked.length} is not an option here`} onClick={() => act({ kind: 'draw', discard: marked })}>
          {confirmLabel}
        </Button>
        <span className={s.barNote}>click or 1–{state.heroCards?.length ?? 5} to mark discards</span>
      </div>
    );
  }
  const aggr = sizesAscending(state.actions).map((a) => ({ a, i: state.actions.indexOf(a) }));
  const many = aggr.length > 1;
  // "Bet" only for an unraised post-draw street; a raise over a limp (to call 0, e.g. the BB's iso sizes) is still a raise
  const sizesVerb = state.toCall || !aggr.every(({ a }) => /^Bet\b/.test(a.label)) ? 'Raise' : 'Bet';
  const RANK: Record<string, number> = { fold: 0, passive: 1, aggressive: 2, allin: 3, draw: 4 };
  const barOrder = state.actions.map((a, i) => ({ a, i })).sort((x, y) => (RANK[x.a.family] ?? 5) - (RANK[y.a.family] ?? 5) || x.i - y.i);
  return (
    <div className={s.bar} role="group" aria-label="Your action" data-sizes={many && sizesOpen ? '' : undefined}>
      <span className={s.barLabel}>Act</span>
      {rng}
      {barOrder.map(({ a, i }) => {
        if (a.family === 'aggressive' && many) {
          if (Math.min(...aggr.map((x) => x.i)) !== i) return null;
          const f = actionColor(a);
          return (
            <Button key="sizes" variant="action" actionColor={f.color} ink={f.ink} kbd={extra.legacy ? 'A' : 'R'} onClick={() => (extra.legacy ? act({ kind: 'action', key: aggr[0].a.key }) : setSizes(!sizesOpen))}>
              {sizesVerb}{extra.legacy ? ` ${aggr[0].a.label.replace(/^(Bet|Raise)\s*/, '')}` : ' ▸'}
            </Button>
          );
        }
        const f = actionColor(a);
        const k = a.family === 'draw' ? 'P' : keys[a.family as keyof typeof keys];
        return (
          <Button key={a.key} variant="action" actionColor={f.color} ink={f.ink} kbd={k} onClick={() => act({ kind: 'action', key: a.key })}>
            {a.label}{hint(i)}
          </Button>
        );
      })}
      {many && sizesOpen && (
        <div className={s.sizes} role="group" aria-label="Sizes">
          {aggr.map(({ a, i }, j) => {
            const f = actionColor(a);
            return (
              <Button key={a.key} size="sm" variant="action" actionColor={f.color} ink={f.ink} kbd={String(j + 1)} onClick={() => act({ kind: 'action', key: a.key })}>
                {a.label}{hint(i)}
              </Button>
            );
          })}
          <Kbd keys={['Esc']} />
        </div>
      )}
    </div>
  );
}
