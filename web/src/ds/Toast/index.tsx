// Toast item + viewport (presentational). The ToastApi (`useToast`) lives in app/Toasts.tsx. Owner: WP0a.
import type { ReactNode } from 'react';
import { Icon } from '../icons/index.tsx';
import s from './Toast.module.css';

export type ToastKind = 'info' | 'warn' | 'error' | 'success';
export interface ToastProps { id: string; kind: ToastKind; title: string; body?: string; action?: { label: string; run(): void }; onDismiss(id: string): void }

export function Toast({ id, kind, title, body, action, onDismiss }: ToastProps) {
  const icon = kind === 'success' ? 'check' : kind === 'info' ? 'info' : 'warn';
  return (
    <div className={`${s.toast} ${s[kind]}`} role={kind === 'error' ? 'alert' : 'status'} data-test="toast">
      <Icon name={icon} size={16} className={s.icon} />
      <div className={s.content}>
        <div className={s.title}>{title}</div>
        {body && <div className={s.body}>{body}</div>}
      </div>
      {action && (
        <button
          type="button"
          className={s.action}
          data-test={action.label === 'Undo' ? 'toast-undo' : 'toast-action'}
          onClick={() => { action.run(); onDismiss(id); }}
        >
          {action.label}
        </button>
      )}
      <button type="button" className={s.dismiss} aria-label="Dismiss" onClick={() => onDismiss(id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

export function ToastViewport({ children }: { children: ReactNode }) {
  return <div className={s.viewport} aria-live="polite">{children}</div>;
}
