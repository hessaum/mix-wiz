// CardPicker (SPEC §3.3 CardPickerProps, §2.6): slots, a type-or-paste field and a 4 × 13 deck grid (rows ♣ ♦ ♥ ♠;
// columns in the game's "good first" rank order). Used and dead cards are greyed with a reason; duplicates in typed
// text are rejected with the offending card highlighted. Keyboard (grid has focus; `data-roving`): arrows / Home / End
// move, Space toggles the focused card, typing a rank then a suit ("7s", "10d", "ah") places that card, a suit alone
// jumps to its row, Backspace removes the last card, Enter toggles the focused card or, when the hand is complete,
// finishes (`onDone`). The text field accepts `parseHandLoose` input; Enter there finishes too. Owner: WP1.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { CardPickerProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Kbd } from '../Kbd/index.tsx';
import { PlayingCard } from '../PlayingCard/index.tsx';
import { Popover } from '../Popover/index.tsx';
import { cardName, normCard, RANKS, SUIT_GLYPH, type SuitChar } from '../PlayingCard/card.ts';
import { sampleFromClass } from './classSample.ts';
import { describeHand } from './describe.ts';
import { parseHandLoose, rankColumns, SUIT_ROWS } from './parse.ts';
import s from './CardPicker.module.css';

// Rank orders and hand sizes come from `@domain` (rankOrder / handSize); only the picker-specific helpers are exported.
export { parseHandLoose, rankColumns, SUIT_ROWS, handText } from './parse.ts';
export type { ParseResult, ParsedToken } from './parse.ts';
export { describeHand, describeHigh, bestBadugi, archieHighQualifies } from './describe.ts';

