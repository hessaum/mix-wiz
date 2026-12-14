// Panel (SPEC §3.3 PanelProps): a titled surface. `scroll` makes the body the scroll container (the panel then fills
// its parent's height); `dense` tightens paddings for grids and tables. Owner: WP1.
import { useId } from 'react';
import type { PanelProps } from '@contracts';
import s from './Panel.module.css';

export function Panel({ title, actions, dense, scroll, id, children }: PanelProps) {
  const titleId = useId();
  const hasHead = title != null || actions != null;
  return (
    <section
      id={id}
      className={s.panel}
      data-dense={dense ? '' : undefined}
      data-scroll={scroll ? '' : undefined}
      aria-labelledby={title != null ? titleId : undefined}
    >
      {hasHead && (
        <header className={s.head}>
          {title != null && <h3 id={titleId} className={s.title}>{title}</h3>}
          {actions != null && <div className={s.actions}>{actions}</div>}
        </header>
      )}
      <div className={s.body}>{children}</div>
    </section>
  );
}
