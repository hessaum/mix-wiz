// Select (SPEC §3.3 SelectProps): a button + listbox popover (WP0a Popover). Groups render as labelled sections;
// disabled options stay visible with their reason as a second line (readable on touch, not only on hover).
// Keyboard: on the button ↓ / ↑ / Enter / Space open; in the list ↑ / ↓ / Home / End move, type-ahead jumps by
// label, Enter / Space choose, Esc / Tab close (focus returns to the button). `aria-activedescendant` keeps the
// focus on the list. Owner: WP1.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { SelectProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Popover } from '../Popover/index.tsx';
import s from './Select.module.css';

export function Select<T extends string>({ value, options, onChange, ariaLabel }: SelectProps<T>) {
  const id = useId();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const current = options.find((o) => o.value === value);
  const enabled = useMemo(() => options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0), [options]);

  const openList = (at?: 'first' | 'last') => {
    const cur = options.findIndex((o) => o.value === value && !o.disabled);
    setActive(at === 'first' ? enabled[0] ?? 0 : at === 'last' ? enabled[enabled.length - 1] ?? 0 : cur >= 0 ? cur : enabled[0] ?? 0);
    setOpen(true);
  };
  const close = (refocus = true) => { setOpen(false); if (refocus) btn?.focus({ preventScroll: true }); };
  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    close();
    if (o.value !== value) onChange(o.value);
  };

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  const moveBy = (d: 1 | -1) => {
    const pos = enabled.indexOf(active);
    const next = enabled[Math.max(0, Math.min(enabled.length - 1, (pos < 0 ? (d > 0 ? -1 : enabled.length) : pos) + d))];
    if (next != null) setActive(next);
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveBy(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveBy(-1); }
    else if (e.key === 'Home') { e.preventDefault(); if (enabled.length) setActive(enabled[0]); }
    else if (e.key === 'End') { e.preventDefault(); if (enabled.length) setActive(enabled[enabled.length - 1]); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
    else if (e.key === 'Tab') { close(false); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const t = typed.current;
      t.text = now - t.at < 700 ? t.text + e.key.toLowerCase() : e.key.toLowerCase();
      t.at = now;
      const startPos = enabled.indexOf(active);
      const ordered = [...enabled.slice(startPos + (t.text.length === 1 ? 1 : 0)), ...enabled.slice(0, startPos + (t.text.length === 1 ? 1 : 0))];
      const hit = ordered.find((i) => options[i].label.toLowerCase().startsWith(t.text));
      if (hit != null) { e.preventDefault(); setActive(hit); }
    }
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); openList('last'); }
  };

  // groups in first-appearance order
  const sections: { group: string | undefined; items: number[] }[] = [];
  options.forEach((o, i) => {
    const last = sections[sections.length - 1];
    if (last && last.group === o.group) last.items.push(i);
    else sections.push({ group: o.group, items: [i] });
  });

  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className={s.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}: ${current?.label ?? 'none'}`}
        data-open={open ? '' : undefined}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onButtonKey}
      >
        <span className={s.value}>{current?.label ?? '—'}</span>
        <Icon name="chevron-down" size={16} className={s.chev} />
      </button>
      <Popover anchor={btn} open={open} placement="bottom-start" onClose={() => setOpen(false)}>
        <div
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={0}
          data-autofocus=""
          data-roving=""
          aria-activedescendant={`${id}-${active}`}
          className={s.list}
          style={{ minWidth: btn ? btn.getBoundingClientRect().width : undefined }}
          onKeyDown={onListKey}
        >
          {sections.map((sec, si) => (
            <div key={si} role={sec.group ? 'group' : undefined} aria-label={sec.group}>
              {sec.group && <div className={s.group} aria-hidden>{sec.group}</div>}
              {sec.items.map((i) => {
                const o = options[i];
                const sel = o.value === value;
                return (
                  <div
                    key={o.value}
                    id={`${id}-${i}`}
                    data-idx={i}
                    role="option"
                    aria-selected={sel}
                    aria-disabled={o.disabled || undefined}
                    className={s.option}
                    data-active={i === active ? '' : undefined}
                    data-disabled={o.disabled ? '' : undefined}
                    title={o.disabled ? o.reason : undefined}
                    onPointerMove={() => { if (!o.disabled && active !== i) setActive(i); }}
                    onClick={() => choose(i)}
                  >
                    <span className={s.check} aria-hidden>{sel ? <Icon name="check" size={16} /> : null}</span>
                    <span className={s.optText}>
                      <span>{o.label}</span>
                      {o.disabled && o.reason && <span className={s.reason}>{o.reason}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}
