// Popover (SPEC §3.3 PopoverProps): portal, positioned at the anchor, closes on outside pointer-down and Esc.
// Marked `data-overlay` so the hotkey manager suspends non-modal scopes while it is open (§2.11). Owner: WP0a.
// Focus: once per opening, after the box is placed and visible, focus moves to `[data-autofocus]` or the first
// focusable child, so a popover opened from the keyboard (Alt+G) is usable at once. Esc is handled at the document
// (capture phase) so it closes the topmost popover even when focus is outside it; focus then returns to the anchor.
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { PopoverProps } from '@contracts';
import s from './Popover.module.css';

const GAP = 6;
const FOCUSABLE = '[data-autofocus], button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])';
const HIDDEN: CSSProperties = { visibility: 'hidden' };

export function Popover({ anchor, open, placement = 'bottom-start', onClose, children }: PopoverProps) {
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>(HIDDEN);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; });

  // reset to hidden while closed, so a reopened popover is never shown (or focused) at a stale position
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) { setWasOpen(open); if (!open) setStyle(HIDDEN); }

  // placement; the DOM style is written synchronously so the focus below lands on a visible element
  useLayoutEffect(() => {
    if (!open || !anchor || !box.current) return;
    const el = box.current;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = a.left;
      let top = a.bottom + GAP;
      if (placement === 'bottom') left = a.left + a.width / 2 - b.width / 2;
      if (placement === 'top') { left = a.left + a.width / 2 - b.width / 2; top = a.top - GAP - b.height; }
      if (placement === 'right') { left = a.right + GAP; top = a.top; }
      if (placement === 'left') { left = a.left - GAP - b.width; top = a.top; }
      left = Math.max(8, Math.min(left, vw - b.width - 8));
      if (top + b.height > vh - 8 && placement.startsWith('bottom')) top = Math.max(8, a.top - GAP - b.height);
      top = Math.max(8, top);
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.visibility = 'visible';
      setStyle({ left, top, visibility: 'visible' });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, anchor, placement]);

  // focus once per opening (after placement made the box visible)
  useLayoutEffect(() => {
    if (!open || !anchor || !box.current) return;
    const el = box.current;
    if (!el.contains(document.activeElement)) el.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
  }, [open, anchor]);

  // outside pointer-down and Esc (document level)
  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor?.contains(t)) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !box.current) return;
      const all = document.querySelectorAll('[data-overlay="popover"]');
      if (all[all.length - 1] !== box.current) return; // only the topmost popover reacts
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
      anchor?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor]);

  if (!open) return null;
  return createPortal(
    <div ref={box} className={s.pop} style={style} data-overlay="popover">
      {children}
    </div>,
    document.body,
  );
}
