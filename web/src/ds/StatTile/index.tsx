// StatTile (SPEC §3.3 StatTileProps): label, big tabular value, optional sub line, tone and an info tooltip.
// The value never wraps: a trailing unit in a string value is set smaller; an overlong number ellipsises.
// Tone is never colour-only: good / warn / bad also get a glyph (▲ ● ▼) before the value. Owner: WP1.
import type { StatTileProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Tooltip } from '../Tooltip/index.tsx';
import s from './StatTile.module.css';

const TONE_GLYPH = { good: '▲', warn: '●', bad: '▼' } as const;
const TONE_TEXT = { good: 'good', warn: 'caution', bad: 'bad' } as const;
/** "−2.4 bb/100" → number "−2.4" + unit "bb/100" (the unit is set smaller; the value never wraps). */
const UNIT_SPLIT = /^([−+-]?[\d.,]+%?)\s+(\S.*)$/;

export function StatTile({ label, value, sub, tone, tooltip, compact }: StatTileProps) {
  return (
    <div className={s.tile} data-tone={tone} data-compact={compact ? '' : undefined}>
      <div className={s.label}>
        <span className={s.labelText}>{label}</span>
        {tooltip != null && (
          <Tooltip content={tooltip}>
            <span className={s.info} tabIndex={0} role="img" aria-label={`About ${label}`}><Icon name="info" size={16} /></span>
          </Tooltip>
        )}
      </div>
      <div className={s.value}>
        {tone && <span className={s.glyph} aria-hidden>{TONE_GLYPH[tone]}</span>}
        {(() => {
          const m = typeof value === 'string' ? UNIT_SPLIT.exec(value) : null;
          return m
            ? <><span className={s.num}>{m[1]}</span><span className={s.unit}>{m[2]}</span></>
            : <span className={s.num}>{value}</span>;
        })()}
        {tone && <span className="visually-hidden"> ({TONE_TEXT[tone]})</span>}
      </div>
      {sub != null && <div className={s.sub}>{sub}</div>}
    </div>
  );
}
