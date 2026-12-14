// SparkLine (SPEC §3.3 SparkLineProps): a tiny inline-SVG trend with a soft area, the last point marked, and an
// accessible summary (first, last, min, max). Fewer than two points draw a dashed baseline. Owner: WP1.
import { useId } from 'react';
import type { SparkLineProps } from '@contracts';
import s from './SparkLine.module.css';

const fmt = (v: number) => String(Number(v.toFixed(2)));

export function SparkLine({ points, width = 80, height = 20, color = 'var(--brand)' }: SparkLineProps) {
  const gid = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pts = points.filter(Number.isFinite);
  if (pts.length < 2) {
    return (
      <svg width={width} height={height} className={s.spark} role="img" aria-label={pts.length ? `value ${fmt(pts[0])}` : 'no data'}>
        <line x1={1} x2={width - 1} y1={height / 2} y2={height / 2} className={s.empty} />
      </svg>
    );
  }
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const pad = 2;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (width - pad * 2);
  const y = (v: number) => (max === min ? height / 2 : pad + (1 - (v - min) / (max - min)) * (height - pad * 2));
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = `${line}L${x(pts.length - 1).toFixed(1)},${height}L${x(0).toFixed(1)},${height}Z`;
  const last = pts[pts.length - 1];
  return (
    <svg
      width={width}
      height={height}
      className={s.spark}
      role="img"
      aria-label={`trend from ${fmt(pts[0])} to ${fmt(last)} (min ${fmt(min)}, max ${fmt(max)}, ${pts.length} points)`}
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(pts.length - 1)} cy={y(last)} r={2.25} fill={color} />
    </svg>
  );
}
