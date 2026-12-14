// Sheet (SPEC §3.3 SheetProps, §2.13 xs): a bottom sheet with snap points peek / half / full. Drag the handle (or the
// header) to resize, or tap the handle to cycle peek → half → full; release snaps to the nearest point, and dragging well below the smallest closes it. The handle
// is a button: ↑ / ↓ move between snaps, Enter / Space cycle, Esc closes. `peek` is non-modal (no scrim, the page
// stays usable: Study's "class + mix" peek); half and full are modal (scrim, focus trap, `aria-modal`).
// Height changes animate with `--dur-2` (off under reduced motion). Pads `env(safe-area-inset-bottom)`. Owner: WP1.
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { SheetProps } from '@contracts';
import { Icon } from '../icons/index.tsx';
import { useDialogFocus } from '../Drawer/useDialogFocus.ts';
import s from './Sheet.module.css';

type Snap = 'peek' | 'half' | 'full';
const ORDER: Snap[] = ['peek', 'half', 'full'];
/** Pointer travel (px) before a press on the handle / header becomes a drag. */
const DRAG_SLOP = 4;
const SNAP_LABEL: Record<Snap, string> = { peek: 'peek', half: 'half screen', full: 'full screen' };

function snapPx(p: Snap): number {
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  return p === 'peek' ? 168 : p === 'half' ? Math.round(vh * 0.5) : vh - 40;
}

export function Sheet({ open, snap, initial, title, onClose, children }: SheetProps) {
  const points = ORDER.filter((p) => (snap ?? ORDER).includes(p));
  const start = initial && points.includes(initial) ? initial : points.includes('half') ? 'half' : points[0];
  const [at, setAt] = useState<Snap>(start);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) { setWasOpen(open); if (open) setAt(start); }
  const [dragH, setDragH] = useState<number | null>(null);
  const drag = useRef<{ y: number; h: number; id: number; moved: boolean; cur: number } | null>(null);
  const suppressClick = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const modal = at !== 'peek';
  const onKeyDown = useDialogFocus(open, panel, onClose, { trap: modal, focus: true });

  if (!open) return null;

  const step = (dir: 1 | -1) => {
    const i = points.indexOf(at);
    const next = points[Math.max(0, Math.min(points.length - 1, i + dir))];
    setAt(next);
  };
  const onHandleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(-1); }
  };
  const cycle = () => {
    const i = points.indexOf(at);
    setAt(points[(i + 1) % points.length]);
  };

  // Drag: the pointer is captured only once it has moved past DRAG_SLOP, so a tap on the handle stays an ordinary
  // click (the button's onClick cycles the snap). After a real drag the click that may follow is swallowed.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-drag]')) return;
    const h0 = panel.current?.getBoundingClientRect().height ?? snapPx(at);
    drag.current = { y: e.clientY, h: h0, id: e.pointerId, moved: false, cur: h0 };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) {
      if (Math.abs(e.clientY - d.y) < DRAG_SLOP) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    d.cur = Math.max(40, Math.min(window.innerHeight - 24, d.h + (d.y - e.clientY)));
    setDragH(d.cur);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return; // a tap: the handle's click (if it was on the handle) does the rest
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 0);
    const h = d.cur; // from the ref: the state may not have re-rendered between the last move and the release
    setDragH(null);
    if (h < snapPx(points[0]) - 64) { onClose(); return; }
    let best = points[0];
    for (const p of points) if (Math.abs(snapPx(p) - h) < Math.abs(snapPx(best) - h)) best = p;
    setAt(best);
  };

  const height = dragH ?? snapPx(at);
  return createPortal(
    <>
      {modal && <div className={s.scrim} onPointerDown={onClose} aria-hidden />}
      <div
        ref={panel}
        className={s.sheet}
        data-snap={at}
        data-dragging={dragH != null ? '' : undefined}
        style={{ height }}
        role="dialog"
        aria-modal={modal || undefined}
        aria-labelledby={title != null ? titleId : undefined}
        aria-label={title == null ? 'Sheet' : undefined}
        data-overlay={modal ? 'sheet' : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className={s.grab} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <button
            type="button"
            className={s.handle}
            aria-label={`Resize sheet (now ${SNAP_LABEL[at]}); arrow up or down to change`}
            data-autofocus=""
            onClick={() => { if (!suppressClick.current) cycle(); }}
            onKeyDown={onHandleKey}
          >
            <span className={s.bar} aria-hidden />
          </button>
          <div className={s.head}>
            {title != null && <h2 id={titleId} className={s.title}>{title}</h2>}
            <button type="button" className={s.close} aria-label="Close" onClick={onClose} data-no-drag="">
              <Icon name="close" size={20} />
            </button>
          </div>
        </div>
        <div className={s.body}>{children}</div>
      </div>
    </>,
    document.body,
  );
}
