// Split (SPEC §3.3 SplitProps, §2.3.1): resizable panes. `orientation` 'h' lays panes side by side (vertical
// dividers), 'v' stacks them. `sizes` are weights (any unit; normalised), `min` per-pane minimums in px.
// Dividers are `role="separator"` with aria-valuenow; drag with the pointer, or focus and use ←/→ (↑/↓ for 'v')
// in 2 % steps (Shift 10 %), Home / End to the limits; double-click or Enter restores the reset sizes: `defaultSizes`
// when given (the preset), else the last `sizes` the panes moved to.
// Persistence, two modes:
// - uncontrolled (no `onSizes`): `sizes` are the initial / preset sizes; `storageKey` persists the panes in
//   localStorage (`mixwiz.split.<key>`) and wins over `sizes` at mount. A change of `sizes` (panel presets S / M / L)
//   resets the panes and becomes the reset target.
// - controlled (`onSizes` given): `sizes` is the persisted value (e.g. `memory.panels[layout] ?? preset`, §2.3.1) and
//   wins over localStorage; `onSizes(fr)` reports the fractions (sum 1) after a drag end, a keyboard step that moved
//   a divider (a step clamped at a limit reports nothing) or a reset.
//   When `sizes` comes back as one of the reported values (the consumer's echo, even a late one) the panes stay put;
//   any other `sizes` (a preset) moves the panes and becomes the reset target. Pass the preset as `defaultSizes` so a
//   reset returns to it even when `sizes` is a persisted drag. localStorage is written only when `storageKey` is given
//   too. The state transitions are the pure `initSplit` / `syncSplit` in math.ts (tested).
// Below 600 px a horizontal split stacks (dividers hidden) so nothing scrolls sideways at xs (§2.13). Owner: WP1.
import { Children, useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { SplitProps } from '@contracts';
import { initSplit, moveDivider, parseStoredSizes, rememberSent, syncSplit, type SplitModel } from './math.ts';
import s from './Split.module.css';

const PREFIX = 'mixwiz.split.';

function readStored(key: string | undefined, n: number): number[] | null {
  if (!key) return null;
  try { return parseStoredSizes(localStorage.getItem(PREFIX + key), n); } catch { return null; }
}

export function Split({ orientation, sizes, defaultSizes, min, storageKey, onSizes, children }: SplitProps) {
  const panes = Children.toArray(children);
  const n = panes.length;
  const controlled = !!onSizes;
  const inputs = { sizes, defaultSizes, n, controlled };
  const [state, setState] = useState<SplitModel>(() => initSplit(inputs, controlled ? null : readStored(storageKey, n)));
  const synced = syncSplit(state, inputs);
  if (synced !== state) setState(synced);
  const { fr, base } = synced;
  const box = useRef<HTMLDivElement>(null);
  const frRef = useRef(fr);
  useEffect(() => { frRef.current = state.fr; }, [state.fr]);
  const drag = useRef<{ i: number; start: number; startFr: number[]; total: number } | null>(null);

  useEffect(() => {
    if (!storageKey) return;
    try { localStorage.setItem(PREFIX + storageKey, JSON.stringify(state.fr.map((x) => Math.round(x * 10000) / 10000))); } catch { /* quota / private mode */ }
  }, [state.fr, storageKey]);

  const totalPx = useCallback(() => {
    const r = box.current?.getBoundingClientRect();
    return r ? (orientation === 'h' ? r.width : r.height) : 0;
  }, [orientation]);
  const minFrac = useCallback(() => {
    const t = totalPx();
    return Array.from({ length: n }, (_, i) => (t > 0 ? (min?.[i] ?? 48) / t : 0));
  }, [min, n, totalPx]);

  const set = (next: number[]) => setState((st) => ({ ...st, fr: next }));
  /** Reports committed fractions to a controlled consumer and remembers them, so their echo leaves the panes alone. */
  const report = (next: number[]) => {
    if (!onSizes) return;
    setState((st) => ({ ...st, sent: rememberSent(st.sent, next) }));
    onSizes(next);
  };
  /** A committed change (keyboard step, reset): set and report. Drags report once, on pointer up. */
  const commit = (next: number[]) => { set(next); report(next); };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>, i: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { i, start: orientation === 'h' ? e.clientX : e.clientY, startFr: fr, total: totalPx() };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.total <= 0) return;
    const pos = orientation === 'h' ? e.clientX : e.clientY;
    set(moveDivider(d.startFr, d.i, (pos - d.start) / d.total, minFrac()));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    // the final position comes from the pointer-up itself (a last move may not have rendered yet); a cancel keeps
    // what was rendered
    let final = frRef.current;
    if (e.type === 'pointerup' && d.total > 0) {
      final = moveDivider(d.startFr, d.i, ((orientation === 'h' ? e.clientX : e.clientY) - d.start) / d.total, minFrac());
      set(final);
    }
    if (final.some((x, j) => x !== d.startFr[j])) report(final);
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const fwd = orientation === 'h' ? 'ArrowRight' : 'ArrowDown';
    const back = orientation === 'h' ? 'ArrowLeft' : 'ArrowUp';
    const step = e.shiftKey ? 0.1 : 0.02;
    let delta: number | null = null;
    if (e.key === fwd) delta = step;
    else if (e.key === back) delta = -step;
    else if (e.key === 'Home') delta = -1;
    else if (e.key === 'End') delta = 1;
    else if (e.key === 'Enter') { e.preventDefault(); commit(base); return; }
    if (delta == null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const next = moveDivider(fr, i, delta, minFrac());
    // a step that is already clamped at a limit moves nothing: no report (the consumer keeps what it stored)
    if (next.some((x, j) => Math.abs(x - fr[j]) > 1e-9)) commit(next);
  };

  return (
    <div ref={box} className={s.split} data-orientation={orientation}>
      {panes.map((child, i) => (
        <PaneWithDivider
          key={i}
          i={i}
          last={i === n - 1}
          grow={fr[i]}
          minPx={min?.[i]}
          orientation={orientation}
          valueNow={Math.round(fr.slice(0, i + 1).reduce((a, b) => a + b, 0) * 100)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onKeyDown={onKeyDown}
          onReset={() => commit(base)}
        >
          {child}
        </PaneWithDivider>
      ))}
    </div>
  );
}

interface PaneProps {
  i: number; last: boolean; grow: number; minPx?: number; orientation: 'h' | 'v'; valueNow: number; children: ReactNode;
  onPointerDown(e: PointerEvent<HTMLDivElement>, i: number): void; onPointerMove(e: PointerEvent<HTMLDivElement>): void;
  onPointerUp(e: PointerEvent<HTMLDivElement>): void; onKeyDown(e: KeyboardEvent, i: number): void; onReset(): void;
}

function PaneWithDivider({ i, last, grow, minPx, orientation, valueNow, children, onPointerDown, onPointerMove, onPointerUp, onKeyDown, onReset }: PaneProps) {
  return (
    <>
      <div className={s.pane} style={{ flexGrow: grow, [orientation === 'h' ? 'minWidth' : 'minHeight']: minPx ?? 0 }}>{children}</div>
      {!last && (
        <div
          className={s.divider}
          role="separator"
          aria-orientation={orientation === 'h' ? 'vertical' : 'horizontal'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={valueNow}
          aria-label={`Resize panes ${i + 1} and ${i + 2}`}
          tabIndex={0}
          data-roving=""
          title="Drag to resize · double-click to reset"
          onPointerDown={(e) => onPointerDown(e, i)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onReset}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          <span className={s.grip} aria-hidden />
        </div>
      )}
    </>
  );
}
