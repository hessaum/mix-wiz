// TextField (SPEC §3.3 TextFieldProps). `errorAt` places a caret under the offending character. Owner: WP0a.
import { useId } from 'react';
import type { TextFieldProps } from '@contracts';
import s from './TextField.module.css';

export function TextField({ value, onChange, placeholder, error, errorAt, mono, prefix, suffix, onEnter, ariaLabel }: TextFieldProps) {
  const errId = useId();
  return (
    <div className={s.wrap}>
      <div className={s.field} data-error={error ? '' : undefined} data-mono={mono ? '' : undefined}>
        {prefix != null && <span className={s.affix}>{prefix}</span>}
        <input
          className={s.input}
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }}
        />
        {suffix != null && <span className={s.affix}>{suffix}</span>}
      </div>
      {error && (
        <div className={s.error} id={errId} role="alert">
          {errorAt != null && mono && <pre className={s.caret} aria-hidden>{`${value}\n${' '.repeat(Math.max(0, errorAt))}^`}</pre>}
          {error}
        </div>
      )}
    </div>
  );
}
