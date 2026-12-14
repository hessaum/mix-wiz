// Horizontal strategy bar (segments in display action order, widths = frequencies, 1 px gaps; mixes never rounded).
// Used by the Class Table, the Actions table and the Detail panel. With `labels`, a segment carries the longest text
// label that fits its measured width ("Pat 12.1%" → "Pat 12.1" → "P 12.1" → "12.1" → none; §3.2).
import { useLayoutEffect, useRef, useState } from 'react';
import type { ActionView } from '@contracts';
import { fmtPctSmart } from '../lib/model.ts';
import { useFills } from './fills.ts';
import { fitSegLabel, SEG_LABEL_PAD } from './segLabel.ts';
import s from './StratBar.module.css';

export interface StratBarProps {
  actions: readonly ActionView[];
  values: readonly number[];
  height?: number;
  labels?: boolean;
  /** Keys shown at full strength; the others are dimmed (action filter). */
  highlight?: readonly string[] | null;
  /** Draw toolkit overlays per segment (snow on Pat of draw classes, break on draws of made classes). */
  patterns?: readonly ('snow' | 'break' | null)[];
  ariaLabel: string;
  muted?: boolean;
}

export function StratBar({ actions, values, height = 10, labels = false, highlight, patterns, ariaLabel, muted }: StratBarProps) {
  const fills = useFills(actions);
  const total = values.reduce((a, b) => a + Math.max(0, b || 0), 0);
  const showLabels = labels && height >= 14;
  const { ref, barPx, chPx, probe } = useLabelMetrics(showLabels);
  const nSeg = total > 0 ? values.filter((x) => (x || 0) > 0).length : 0;
  const segPx = Math.max(0, barPx - Math.max(0, nSeg - 1));   // 1 px gaps
  return (
    <div ref={ref} className={s.bar} style={{ height }} role="img" aria-label={ariaLabel} data-muted={muted ? '' : undefined}>
      {probe}
      {total <= 0 ? <span className={s.empty} /> : actions.map((a, i) => {
        const v = Math.max(0, values[i] || 0) / total;
        if (v <= 0) return null;
        const text = showLabels ? fitSegLabel(a.short, fmtPctSmart(v), segPx * v, chPx) : null;
        const dim = highlight && highlight.length > 0 && !highlight.includes(a.key);
        return (
          <span
            key={a.key}
            className={s.seg}
            data-pattern={patterns?.[i] ?? undefined}
            data-dim={dim ? '' : undefined}
            style={{ flexGrow: v, background: fills[i].color, color: fills[i].ink }}
            title={`${a.label} ${fmtPctSmart(v)}`}
          >
            {text ? <span className={s.lab}>{text}</span> : null}
          </span>
        );
      })}
    </div>
  );
}

/** Bar width and label char advance (measured with a hidden probe in the label font); inert when `on` is false. */
function useLabelMetrics(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [m, setM] = useState({ barPx: 0, chPx: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const measure = () => {
      const barPx = el.clientWidth;
      const pw = probeRef.current?.getBoundingClientRect().width ?? 0;
      const chPx = pw > SEG_LABEL_PAD ? (pw - SEG_LABEL_PAD) / PROBE_CHARS : 0;
      setM((o) => (o.barPx === barPx && o.chPx === chPx ? o : { barPx, chPx }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on]);
  const probe = on ? <span ref={probeRef} className={`${s.lab} ${s.probe}`} aria-hidden /> : null;
  return { ref, probe, ...m };
}
/** The probe's text is CSS content (`.probe::before`, 10 digits), so it never shows up in the bar's textContent. */
const PROBE_CHARS = 10;

/** A square action swatch. */
export function Swatch({ action, size = 10 }: { action: ActionView; size?: number }) {
  const [f] = useFills([action]);
  return <span className={s.swatch} style={{ background: f.color, width: size, height: size }} aria-hidden />;
}
