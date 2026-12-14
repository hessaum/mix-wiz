// Modal (SPEC §3.3 ModalProps): portal, scrim, focus trap, Esc closes, focus restored on close. `aria-modal`
// makes the hotkey manager suspend non-modal scopes (§2.11). At xs the dialog becomes full-screen. Owner: WP0a.
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { ModalProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import s from './Modal.module.css';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({ open, title, size = 'md', footer, initialFocus, onClose, children }: ModalProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const target = (initialFocus && dialog.current?.querySelector<HTMLElement>(initialFocus))
      || dialog.current?.querySelector<HTMLElement>(FOCUSABLE) || dialog.current;
    target?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [open, initialFocus]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
    if (e.key !== 'Tab' || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (items.length === 0) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return createPortal(
    <div className={s.scrim} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialog}
        className={`${s.dialog} ${s[size]}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-overlay="modal"
        onKeyDown={onKeyDown}
      >
        <header className={s.head}>
          <h2 id={titleId} className={s.title}>{title}</h2>
          <button type="button" className={s.close} aria-label="Close" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className={s.body}>{children}</div>
        {footer != null && <footer className={s.foot}>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
