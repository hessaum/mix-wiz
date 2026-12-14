// Toggle (SPEC §3.3 ToggleProps): an accessible switch (`role="switch"`) with its visible label; Space / Enter toggle.
// `disabled` keeps it focusable (aria-disabled) so `disabledReason` stays reachable as the tooltip. Owner: WP1.
import type { ToggleProps } from '@contracts';
import s from './Toggle.module.css';

export function Toggle({ checked, onChange, label, disabled, disabledReason }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      title={disabled ? disabledReason : undefined}
      className={s.toggle}
      data-on={checked ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      onClick={() => { if (!disabled) onChange(!checked); }}
    >
      <span className={s.track} aria-hidden><span className={s.thumb} /></span>
      <span className={s.label}>{label}</span>
    </button>
  );
}
