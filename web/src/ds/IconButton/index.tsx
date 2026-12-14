// Icon-only button (SPEC §3.3 IconButtonProps). `label` is the accessible name and the tooltip. Owner: WP0a.
import type { IconButtonProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import s from './IconButton.module.css';

export function IconButton({ icon, label, kbd, active, size = 'md', onClick }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`${s.btn} ${s[size]}`}
      aria-label={label}
      aria-pressed={active ?? undefined}
      data-active={active ? '' : undefined}
      title={kbd ? `${label} (${kbd})` : label}
      onClick={onClick}
    >
      <Icon name={icon} size={size === 'sm' ? 16 : 20} />
    </button>
  );
}
