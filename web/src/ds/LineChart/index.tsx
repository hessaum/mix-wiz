// LineChart (SPEC §3.3 LineChartProps, §8.4 "Charts: inline SVG, accessible labels"): responsive inline SVG with nice
// y ticks (or `yDomain`), x ticks (or `xTicks`), gridlines, axis titles and a toggleable legend. A crosshair follows the
// pointer; the plot is focusable and ←/→ (Home/End) step through the x values, Esc hides the readout. Screen readers
// get the series as a hidden data table. With no finite point (or every series hidden in the legend) the plot is an
// explicit empty state instead of an arbitrary 0–1 axis. Owner: WP1.
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { LineChartProps } from '@contracts';
import { Legend } from '../Legend/index.tsx';
import { useWidth } from '../DataTable/useWidth.ts';
import { linear, niceTicks, tickLabel } from './scale.ts';
import s from './LineChart.module.css';

const H = 240;
const H_XS = 200;

export function LineChart({ series, xLabel, yLabel, yDomain, xTicks, format }: LineChartProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap, 640);
  const uid = useId();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const fmt = format ?? tickLabel;
  const shown = series.filter((sr) => !hidden.has(sr.key));

  const xs = useMemo(() => [...new Set(series.flatMap((sr) => sr.points.map((p) => p.x)))].sort((a, b) => a - b), [series]);
  const ys = shown.flatMap((sr) => sr.points.map((p) => p.y)).filter(Number.isFinite);
  const yt = yDomain ? { domain: yDomain, ticks: niceTicks(yDomain[0], yDomain[1], 4).ticks.filter((t) => t >= yDomain[0] - 1e-9 && t <= yDomain[1] + 1e-9) }
    : niceTicks(ys.length ? Math.min(...ys) : 0, ys.length ? Math.max(...ys) : 1, 4);
  const xmin = xs.length ? xs[0] : 0;
  const xmax = xs.length ? xs[xs.length - 1] : 1;
  const xtList = xTicks ?? niceTicks(xmin, xmax, Math.max(2, Math.floor(width / 90))).ticks.filter((t) => t >= xmin && t <= xmax);

  const h = width < 480 ? H_XS : H;
  const labW = Math.max(...yt.ticks.map((t) => fmt(t).length)) * 6.5 + 10;
  const m = { l: Math.round(labW) + 18, r: 14, t: 10, b: 38 };
  const pw = Math.max(10, width - m.l - m.r);
  const ph = h - m.t - m.b;
  const X = linear([xmin, xmax === xmin ? xmin + 1 : xmax], [m.l, m.l + pw]);
  const Y = linear(yt.domain, [m.t + ph, m.t]);

  const pathOf = (pts: { x: number; y: number }[]) => {
    let d = '';
    let pen = false;
    for (const p of [...pts].sort((a, b) => a.x - b.x)) {
      if (!Number.isFinite(p.y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const nearest = (px: number) => {
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(X(xs[i]) - px) < Math.abs(X(xs[best]) - px)) best = i;
    return best;
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!xs.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHover(nearest(e.clientX - r.left));
  };
  const onKey = (e: KeyboardEvent) => {
    if (!xs.length || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const cur = hover ?? -1;
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover(Math.min(xs.length - 1, cur + 1)); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(Math.max(0, cur < 0 ? 0 : cur - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setHover(0); }
    else if (e.key === 'End') { e.preventDefault(); setHover(xs.length - 1); }
    else if (e.key === 'Escape' && hover != null) { e.preventDefault(); setHover(null); }
  };

  // empty state (§2.12): nothing to draw, either because no series has a finite point or the legend hid them all
  const anyData = series.some((sr) => sr.points.some((p) => Number.isFinite(p.y)));
  const emptyText = !anyData ? 'No data' : ys.length === 0 ? 'No series shown: select one in the legend' : null;

  const hx = hover != null ? xs[hover] : null;
  const readout = hx != null ? shown.map((sr) => ({ sr, p: sr.points.find((p) => p.x === hx) })).filter((r) => r.p && Number.isFinite(r.p.y)) : [];
  const tipLeft = hx != null ? X(hx) : 0;

  return (
    <div className={s.chart}>
      {series.length > 1 && (
        <Legend
          items={series.map((sr) => ({
            key: sr.key, label: sr.label, color: sr.color, active: !hidden.has(sr.key),
            onClick: () => setHidden((prev) => { const n = new Set(prev); if (n.has(sr.key)) n.delete(sr.key); else n.add(sr.key); return n; }),
          }))}
        />
      )}
      {emptyText != null && (
        <div ref={wrap} className={s.empty} style={{ height: h }} role="status">{emptyText}</div>
      )}
      {emptyText == null && <div
        ref={wrap}
        className={s.plot}
        role="group"
        aria-label={`${yLabel} by ${xLabel}${readout.length ? `; at ${xLabel} ${tickLabel(hx as number)}: ${readout.map((r) => `${r.sr.label} ${fmt(r.p!.y)}`).join(', ')}` : ''}`}
        aria-describedby={`${uid}-tbl`}
        tabIndex={0}
        data-roving=""
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        <svg width={width} height={h} className={s.svg} onPointerMove={onMove} onPointerLeave={() => setHover(null)} aria-hidden>
          {yt.ticks.map((t) => (
            <g key={`y${t}`}>
              <line x1={m.l} x2={m.l + pw} y1={Y(t)} y2={Y(t)} className={t === 0 ? s.zero : s.grid} />
              <text x={m.l - 8} y={Y(t)} className={s.tick} textAnchor="end" dominantBaseline="middle">{fmt(t)}</text>
            </g>
          ))}
          {xtList.map((t) => (
            <g key={`x${t}`}>
              <line x1={X(t)} x2={X(t)} y1={m.t + ph} y2={m.t + ph + 4} className={s.axis} />
              <text x={X(t)} y={m.t + ph + 16} className={s.tick} textAnchor="middle">{tickLabel(t)}</text>
            </g>
          ))}
          <line x1={m.l} x2={m.l + pw} y1={m.t + ph} y2={m.t + ph} className={s.axis} />
          <text x={m.l + pw / 2} y={h - 4} className={s.title} textAnchor="middle">{xLabel}</text>
          <text x={0} y={0} transform={`translate(11 ${m.t + ph / 2}) rotate(-90)`} className={s.title} textAnchor="middle">{yLabel}</text>
          {shown.map((sr) => (
            <g key={sr.key}>
              <path d={pathOf(sr.points)} fill="none" stroke={sr.color} className={s.line} />
              {sr.points.length <= 24 && sr.points.filter((p) => Number.isFinite(p.y)).map((p) => (
                <circle key={p.x} cx={X(p.x)} cy={Y(p.y)} r={2.5} fill={sr.color} className={s.dot} />
              ))}
            </g>
          ))}
          {hx != null && (
            <g>
              <line x1={X(hx)} x2={X(hx)} y1={m.t} y2={m.t + ph} className={s.cross} />
              {readout.map((r) => <circle key={r.sr.key} cx={X(hx)} cy={Y(r.p!.y)} r={4} fill={r.sr.color} className={s.focusDot} />)}
            </g>
          )}
        </svg>
        {hx != null && readout.length > 0 && (
          <div className={s.tip} style={tipLeft > width * 0.6 ? { right: width - tipLeft + 10 } : { left: tipLeft + 10 }} aria-hidden>
            <div className={s.tipHead}>{xLabel} {tickLabel(hx)}</div>
            {readout.map((r) => (
              <div key={r.sr.key} className={s.tipRow}>
                <span className={s.sw} style={{ background: r.sr.color }} />
                <span className={s.tipLabel}>{r.sr.label}</span>
                <b>{fmt(r.p!.y)}</b>
              </div>
            ))}
          </div>
        )}
        <table id={`${uid}-tbl`} className="visually-hidden">
          <caption>{yLabel} by {xLabel}</caption>
          <thead><tr><th scope="col">{xLabel}</th>{series.map((sr) => <th key={sr.key} scope="col">{sr.label}</th>)}</tr></thead>
          <tbody>
            {xs.map((x) => (
              <tr key={x}>
                <th scope="row">{tickLabel(x)}</th>
                {series.map((sr) => { const p = sr.points.find((q) => q.x === x); return <td key={sr.key}>{p && Number.isFinite(p.y) ? fmt(p.y) : '—'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </div>
  );
}
