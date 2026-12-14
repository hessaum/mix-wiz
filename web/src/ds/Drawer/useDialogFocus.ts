// Focus management shared by Drawer and Sheet: initial focus, Tab trap, Esc, focus restore. Owner: WP1.
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Returns the dialog's keydown handler. `trap` keeps Tab inside; Esc always calls onClose. */
export function useDialogFocus(open: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void, opts: { trap: boolean; focus: boolean }) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const { focus } = opts;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    if (focus) {
      const el = ref.current;
      const target = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el;
      target?.focus({ preventScroll: true });
    }
    return () => {
      if (focus && prev && document.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [open, ref, focus]);

  return (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeRef.current(); return; }
    if (!opts.trap || e.key !== 'Tab' || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (items.length === 0) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
}
