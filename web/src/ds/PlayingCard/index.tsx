// PlayingCard (SPEC §3.3 PlayingCardProps, §3 visual specifics): 2.5 : 3.5 light face, rank top-left (mono 700), suit
// glyph centred at 60 %, ink from the `--suit-*` vars only (so the 2-/4-colour deck toggle works; gotchas 13/39/64).
// States: selected (brand ring), discard (lifted −8 px + diagonal strike), dead (greyed + strike, not clickable),
// dim (40 %), new (deal flip + 1 s brand glow; static under reduced motion), back (brand diamond lattice).
// Clickable cards are buttons named "seven of spades, marked for discard" etc.; `kbd` shows its key under the card.
// Owner: WP1.
import type { PlayingCardProps } from '@contracts';
import { Kbd } from '../Kbd/index.tsx';
import { cardName, cardParts, SUIT_GLYPH } from './card.ts';
import s from './PlayingCard.module.css';

const STATE_TEXT: Partial<Record<NonNullable<PlayingCardProps['state']>, string>> = {
  selected: 'selected', discard: 'marked for discard', dead: 'unavailable', new: 'new card',
};

export function PlayingCard({ card, size = 'md', state = 'normal', onClick, kbd }: PlayingCardProps) {
  const parts = state === 'back' ? null : cardParts(card);
  const back = state === 'back' || !parts;
  const name = back ? 'face-down card' : cardName(card);
  const extra = STATE_TEXT[state];
  const label = extra ? `${name}, ${extra}` : name;

  const face = back ? (
    <span className={s.face} data-back="" aria-hidden><span className={s.mark}>◆</span></span>
  ) : (
    <span className={s.face} data-suit={parts.suit} aria-hidden>
      <span className={s.rank}>{parts.rank}</span>
      <span className={s.corner}>{SUIT_GLYPH[parts.suit]}</span>
      <span className={s.pip}>{SUIT_GLYPH[parts.suit]}</span>
      {(state === 'discard' || state === 'dead') && <span className={s.strike} />}
    </span>
  );

  const common = { className: `${s.card} ${s[size]}`, 'data-state': state };
  const interactive = !!onClick && state !== 'dead';
  return (
    <span className={s.wrap} data-size={size}>
      {interactive ? (
        <button
          type="button"
          {...common}
          aria-label={label}
          aria-pressed={state === 'selected' || state === 'discard' ? true : state === 'normal' ? false : undefined}
          onClick={onClick}
        >
          {face}
        </button>
      ) : (
        <span {...common} role="img" aria-label={label} aria-disabled={state === 'dead' || undefined}>{face}</span>
      )}
      {kbd && <span className={s.kbd}><Kbd keys={[kbd]} /></span>}
    </span>
  );
}
