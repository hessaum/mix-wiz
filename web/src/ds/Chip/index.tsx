// Chip (SPEC §3.3 ChipProps). Owner: WP0a.
import type { ChipProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import s from './Chip.module.css';

export function Chip({ selected, disabled, disabledReason, swatch, count, glyph, onClick, onRemove, children }: ChipProps) {
  const body = (
    <>
      {swatch && <span className={s.swatch} style={{ background: swatch }} aria-hidden />}
      {glyph && <span className={s.glyph} aria-hidden>{glyph}</span>}
      <span className={s.text}>{children}</span>
      {count && <span className={s.count}>{count}</span>}
    </>
  );
  return (
    <span className={s.chip} data-selected={selected ? '' : undefined} data-disabled={disabled ? '' : undefined}>
      {onClick ? (
        <button
          type="button"
          className={s.main}
          aria-pressed={selected ?? undefined}
          aria-disabled={disabled || undefined}
          title={disabled ? disabledReason : undefined}
          onClick={() => { if (!disabled) onClick(); }}
        >
          {body}
        </button>
      ) : (
        <span className={s.main} title={disabled ? disabledReason : undefined}>{body}</span>
      )}
      {onRemove && (
        <button type="button" className={s.remove} aria-label="Remove" onClick={onRemove}>
          <Icon name="close" size={16} />
        </button>
      )}
    </span>
  );
}
