// Slider (SPEC §3.3 SliderProps): a native range input (full keyboard support: ←/→ ↑/↓ step, PageUp/PageDown,
// Home/End) styled with the brand fill, plus optional marks under the track; a mark is a button that sets its value.
// Owner: WP1.
import type { CSSProperties } from 'react';
import type { SliderProps } from '@contracts';
import s from './Slider.module.css';

export function Slider({ value, min, max, step = 1, marks, onChange, ariaLabel }: SliderProps) {
  const span = max - min || 1;
  const pct = ((Math.max(min, Math.min(max, value)) - min) / span) * 100;
  const markText = marks?.find((m) => m.value === value)?.label;
  return (
    <div className={s.slider} style={{ '--fill': `${pct}%` } as CSSProperties}>
      <input
        type="range"
        className={s.input}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        aria-valuetext={markText ?? undefined}
        data-roving=""
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {marks && marks.length > 0 && (
        <div className={s.marks} aria-hidden>
          {marks.map((m) => {
            const left = ((m.value - min) / span) * 100;
            return (
              <button
                key={m.value}
                type="button"
                tabIndex={-1}
                className={s.mark}
                data-on={m.value === value ? '' : undefined}
                data-edge={left <= 2 ? 'start' : left >= 98 ? 'end' : undefined}
                style={{ left: `${left}%` }}
                onClick={() => onChange(m.value)}
              >
                <span className={s.tick} />
                <span className={s.markLabel}>{m.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
