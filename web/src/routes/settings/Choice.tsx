// A labelled radio group (roving tabindex, ←/→ move and select) whose options carry `data-test` hooks. Owner: WP7.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import s from './Settings.module.css';

export interface ChoiceOption<T extends string> { value: T; label: ReactNode; hint?: string; test?: string }

export function Choice<T extends string>({ label, value, options, onChange, id }: { label: string; value: T; options: readonly ChoiceOption<T>[]; onChange(v: T): void; id?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const i = options.findIndex((o) => o.value === value);
    const n = options.length;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + n) % n : (i + 1) % n;
    onChange(options[j].value);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[j]?.focus();
  };
  return (
    <div ref={ref} className={s.choice} role="radiogroup" aria-label={label} id={id} onKeyDown={onKey} data-roving="">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1}
          className={s.choiceBtn} data-test={o.test} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
