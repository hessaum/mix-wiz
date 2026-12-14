// Dropdown menu with disabled-with-reason options (listbox in a Popover). Keyboard: ↑/↓ move, Enter / Space choose,
// Esc closes (Popover). The trigger shows the current label and a chevron.
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Popover } from '@ds';
import s from './Menu.module.css';

export interface MenuOption<T extends string> { value: T; label: string; hint?: string; reason?: string | null; group?: string; kbd?: string }

export interface MenuProps<T extends string> {
  value: T;
  options: MenuOption<T>[];
  onChange(v: T): void;
  ariaLabel: string;
  prefix?: ReactNode;
  test?: string;
  width?: number;
  /** Fixed trigger text (action menus); the current option's label otherwise. */
  triggerLabel?: string;
}

export function Menu<T extends string>({ value, options, onChange, ariaLabel, prefix, test, width, triggerLabel }: MenuProps<T>) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.value === value);
  const [active, setActive] = useState(0);

  const openMenu = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (o: MenuOption<T>) => {
    if (o.reason) return;
    onChange(o.value);
    setOpen(false);
    anchor?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + d + options.length) % options.length);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const o = options[active];
      if (o) choose(o);
    } else if (e.key === 'Home') { e.preventDefault(); setActive(0); } else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
  };
  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        className={s.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={triggerLabel ?? `${ariaLabel}: ${cur?.label ?? value}`}
        data-test={test}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); openMenu(); } }}
      >
        {prefix && <span className={s.prefix}>{prefix}</span>}
        <span className={s.cur}>{triggerLabel ?? cur?.label ?? value}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-start">
        <div className={s.list} role="listbox" aria-label={ariaLabel} tabIndex={0} onKeyDown={onKey} style={width ? { width } : undefined} data-autofocus="">
          {options.map((o, i) => {
            const head = o.group && (i === 0 || options[i - 1].group !== o.group) ? o.group : null;
            return (
              <div key={o.value}>
                {head && <div className={s.group}>{head}</div>}
                <div
                  role="option"
                  aria-selected={!triggerLabel && o.value === value}
                  aria-disabled={o.reason ? true : undefined}
                  className={s.opt}
                  data-active={i === active ? '' : undefined}
                  data-test={test ? `${test}-${o.value}` : undefined}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(o)}
                >
                  <span className={s.check} aria-hidden>{!triggerLabel && o.value === value ? <Icon name="check" size={16} /> : null}</span>
                  <span className={s.body}>
                    <span className={s.label}>{o.label}{o.kbd && <span className={s.kbd}>{o.kbd}</span>}</span>
                    {o.reason ? <span className={s.reason}>{o.reason}</span> : o.hint ? <span className={s.hint}>{o.hint}</span> : null}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
