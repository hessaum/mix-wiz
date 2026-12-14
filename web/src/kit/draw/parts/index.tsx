// Shared building blocks of the draw toolkit and family panels (WP4): section frame, async state frame, inline note.
import type { ReactNode } from 'react';
import { Banner, Icon } from '@ds';
import type { Async } from '../source.tsx';
import s from './parts.module.css';

export const partsCss = s;

export function Section({ title, sub, tags, actions, children, id, testId }: {
  title: ReactNode; sub?: ReactNode; tags?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; testId?: string;
}) {
  return (
    <section className={s.section} aria-labelledby={id ? `${id}-t` : undefined} data-test={testId}>
      <div className={s.head}>
        <h3 className={s.title} id={id ? `${id}-t` : undefined}>{title}</h3>
        {sub != null && <span className={s.sub}>{sub}</span>}
        <span className={s.spacer} />
        {tags && <span className={s.tags}>{tags}</span>}
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Note({ children, icon = 'info' }: { children: ReactNode; icon?: 'info' | 'warn' }) {
  return <div className={s.note}><Icon name={icon} size={16} /><div>{children}</div></div>;
}

export function Caption({ children }: { children: ReactNode }) {
  return <p className={s.caption}>{children}</p>;
}

export function SkeletonLines({ rows = 4 }: { rows?: number }) {
  return (
    <div className={s.skeleton} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className={s.skelLine} style={{ width: `${90 - ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

/**
 * Renders an async value with the §2.12 states: first load → skeleton; switch → stale content at 60 % + thin progress;
 * error → Banner with Retry (stale content kept). `children` receives the ready (or stale) value.
 */
export function AsyncFrame<T>({ res, rows = 4, children, errorTitle = 'Could not load this panel' }: {
  res: Async<T>; rows?: number; children: (v: T) => ReactNode; errorTitle?: string;
}) {
  if (res.status === 'idle') return null;
  if (res.status === 'ready' && res.data != null) return <>{children(res.data)}</>;
  if (res.status === 'loading') {
    if (res.prev == null) return <SkeletonLines rows={rows} />;
    return (
      <div aria-busy="true">
        <div className={s.progress} />
        <div className={s.stale}>{children(res.prev)}</div>
      </div>
    );
  }
  return (
    <div>
      <Banner kind="error" title={errorTitle} body={res.error ?? undefined} action={{ label: 'Retry', run: res.retry }} />
      {res.prev != null && <div className={s.stale}>{children(res.prev)}</div>}
    </div>
  );
}
