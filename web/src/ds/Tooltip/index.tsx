// Tooltip (SPEC §3.3 TooltipProps): hover / focus after `delay`, rendered in a portal above everything. Owner: WP0a.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TooltipProps } from '@contracts';
import s from './Tooltip.module.css';

export function Tooltip({ content, delay = 350, children }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const below = r.top < 64;
      setPos({ x: r.left + r.width / 2, y: below ? r.bottom + 6 : r.top - 6, below });
    }, delay);
  };
  const hide = () => { window.clearTimeout(timer.current); setPos(null); };

  return (
    <span
      ref={anchor}
      className={s.anchor}
      aria-describedby={pos ? id : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(e) => { if (e.key === 'Escape') hide(); }}
    >
      {children}
      {pos && createPortal(
        <div
          id={id}
          role="tooltip"
          className={s.tip}
          data-below={pos.below ? '' : undefined}
          style={{ left: pos.x, top: pos.y }}
        >
          {content}
        </div>,
        document.body,
      )}
    </span>
  );
}
