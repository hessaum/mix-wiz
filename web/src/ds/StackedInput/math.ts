// Arithmetic of the frequency input (pure, tested). Values are integer percentages summing to 100. Owner: WP1.

/** Integer percentages summing to exactly 100 (largest remainder); all-zero input gives everything to part 0. */
export function to100(values: readonly number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  const v = values.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const t = v.reduce((a, b) => a + b, 0);
  if (t <= 0) return v.map((_, i) => (i === 0 ? 100 : 0));
  const raw = v.map((x) => (x / t) * 100);
  const out = raw.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; rest > 0; k = (k + 1) % n, rest--) out[order[k].i]++;
  return out;
}

/** Spreads `total` (an integer) over `weights` in proportion (evenly when they are all zero); largest remainder. */
function spread(weights: readonly number[], total: number): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = sum > 0 ? weights.map((w) => (w / sum) * total) : weights.map(() => total / n);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, k) => ({ k, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.k - b.k);
  for (let j = 0; rest > 0; j = (j + 1) % n, rest--) out[order[j].k]++;
  return out;
}

/**
 * Sets part `i` to `v` (clamped to 0..100) and balances the total back to 100.
 *
 * `locked` lists parts the user already typed, oldest first. They keep their values: the difference is taken from (or
 * given to) the other, unlocked parts in proportion to their size (evenly when they are all zero). When every other
 * part is locked, the oldest locked part absorbs it; when the locked parts alone exceed what is left, every other part
 * is scaled in proportion. So typing 50, 30, 20 into three fields, in any order, gives exactly [50, 30, 20].
 */
export function setPart(values: readonly number[], i: number, v: number, locked: readonly number[] = []): number[] {
  const n = values.length;
  const cur = to100(values);
  const target = Math.max(0, Math.min(100, Math.round(v)));
  if (n === 1) return [100];
  const remain = 100 - target;
  const lockedOthers = locked.filter((k, idx) => k !== i && k >= 0 && k < n && locked.indexOf(k) === idx);
  let free = cur.map((_, k) => k).filter((k) => k !== i && !lockedOthers.includes(k));
  let keep = lockedOthers;
  if (free.length === 0 && keep.length > 0) { free = [keep[0]]; keep = keep.slice(1); }
  const keptSum = keep.reduce((a, k) => a + cur[k], 0);
  const out = [...cur];
  out[i] = target;
  if (keptSum <= remain) {
    const share = spread(free.map((k) => cur[k]), remain - keptSum);
    free.forEach((k, j) => { out[k] = share[j]; });
  } else {
    const others = cur.map((_, k) => k).filter((k) => k !== i);
    const share = spread(others.map((k) => cur[k]), remain);
    others.forEach((k, j) => { out[k] = share[j]; });
  }
  return out;
}

/** Cumulative boundaries (length n − 1): boundary j sits after part j. */
export function boundaries(values: readonly number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  for (let j = 0; j < values.length - 1; j++) { acc += values[j]; out.push(acc); }
  return out;
}

/** Moves boundary `j` to `pos` (0..100); only parts j and j + 1 change and neither goes below 0. */
export function moveBoundary(values: readonly number[], j: number, pos: number): number[] {
  const cur = to100(values);
  const b = boundaries(cur);
  const lo = j === 0 ? 0 : b[j - 1];
  const hi = j + 1 >= b.length ? 100 : b[j + 1];
  const p = Math.max(lo, Math.min(hi, Math.round(pos)));
  const out = [...cur];
  out[j] = p - lo;
  out[j + 1] = hi - p;
  return out;
}