function randomHand(n: number, exclude: Set<string>): string[] {
  const deck: string[] = [];
  for (const r of RANKS) for (const su of 'cdhs') if (!exclude.has(r + su)) deck.push(r + su);
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (let i = 0; i < n && i < deck.length; i++) {
    const j = i + (buf[i] % (deck.length - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, n);
}

export function CardPicker({ value, max, dead, game, layout = 'grid', showLiveLabel, onChange, onDone, classSampler }: CardPickerProps) {
  const uid = useId();
  const ranks = rankColumns(game);
  const deadSet = new Set((dead ?? []).map((c) => normCard(c)).filter((c): c is string => !!c));
  const cards = value.map((c) => normCard(c) ?? c);
  const inHand = new Map(cards.map((c, i) => [c, i]));
  const full = cards.length >= max;

  // text field, kept in sync with `value` unless the user's text already parses to it
  const [text, setText] = useState(() => cards.join(' '));
  const [synced, setSynced] = useState(cards.join());
  const parsed = parseHandLoose(text, { max, dead: [...deadSet] });
  if (synced !== cards.join()) {
    setSynced(cards.join());
    if (parsed.cards.join() !== cards.join()) setText(cards.join(' '));
  }
  const last = parsed.tokens[parsed.tokens.length - 1];
  const pendingTail = !!last && last.error === 'invalid' && last.end === text.length && /^(10?|[2-9tjqka])$/i.test(last.text);
  const firstErr = parsed.tokens.find((t) => t.error && !(pendingTail && t === last));
  const [notice, setNotice] = useState<string | null>(null);
  const errorText = firstErr ? parsed.error && firstErr === parsed.tokens.find((t) => t.error) ? parsed.error : `"${firstErr.text}" is not valid` : notice;
  const offending = new Set(firstErr ? parsed.offending : []);

  const commit = (next: string[]) => { setNotice(null); onChange(next); };

  // [Random from class ▾] (§2.6): a menu of the consumer's classes; its sampler deals the hand (ds never calls the
  // worker) avoiding the dead cards. An answer that arrives after unmount is dropped.
  const [classBtn, setClassBtn] = useState<HTMLButtonElement | null>(null);
  const [classOpen, setClassOpen] = useState(false);
  const [sampling, setSampling] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const fromClass = (key: string) => {
    setClassOpen(false);
    classBtn?.focus({ preventScroll: true });
    if (!classSampler || sampling) return;
    setSampling(true);
    setNotice(null);
    void sampleFromClass(classSampler, key, [...deadSet], max).then((r) => {
      if (!alive.current) return;
      setSampling(false);
      if (r.ok) commit(r.cards);
      else setNotice(r.notice);
    });
  };
  const onClassMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') { setClassOpen(false); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
      : e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[n].focus();
  };

  const onText = (t: string) => {
    setText(t);
    const r = parseHandLoose(t, { max, dead: [...deadSet] });
    setSynced(r.cards.join());
    if (r.cards.join() !== cards.join()) onChange(r.cards);
    setNotice(null);
  };

  // grid focus
  const [focus, setFocus] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [pending, setPending] = useState<string | null>(null);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusCell = (r: number, c: number) => {
    const rr = (r + 4) % 4;
    const cc = Math.max(0, Math.min(12, c));
    setFocus({ r: rr, c: cc });
    cellRefs.current[rr * 13 + cc]?.focus();
  };

  const toggle = (card: string) => {
    if (inHand.has(card)) { commit(cards.filter((c) => c !== card)); return; }
    if (deadSet.has(card)) { setNotice(`${card} is already used`); return; }
    if (full) { setNotice(`${max} cards picked: remove one first (Backspace removes the last)`); return; }
    commit([...cards, card]);
  };

  const onGridKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { r, c } = focus;
    const k = e.key;
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'ArrowRight') { handled(); focusCell(r, c + 1); return; }
    if (k === 'ArrowLeft') { handled(); focusCell(r, c - 1); return; }
    if (k === 'ArrowDown') { handled(); focusCell(r + 1, c); return; }
    if (k === 'ArrowUp') { handled(); focusCell(r - 1, c); return; }
    if (k === 'Home') { handled(); focusCell(r, 0); return; }
    if (k === 'End') { handled(); focusCell(r, 12); return; }
    if (k === ' ') { handled(); toggle(ranks[c] + SUIT_ROWS[r]); return; }
    if (k === 'Enter') {
      handled();
      if (full && onDone) onDone();
      else toggle(ranks[c] + SUIT_ROWS[r]);
      return;
    }
    if (k === 'Backspace' || k === 'Delete') { handled(); setPending(null); if (cards.length) commit(cards.slice(0, -1)); return; }
    if (k === 'Escape' && pending) { handled(); setPending(null); return; }
    if (e.shiftKey && k.length === 1 && !/[a-z]/i.test(k)) return;
    const lower = k.toLowerCase();
    if (pending === '1' && k === '0') { handled(); setPending('T'); return; }
    if (k.length === 1 && 'cdhs'.includes(lower)) {
      handled();
      const row = SUIT_ROWS.indexOf(lower as SuitChar);
      if (pending && pending !== '1') {
        const card = pending + lower;
        const col = ranks.indexOf(pending);
        setPending(null);
        focusCell(row, col);
        if (!inHand.has(card)) toggle(card);
      } else {
        setPending(null);
        focusCell(row, c);
      }
      return;
    }
    if (k.length === 1 && (RANKS.includes(k.toUpperCase()) || k === '1')) {
      handled();
      const rank = k === '1' ? '1' : k.toUpperCase();
      setPending(rank);
      if (rank !== '1') focusCell(r, ranks.indexOf(rank));
    }
  };

  const live = showLiveLabel
    ? cards.length === max ? describeHand(game, cards) ?? '—' : `${max - cards.length} more card${max - cards.length === 1 ? '' : 's'} to pick`
    : null;
  const exclude = new Set([...deadSet]);

  return (
    <div className={s.picker} data-layout={layout}>
      <div className={s.top}>
        <ol className={s.slots} aria-label={`Picked cards, ${cards.length} of ${max}`}>
          {Array.from({ length: max }, (_, i) => {
            const c = cards[i];
            return (
              <li key={i} className={s.slot} data-next={i === cards.length ? '' : undefined}>
                {c ? (
                  <button
                    type="button"
                    className={s.slotBtn}
                    data-bad={offending.has(c) ? '' : undefined}
                    aria-label={`Remove ${cardName(c)}${offending.has(c) ? ' (typed twice)' : ''}`}
                    title="Remove"
                    onClick={() => commit(cards.filter((_, k) => k !== i))}
                  >
                    <PlayingCard card={c} size={layout === 'compact' ? 'xs' : 'sm'} />
                    <span className={s.slotX} aria-hidden><Icon name="close" size={16} /></span>
                  </button>
                ) : (
                  <span className={s.empty} aria-label="empty slot" />
                )}
              </li>
            );
          })}
        </ol>
        {live != null && <div className={s.live} aria-live="polite" data-done={cards.length === max ? '' : undefined}>{live}</div>}
      </div>

      <div className={s.entry}>
        <div className={s.field} data-error={errorText ? '' : undefined}>
          <input
            className={s.input}
            value={text}
            placeholder={max === 4 ? 'Type or paste, e.g. Kc4d3h2s' : 'Type or paste, e.g. 7s5d4c3h2s'}
            aria-label="Cards as text"
            aria-invalid={firstErr ? true : undefined}
            aria-describedby={errorText ? `${uid}-err` : undefined}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); if (onDone && full) onDone(); }
            }}
          />
        </div>
      </div>
      {errorText && (
        <div id={`${uid}-err`} className={s.error} role="alert">
          {firstErr && (
            <span className={s.errText} aria-hidden>
              {text.slice(0, firstErr.start)}<mark className={s.bad}>{text.slice(firstErr.start, firstErr.end) || ' '}</mark>{text.slice(firstErr.end)}
            </span>
          )}
          <span>{errorText}</span>
        </div>
      )}

      <div
        className={s.grid}
        role="grid"
        aria-label={`Deck: ${cards.length} of ${max} picked`}
        data-roving=""
        onKeyDown={onGridKey}
        style={{ gridTemplateColumns: `var(--cp-head) repeat(13, minmax(0, 1fr))` }}
      >
        <div role="row" className={s.headRow}>
          <span role="columnheader" className={s.corner} aria-hidden>{pending ? <span className={s.pending}>{pending === 'T' ? '10' : pending}…</span> : null}</span>
          {ranks.map((r) => <span key={r} role="columnheader" className={s.colHead} aria-label={r}>{r}</span>)}
        </div>
        {SUIT_ROWS.map((su, ri) => (
          <div role="row" key={su} className={s.row}>
            <span role="rowheader" className={s.rowHead} data-suit={su} aria-label={su}>{SUIT_GLYPH[su]}</span>
            {ranks.map((r, ci) => {
              const card = r + su;
              const at = inHand.get(card);
              const isDead = deadSet.has(card);
              const bad = offending.has(card);
              const state = at != null ? 'picked' : isDead ? 'dead' : 'live';
              return (
                <button
                  key={card}
                  ref={(el) => { cellRefs.current[ri * 13 + ci] = el; }}
                  type="button"
                  role="gridcell"
                  className={s.cell}
                  data-suit={su}
                  data-state={state}
                  data-bad={bad ? '' : undefined}
                  aria-selected={at != null}
                  aria-disabled={isDead || undefined}
                  aria-label={`${cardName(card)}${at != null ? `, picked ${at + 1}` : isDead ? ', already used' : ''}`}
                  title={isDead ? `${card}: already used (dead card)` : at != null ? `${card}: picked; click to remove` : card}
                  tabIndex={focus.r === ri && focus.c === ci ? 0 : -1}
                  onFocus={() => { if (focus.r !== ri || focus.c !== ci) setFocus({ r: ri, c: ci }); }}
                  onClick={() => { setFocus({ r: ri, c: ci }); toggle(card); }}
                >
                  <span className={s.rank}>{r}</span>
                  <span className={s.suit} aria-hidden>{SUIT_GLYPH[su]}</span>
                  {at != null && <span className={s.order} aria-hidden>{at + 1}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className={s.foot}>
        {layout === 'grid' && (
          <span className={s.hint} data-kbd-hint="">
            Type <Kbd keys={['7']} /><Kbd keys={['s']} /> to add · <Kbd keys={['Backspace']} /> removes last · <Kbd keys={['Enter']} /> {onDone ? 'done' : 'toggles'}
          </span>
        )}
        <span className={s.tools}>
          <button type="button" className={s.tool} onClick={() => commit(randomHand(max, exclude))} title="Deal a random hand from the live cards">
            <Icon name="dice" size={16} /> <span className={s.toolText}>Random</span>
          </button>
          {classSampler && classSampler.options.length > 0 && (
            <>
              <button
                ref={setClassBtn}
                type="button"
                className={s.tool}
                aria-haspopup="menu"
                aria-expanded={classOpen}
                aria-busy={sampling || undefined}
                aria-label={sampling ? 'Dealing a hand of the class' : 'Random from class'}
                title="Deal a random hand of a class from the live cards"
                data-open={classOpen ? '' : undefined}
                data-test="card-picker-class"
                onClick={() => { if (!sampling) setClassOpen((o) => !o); }}
                onKeyDown={(e) => {
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !sampling) { e.preventDefault(); setClassOpen(true); }
                }}
              >
                <Icon name="dice" size={16} /> <span className={s.toolText}>{sampling ? 'Dealing…' : 'Random from class'}</span>
                <Icon name="chevron-down" size={16} className={s.toolChev} />
              </button>
              <Popover anchor={classBtn} open={classOpen} placement="bottom-start" onClose={() => setClassOpen(false)}>
                <div role="menu" aria-label="Random hand from class" className={s.classMenu} onKeyDown={onClassMenuKey}>
                  <div className={s.classHead} aria-hidden>Random hand from class</div>
                  {classSampler.options.map((o) => (
                    <button key={o.key} type="button" role="menuitem" className={s.classItem} onClick={() => fromClass(o.key)}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </Popover>
            </>
          )}
          <button type="button" className={s.tool} onClick={() => commit([])} disabled={cards.length === 0} title="Clear all cards">
            <Icon name="close" size={16} /> <span className={s.toolText}>Clear</span>
          </button>
          {onDone && (
            <button type="button" className={s.done} disabled={!full} onClick={onDone} title={full ? undefined : `Pick ${max} cards first`}>
              Done
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
