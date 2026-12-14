// Strength profile (SPEC §2.3.8, §2.3.9; WP3): x = rows in strength order (strongest first), each bar as wide as its
// share of the range (a cumulative-percentile axis); y = equity vs the other range ('eq'), the stacked strategy ('s')
// or EV ('ev', values passed in `equity`). `mode` 'reach' makes bar height ∝ reach instead of filled. `cumulative`
// adds the running reach-weighted mean of the metric; `overlay` draws a second player's profile dashed. Bars are
// focusable; Enter / click pins the row.
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { StrengthProfileProps } from '@contracts';
import { fmtPct, fmtPctSmart } from '../read/lib/model.ts';
import { useFills } from '../read/ui/fills.ts';
import s from './StrengthProfile.module.css';

export interface StrengthProfileExtraProps {
  height?: number;
  /** Labels for the solid (hero) and dashed (overlay) series in the legend. */
  labels?: [string, string];
  pinned?: string | null;
  ariaLabel?: string;
  /** EV unit suffix for metric 'ev'. */
  evSuffix?: string;
  /** Rendered between the plot and the Stronger / Weaker caption (e.g. class codes under the bars). */
  belowPlot?: ReactNode;
}

interface Bar { i: number; x0: number; x1: number; w: number; v: number | null }

function barsOf(reach: ArrayLike<number>, metric: (number | null)[] | null, n: number): { bars: Bar[]; total: number } {
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.max(0, Number(reach[i]) || 0);
  const bars: Bar[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const w = total > 0 ? Math.max(0, Number(reach[i]) || 0) / total : 0;
    if (w <= 0) continue;
    bars.push({ i, x0: x, x1: x + w, w, v: metric?.[i] ?? null });
    x += w;
  }
  return { bars, total };
}

function cumPath(bars: Bar[], y: (v: number) => number): string {
  let acc = 0, wsum = 0;
  const pts: string[] = [];
  for (const b of bars) {
    if (b.v == null) continue;
    acc += b.v * b.w;
    wsum += b.w;
    pts.push(`${(b.x1 * 1000).toFixed(1)},${y(acc / wsum).toFixed(1)}`);
  }
  const first = bars.find((b) => b.v != null);
  return pts.length ? `M${(first!.x0 * 1000).toFixed(1)},${y(first!.v as number).toFixed(1)} L${pts.join(' L')}` : '';
}
function stepPath(bars: Bar[], y: (v: number) => number): string {
  const segs: string[] = [];
  for (const b of bars) if (b.v != null) segs.push(`M${(b.x0 * 1000).toFixed(1)},${y(b.v).toFixed(1)} H${(b.x1 * 1000).toFixed(1)}`);
  return segs.join(' ');
}

