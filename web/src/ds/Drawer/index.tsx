// Drawer (SPEC §3.3 DrawerProps, §2.13 sm "right panel is a Drawer (I)"): a modal side panel in a portal. Scrim click
// and Esc close; focus moves in, is trapped, and returns to the opener; slides in over `--dur-2` (off under reduced
// motion). `aria-modal` makes the hotkey manager suspend page scopes while open (§2.11). At xs it takes the full
// width minus a 40 px reveal. Owner: WP1.
import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { DrawerProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { useDialogFocus } from './useDialogFocus.ts';
import s from './Drawer.module.css';

export function Drawer({ open, side, width = 360, title, onClose, children }: DrawerProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogFocus(open, panel, onClose, { trap: true, focus: true });
  if (!open) return null;
  return createPortal(
    <div className={s.scrim} data-side={side} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={panel}
        className={s.panel}
        style={{ width: `min(${width}px, calc(100vw - 40px))` }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title != null ? titleId : undefined}
        aria-label={title == null ? 'Panel' : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className={s.head}>
          {title != null && <h2 id={titleId} className={s.title}>{title}</h2>}
          <button type="button" className={s.close} aria-label="Close" onClick={onClose} data-autofocus="">
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className={s.body}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
