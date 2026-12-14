// EmptyState (SPEC §3.3 EmptyStateProps). Owner: WP0a.
import type { EmptyStateProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { Button } from '../Button/index.tsx';
import s from './EmptyState.module.css';

export function EmptyState({ icon = 'info', title, body, action }: EmptyStateProps) {
  return (
    <div className={s.empty}>
      <span className={s.icon}><Icon name={icon} size={24} /></span>
      <div className={s.title}>{title}</div>
      {body != null && <div className={s.body}>{body}</div>}
      {action && <Button variant="secondary" onClick={action.run}>{action.label}</Button>}
    </div>
  );
}
