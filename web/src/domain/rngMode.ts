// RNG mode (SPEC §2.9.6): the roll r ∈ [1, 100] comes from the hand seed; the actions are ordered from most
// aggressive to most passive (all-in > bets / raises by size desc > call > check > fold; draws Pat > D1 > D2 > D3),
// which is exactly the display order of `orderActions()` (§4.4), and the cumulative σ is laid over [1, 100].
// High: high rolls map to the aggressive end. Low: reversed. Owner: WP5.
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2).

/** Roll in [1, 100] from a float generator. */
export function rngRoll(rand: () => number): number {
  return 1 + Math.min(99, Math.floor(rand() * 100));
}

/**
 * RNG mode target (high/low roll ordering, §2.9.5): the action index the roll selects. `mix` is in display order
 * (aggressive end first). Zero-σ actions never get a bucket. Returns -1 when the mix has no mass.
 */
export function rngTarget(mix: readonly number[], roll: number, mode: 'high' | 'low'): number {
  const clean = mix.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = clean.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return -1;
  const r = Math.max(1, Math.min(100, Math.round(roll)));
  // u ∈ (0, 100): distance from the aggressive end, in percent.
  const u = mode === 'high' ? 100.5 - r : r - 0.5;
  let cum = 0;
  let last = -1;
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] <= 0) continue;
    cum += (100 * clean[i]) / sum;
    last = i;
    if (u < cum) return i;
  }
  return last;
}

/** The roll interval [lo, hi] of each action (null for zero-σ actions), for the "RNG 68 → Draw 1" display. */
export function rngBuckets(mix: readonly number[], mode: 'high' | 'low'): ({ lo: number; hi: number } | null)[] {
  const out: ({ lo: number; hi: number } | null)[] = mix.map(() => null);
  for (let r = 1; r <= 100; r++) {
    const i = rngTarget(mix, r, mode);
    if (i < 0) continue;
    const b = out[i];
    if (b) { b.lo = Math.min(b.lo, r); b.hi = Math.max(b.hi, r); } else out[i] = { lo: r, hi: r };
  }
  return out;
}