export function StrengthProfile(props: StrengthProfileProps & StrengthProfileExtraProps) {
  const { rows, reach, equity, stack, mode, metric, cumulative, overlay, onPin, height = 160, labels, pinned, ariaLabel, evSuffix = 'bb', belowPlot } = props;
  const fills = useFills(stack?.actions ?? []);
  const [focus, setFocus] = useState<number | null>(null);
  const n = rows.length;
  const metricVals = metric === 's' ? null : equity;
  const { bars } = useMemo(() => barsOf(reach, metricVals, n), [reach, metricVals, n]);
  const ov = useMemo(() => (overlay ? barsOf(overlay.reach, overlay.equity, overlay.reach.length).bars : null), [overlay]);
  const maxReach = Math.max(1e-12, ...bars.map((b) => b.w));
  // y domain
  let lo = 0, hi = 1;
  if (metric === 'ev') {
    const vs = [...bars, ...(ov ?? [])].map((b) => b.v).filter((v): v is number => v != null && Number.isFinite(v));
    const m = Math.max(0.1, ...vs.map((v) => Math.abs(v)));
    lo = -m; hi = m;
  }
  const H = 100;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const zeroY = y(Math.max(lo, Math.min(hi, 0)));
  const fmtV = (v: number | null) => (v == null ? '—' : metric === 'ev' ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} ${evSuffix}` : fmtPct(v));
  const noMetric = metric !== 's' && !bars.some((b) => b.v != null);

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!bars.length) return;
    const pos = focus == null ? -1 : bars.findIndex((b) => b.i === focus);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = bars[Math.max(0, Math.min(bars.length - 1, pos + (e.key === 'ArrowRight' ? 1 : -1)))];
      setFocus(next.i);
    } else if ((e.key === 'Enter' || e.key === ' ') && focus != null) {
      e.preventDefault();
      onPin?.(rows[focus].key);
    }
  };
  const fb = focus != null ? bars.find((b) => b.i === focus) : null;

  return (
    <figure className={s.fig} data-test="strength-profile">
      <div className={s.plot} style={{ height }}>
        <div className={s.yAxis} aria-hidden>
          {metric === 'ev' ? <><span>{fmtV(hi)}</span><span>0</span><span>{fmtV(lo)}</span></> : metric === 'eq' ? <><span>100%</span><span>50%</span><span>0%</span></> : <><span>{mode === 'reach' ? 'max' : '100%'}</span><span /><span>0</span></>}
        </div>
        <svg
          className={s.svg}
          viewBox={`0 0 1000 ${H}`}
          preserveAspectRatio="none"
          role="group"
          aria-label={ariaLabel ?? 'Strength profile'}
          tabIndex={0}
          data-roving=""
          onKeyDown={onKey}
          onFocus={() => { if (focus == null && bars[0]) setFocus(bars[0].i); }}
          onBlur={() => setFocus(null)}
        >
          {metric !== 'ev' && [0.25, 0.5, 0.75].map((g) => <line key={g} x1={0} x2={1000} y1={H * g} y2={H * g} className={s.grid} vectorEffect="non-scaling-stroke" />)}
          {metric === 'ev' && <line x1={0} x2={1000} y1={zeroY} y2={zeroY} className={s.zero} vectorEffect="non-scaling-stroke" />}
          {bars.map((b) => {
            const x = b.x0 * 1000;
            const w = Math.max(0.6, b.w * 1000 - 1.2);
            const r = rows[b.i];
            const title = `${r.label} · ${fmtPctSmart(b.w)} of range${metric !== 's' ? ` · ${fmtV(b.v)}` : ''}`;
            const common = { 'data-pinned': pinned === r.key ? '' : undefined, 'data-focus': focus === b.i ? '' : undefined, onClick: () => onPin?.(r.key), className: s.bar };
            if (metric === 's' && stack) {
              const h = mode === 'reach' ? (b.w / maxReach) * H : H;
              let yy = H;
              return (
                <g key={r.key} {...common}>
                  <title>{title}</title>
                  {stack.actions.map((a, ai) => {
                    const p = stack.strategy[b.i]?.[ai] ?? 0;
                    if (p <= 0) return null;
                    const hh = p * h;
                    yy -= hh;
                    return <rect key={a.key} x={x} width={w} y={yy} height={hh} fill={fills[ai]?.color} />;
                  })}
                  <rect x={x} width={w} y={0} height={H} className={s.hit} />
                </g>
              );
            }
            if (b.v == null) return <g key={r.key} {...common}><title>{title}</title><rect x={x} width={w} y={H - 2} height={2} className={s.na} /><rect x={x} width={w} y={0} height={H} className={s.hit} /></g>;
            const top = metric === 'ev' ? Math.min(y(b.v), zeroY) : y(b.v);
            const hh = metric === 'ev' ? Math.abs(y(b.v) - zeroY) : H - y(b.v);
            const scaleH = mode === 'reach' && metric !== 'ev' ? (b.w / maxReach) : 1;
            return (
              <g key={r.key} {...common}>
                <title>{title}</title>
                <rect x={x} width={w} y={H - hh * scaleH - (metric === 'ev' ? H - top - hh : 0)} height={hh * scaleH} className={metric === 'ev' ? (b.v >= 0 ? s.pos : s.neg) : s.eq} />
                <rect x={x} width={w} y={0} height={H} className={s.hit} />
              </g>
            );
          })}
          {metric !== 's' && <path d={stepPath(bars, y)} className={s.step} vectorEffect="non-scaling-stroke" />}
          {ov && metric !== 's' && <path d={stepPath(ov, y)} className={s.overlay} vectorEffect="non-scaling-stroke" />}
          {cumulative && metric !== 's' && <path d={cumPath(bars, y)} className={s.cum} vectorEffect="non-scaling-stroke" />}
          {cumulative && ov && metric !== 's' && <path d={cumPath(ov, y)} className={s.cumOv} vectorEffect="non-scaling-stroke" />}
        </svg>
        {noMetric && <div className={s.empty}>No values for this metric here: bars show reach only.</div>}
      </div>
      {belowPlot}
      <figcaption className={s.cap}>
        <span>Stronger</span>
        <span className={s.mid}>share of range{fb ? ` · ${rows[fb.i].label} ${fmtPctSmart(fb.w)}${metric !== 's' ? ` · ${fmtV(fb.v)}` : ''}` : ''}</span>
        <span>Weaker</span>
      </figcaption>
      {(labels || cumulative) && metric !== 's' && (
        <div className={s.legend}>
          {labels && <span className={s.lgSolid}>{labels[0]}</span>}
          {labels && overlay && <span className={s.lgDash}>{labels[1]}</span>}
          {cumulative && <span className={s.lgCum}>cumulative mean</span>}
        </div>
      )}
    </figure>
  );
}
