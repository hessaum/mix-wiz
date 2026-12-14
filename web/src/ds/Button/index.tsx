// Button (SPEC §3.3 ButtonProps). Owner: WP0a.
import type { ButtonProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Kbd } from '../Kbd/index.tsx';
import s from './Button.module.css';

export function Button({ variant = 'secondary', size = 'md', actionColor, ink, kbd, icon, loading, disabled, disabledReason, title, onClick, children }: ButtonProps) {
  const off = disabled || loading;
  const style = variant === 'action' && actionColor ? { background: actionColor, color: ink ?? 'var(--ink-dark)' } : undefined;
  return (
    <button
      type="button"
      className={`${s.btn} ${s[variant]} ${s[size]}`}
      style={style}
      aria-disabled={off || undefined}
      aria-busy={loading || undefined}
      title={disabled && disabledReason ? disabledReason : title}
      data-disabled={off ? '' : undefined}
      onClick={(e) => { if (off) { e.preventDefault(); return; } onClick?.(e); }}
    >
      {loading ? <span className={s.spinner} aria-hidden /> : icon ? <Icon name={icon} size={size === 'lg' ? 20 : 16} /> : null}
      {children != null && <span className={s.label}>{children}</span>}
      {kbd && <Kbd keys={kbd.split('+')} />}
    </button>
  );
}
