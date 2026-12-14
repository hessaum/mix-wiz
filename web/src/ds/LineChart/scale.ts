// Axis arithmetic for the inline-SVG charts (pure, tested). Owner: WP1.

/** "Nice" step (1, 2, 2.5, 5 × 10^k) for about `count` intervals over `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * mag;
}

/** Nice domain and ticks covering [min, max] with about `count` intervals. A flat range is padded. */
export function niceTicks(min: number, max: number, count = 5): { domain: [number, number]; ticks: number[] } {
  let lo = Number.isFinite(min) ? min : 0;
  let hi = Number.isFinite(max) ? max : 1;
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) { const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1; lo -= pad; hi += pad; }
  const step = niceStep(hi - lo, count);
  const start = Math.floor(lo / step + 1e-9) * step;
  const end = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = start, k = 0; v <= end + step * 1e-6 && k < 200; v = start + step * ++k) ticks.push(roundTo(v, step));
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks };
}

function roundTo(v: number, step: number): number {
  const dec = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  return Number(v.toFixed(Math.min(10, dec)));
}

/** Linear map from a domain onto a pixel range. */
export function linear(domain: [number, number], range: [number, number]): (v: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

/** Compact tick label: up to 3 significant decimals, no trailing zeros. */
export function tickLabel(v: number): string {
  if (Math.abs(v) >= 1000) return `${Math.round(v / 100) / 10}k`;
  return String(Number(v.toFixed(3)));
}

/** Running sums (Histogram `cumulative`). */
export function cumulate(values: readonly number[]): number[] {
  let acc = 0;
  return values.map((v) => (acc += Number.isFinite(v) ? v : 0));
}
