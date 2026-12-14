// Segmented control (SPEC §3.3 SegmentedProps): a radio group. Roving tabindex (only the checked option is in the tab
// order); ←/→ (and ↑/↓) select the previous / next enabled option, Home / End the first / last. Disabled options
// are skipped by the keys; their reason is a `title`, an aria-describedby text and (tap / click) a visible
// ReasonBubble. `data-roving` tells the hotkey
// manager that arrows belong to this widget while it has focus (§2.11). Owner: WP1.
import { useId, useRef, type KeyboardEvent } from 'react';
import type { SegmentedProps } from '@contracts';
import { Kbd } from '../Kbd/index.tsx';
import { ReasonBubble, useReasonBubble } from '../Tabs/ReasonBubble.tsx';
import s from './Segmented.module.css';

export function Segmented<T extends string>({ value, options, onChange, size = 'md', ariaLabel }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId();
  const [reason, showReason, hideReason] = useReasonBubble();
  const current = options.findIndex((o) => o.value === value);
  const tabStop = current >= 0 && !options[current].disabled ? current : options.findIndex((o) => !o.disabled);

  const move = (from: number, dir: 1 | -1 | 'first' | 'last') => {
    const n = options.length;
    const order = dir === 'first' ? [...Array(n).keys()]
      : dir === 'last' ? [...Array(n).keys()].reverse()
        : Array.from({ length: n - 1 }, (_, k) => (from + dir * (k + 1) + n * n) % n);
    const next = order.find((i) => !options[i].disabled);
    if (next == null || next === from) return;
    refs.current[next]?.focus();
    onChange(options[next].value);
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); move(i, 1); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); move(i, -1); }
    else if (k === 'Home') { e.preventDefault(); move(i, 'first'); }
    else if (k === 'End') { e.preventDefault(); move(i, 'last'); }
  };

  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`${s.group} ${s[size]}`} data-roving="">
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-disabled={o.disabled || undefined}
            tabIndex={i === tabStop ? 0 : -1}
            className={s.opt}
            data-checked={checked ? '' : undefined}
            data-disabled={o.disabled ? '' : undefined}
            title={o.disabled && o.reason ? o.reason : undefined}
            aria-describedby={o.disabled && o.reason ? `${uid}-r${i}` : undefined}
            onClick={(e) => {
              if (o.disabled) { if (o.reason) showReason(e.currentTarget, o.reason); return; }
              if (!checked) onChange(o.value);
            }}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span className={s.text}>{o.label}</span>
            {o.kbd && <Kbd keys={[o.kbd]} />}
            {o.disabled && o.reason && <span id={`${uid}-r${i}`} hidden>{o.reason}</span>}
          </button>
        );
      })}
      <ReasonBubble state={reason} onClose={hideReason} />
    </div>
  );
}
