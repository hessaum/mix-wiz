// Banner (SPEC §3.3 BannerProps). Owner: WP0a.
import type { BannerProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import s from './Banner.module.css';

export function Banner({ kind, title, body, action, onDismiss }: BannerProps) {
  return (
    <div className={`${s.banner} ${s[kind]}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon name={kind === 'info' ? 'info' : 'warn'} size={16} className={s.icon} />
      <div className={s.content}>
        <div className={s.title}>{title}</div>
        {body != null && <div className={s.body}>{body}</div>}
      </div>
      {action && <button type="button" className={s.action} onClick={action.run}>{action.label}</button>}
      {onDismiss && (
        <button type="button" className={s.dismiss} aria-label="Dismiss" onClick={onDismiss}>
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
