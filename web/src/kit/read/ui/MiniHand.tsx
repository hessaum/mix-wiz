// Compact text hand ("9♠ 7♦ 5♣ 4♥ 2♣") in suit colours (the `--suit-*` vars, so the 2/4-colour deck pref applies).
import { prettyCard, suitOf } from '../lib/hand.ts';
import s from './MiniHand.module.css';

export function MiniHand({ cards, dim, title }: { cards: readonly string[]; dim?: boolean; title?: string }) {
  return (
    <span className={s.hand} data-dim={dim ? '' : undefined} title={title} aria-label={cards.map(prettyCard).join(' ')}>
      {cards.map((c, i) => <span key={i} className={s.card} data-suit={suitOf(c)}>{prettyCard(c)}</span>)}
    </span>
  );
}
