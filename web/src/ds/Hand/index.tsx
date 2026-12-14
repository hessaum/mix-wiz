// Hand (SPEC §3.3 HandProps): a row of PlayingCards with an optional label. With `onToggle`, each card is a toggle
// button (discard marking; Space / Enter or click) and shows its digit key 1–5 (the digits themselves are bound by
// the Practice table's hotkeys). `newIdx` marks freshly dealt cards. Owner: WP1.
import type { HandProps } from '@contracts';
import { PlayingCard } from '../PlayingCard/index.tsx';
import s from './Hand.module.css';

export function Hand({ cards, size = 'md', discards, onToggle, newIdx, label }: HandProps) {
  const fresh = new Set(newIdx ?? []);
  const marked = discards?.filter(Boolean).length ?? 0;
  return (
    <div className={s.hand} data-size={size}>
      {label != null && <div className={s.label}>{label}</div>}
      <div className={s.cards} data-lift={onToggle || discards?.some(Boolean) ? '' : undefined} role="group" aria-label={onToggle ? `Your cards: ${marked} marked for discard` : 'Cards'}>
        {cards.map((c, i) => (
          <PlayingCard
            key={`${c}-${i}`}
            card={c}
            size={size}
            state={discards?.[i] ? 'discard' : fresh.has(i) ? 'new' : c === '' || c === '??' ? 'back' : 'normal'}
            onClick={onToggle ? () => onToggle(i) : undefined}
            kbd={onToggle && cards.length <= 9 ? String(i + 1) : undefined}
          />
        ))}
      </div>
    </div>
  );
}
