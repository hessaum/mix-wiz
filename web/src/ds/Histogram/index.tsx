// Histogram (SPEC §3.3 HistogramProps): inline-SVG bars, vertical (labels under the bars) or horizontal (labels left,
// the §2.13 xs form). `cumulative` draws running sums ("8-low or better: 38%"); `hatch` bins get a diagonal hatch
// (e.g. probability-0 or held / dead outcomes). Values are printed on the bars; the chart is one labelled image whose
// aria-label lists every bin. Default format: percentages when every value is ≤ 1, else plain numbers. No bins (or only zeros) render
// an explicit "No data" state. Owner: WP1.
import { useId, useRef } from 'react';
import type { HistogramProps } from '@contracts';
import { useWidth } from '../DataTable/useWidth.ts';
import { cumulate } from '../LineChart/scale.ts';
import s from './Histogram.module.css';

const DEFAULT_COLOR = 'var(--info)';

export function Histogram({ bins, cumulative, format, orientation = 'v' }: HistogramProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap, 480);
  const pid = `hatch${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const raw = bins.map((b) => (Number.isFinite(b.value) ? b.value : 0));
  const values = cumulative ? cumulate(raw) : raw;
  const shares = raw.every((v) => v >= 0 && v <= 1.000001);
  const fmt = format ?? (shares ? (v: number) => `${(v * 100).toFixed(1)}%` : (v: number) => String(Number(v.toFixed(2))));
  const top = Math.max(cumulative && shares ? 1 : 0, ...values, 1e-9);
  const label = (cumulative ? 'Cumulative distribution: ' : 'Distribution: ') + bins.map((b, i) => `${cumulative ? '≤ ' : ''}${b.label} ${fmt(values[i])}`).join(', ');

  // empty state (§2.12): no bins, or nothing but zeros / non-numbers
  if (bins.length === 0 || raw.every((v) => v === 0)) {
    return <div ref={wrap} className={s.empty} role="status">No data</div>;
  }

  const defs = (
    <defs>
      <pattern id={pid} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
        <rect width="6" height="6" className={s.hatchBg} />
        <line x1="0" y1="0" x2="0" y2="6" className={s.hatchLine} />
      </pattern>
    </defs>
  );

  if (orientation === 'h') {
    const rowH = 22;
    const gap = 4;
    const labelW = Math.min(Math.max(...bins.map((b) => b.label.length)) * 6.6 + 8, width * 0.4);
    const valueW = Math.max(...values.map((v) => fmt(v).length)) * 6.6 + 8;
    const barW = Math.max(10, width - labelW - valueW - 8);
    const h = bins.length * (rowH + gap) - gap;
    return (
      <div ref={wrap} className={s.hist}>
        <svg width={width} height={Math.max(h, 1)} role="img" aria-label={label} className={s.svg}>
          {defs}
          {bins.map((b, i) => {
            const y = i * (rowH + gap);
            const w = (values[i] / top) * barW;
            return (
              <g key={`${b.label}-${i}`}>
                <text x={labelW - 8} y={y + rowH / 2} className={s.label} textAnchor="end" dominantBaseline="middle">{b.label}</text>
                <rect x={labelW} y={y} width={barW} height={rowH} rx={3} className={s.track} />
                <rect x={labelW} y={y} width={Math.max(values[i] > 0 ? 2 : 0, w)} height={rowH} rx={3} fill={b.color ?? DEFAULT_COLOR} className={s.bar} />
                {b.hatch && <rect x={labelW} y={y} width={Math.max(values[i] > 0 ? 2 : 0, w) || barW} height={rowH} rx={3} fill={`url(#${pid})`} className={s.hatch} />}
                <text x={labelW + Math.max(w, 0) + 6} y={y + rowH / 2} className={s.value} dominantBaseline="middle">{fmt(values[i])}</text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  const h = 168;
  const mt = 18;
  const mb = 22;
  const ph = h - mt - mb;
  const n = Math.max(1, bins.length);
  const slot = width / n;
  const bw = Math.max(4, Math.min(56, slot * 0.72));
  const showEvery = slot < 34 ? Math.ceil(34 / slot) : 1;
  return (
    <div ref={wrap} className={s.hist}>
      <svg width={width} height={h} role="img" aria-label={label} className={s.svg}>
        {defs}
        <line x1={0} x2={width} y1={mt + ph} y2={mt + ph} className={s.base} />
        {bins.map((b, i) => {
          const cx = slot * i + slot / 2;
          const bh = (values[i] / top) * ph;
          const y = mt + ph - bh;
          const lab = i % showEvery === 0;
          return (
            <g key={`${b.label}-${i}`}>
              <title>{`${cumulative ? '≤ ' : ''}${b.label}: ${fmt(values[i])}`}</title>
              <rect x={cx - bw / 2} y={y} width={bw} height={Math.max(values[i] > 0 ? 1.5 : 0, bh)} rx={2} fill={b.color ?? DEFAULT_COLOR} className={s.bar} />
              {b.hatch && <rect x={cx - bw / 2} y={bh > 0 ? y : mt} width={bw} height={bh > 0 ? bh : ph} rx={2} fill={`url(#${pid})`} className={s.hatch} />}
              {lab && slot >= 30 && <text x={cx} y={y - 5} className={s.value} textAnchor="middle">{fmt(values[i])}</text>}
              {lab && <text x={cx} y={h - 6} className={s.label} textAnchor="middle">{b.label}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
