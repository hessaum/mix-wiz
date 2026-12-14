// StackedInput (SPEC §3.3 StackedInputProps, §2.9.4 "Frequency input: a StackedInput bar over the node actions;
// Enter submits"). A stacked bar with draggable boundaries (role="slider": ←/→ 1 %, Shift 10 %, Home/End) and one
// number field per part. Typing a part keeps the parts already typed and balances the rest (so typing 50, 30, 20 gives
// exactly 50 / 30 / 20); the total is always 100 %. Clicking a part's name sets it to 100 %. Enter anywhere inside
// submits. Values are integer percentages summing to 100: a `value` that is not (fractions, all zero, a wrong sum) is
// normalised once through `onChange(to100(value))`, so what the bar shows is what the parent submits. Owner: WP1.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { StackedInputProps } from '@contracts';
import { Kbd } from '../Kbd/index.tsx';
import { boundaries, moveBoundary, setPart, to100 } from './math.ts';
import s from './StackedInput.module.css';

export function StackedInput({ parts, value, onChange, onSubmit }: StackedInputProps) {
  const raw = parts.map((_, i) => value[i] ?? 0);
  const vals = to100(raw);
  const bounds = boundaries(vals);
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  // parts typed since the last outside change (oldest first), keyed by the vector this component last emitted
  const [track, setTrack] = useState<{ key: string; typed: number[] }>({ key: '', typed: [] });
  const typed = track.key === vals.join() ? track.typed : [];
  const emit = (next: number[], typedIdx?: number) => {
    setTrack({ key: next.join(), typed: typedIdx == null ? [] : [...typed.filter((k) => k !== typedIdx), typedIdx] });
    onChange(next);
  };

  // keep the parent's vector equal to the displayed one
  const needsNorm = raw.length !== value.length || raw.some((x, i) => x !== vals[i]);
  const valsKey = vals.join();
  useEffect(() => {
    if (needsNorm) onChange(valsKey.split(',').map(Number));
  }, [needsNorm, valsKey, onChange]);

  const posFrom = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r && r.width > 0 ? ((clientX - r.left) / r.width) * 100 : 0;
  };
  const onDown = (e: PointerEvent<HTMLSpanElement>, j: number) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = j;
  };
  const onMove = (e: PointerEvent<HTMLSpanElement>) => {
    if (drag.current == null) return;
    emit(moveBoundary(vals, drag.current, posFrom(e.clientX)));
  };
  const onUp = (e: PointerEvent<HTMLSpanElement>) => {
    if (drag.current != null) e.currentTarget.releasePointerCapture(e.pointerId);
    drag.current = null;
  };
  const onHandleKey = (e: KeyboardEvent, j: number) => {
    const st = e.shiftKey ? 10 : 1;
    let pos: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') pos = bounds[j] + st;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') pos = bounds[j] - st;
    else if (e.key === 'PageUp') pos = bounds[j] + 10;
    else if (e.key === 'PageDown') pos = bounds[j] - 10;
    else if (e.key === 'Home') pos = 0;
    else if (e.key === 'End') pos = 100;
    if (pos == null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    emit(moveBoundary(vals, j, pos));
  };

  return (
    <div
      className={s.root}
      role="group"
      aria-label="Frequency input"
      onKeyDown={(e) => { if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); onSubmit(); } }}
    >
      <div ref={bar} className={s.bar}>
        {parts.map((p, i) => (
          <span key={p.key} className={s.seg} style={{ flexGrow: vals[i], background: p.color, color: p.ink }} data-zero={vals[i] === 0 ? '' : undefined}>
            {vals[i] >= 12 && <span className={s.segText}>{p.label} {vals[i]}%</span>}
          </span>
        ))}
        {bounds.map((b, j) => (
          <span
            key={j}
            className={s.handle}
            style={{ left: `${b}%` }}
            role="slider"
            tabIndex={0}
            aria-label={`Boundary between ${parts[j].label} and ${parts[j + 1].label}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={b}
            aria-valuetext={`${parts[j].label} ${vals[j]}%, ${parts[j + 1].label} ${vals[j + 1]}%`}
            data-roving=""
            onPointerDown={(e) => onDown(e, j)}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onKeyDown={(e) => onHandleKey(e, j)}
          />
        ))}
      </div>
      <div className={s.fields}>
        {parts.map((p, i) => (
          <label key={p.key} className={s.field}>
            <button
              type="button"
              className={s.name}
              title={`Set ${p.label} to 100%`}
              onClick={() => emit(parts.map((_, k) => (k === i ? 100 : 0)))}
            >
              <span className={s.swatch} style={{ background: p.color }} aria-hidden />
              {p.label}
            </button>
            <span className={s.numWrap}>
              <input
                className={s.num}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                value={vals[i]}
                aria-label={`${p.label} percent`}
                onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) emit(setPart(vals, i, n, typed), i); }}
                onFocus={(e) => e.currentTarget.select()}
              />
              <span className={s.unit}>%</span>
            </span>
          </label>
        ))}
        <button type="button" className={s.submit} onClick={onSubmit}>
          Submit <Kbd keys={['Enter']} />
        </button>
      </div>
    </div>
  );
}
