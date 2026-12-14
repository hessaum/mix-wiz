// Standard 5-card high evaluator: a faithful port of `deuce_eval::high_strength` (crates/deuce-eval/src/variants.rs).
// Ace high; the wheel A-2-3-4-5 is the lowest straight. Strength: higher = stronger.
import { groupPack, sortDesc5 } from './core.ts';

/** High-hand categories, worst first; the numeric value is the packed category field (`strength >> 20`). */
export const HIGH_CATEGORY = ['high card', 'pair', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush'] as const;

const r = new Int32Array(5);

export function highStrength(h: ArrayLike<number>, o = 0): number {
  const a = h[o], b = h[o + 1], c = h[o + 2], d = h[o + 3], e = h[o + 4];
  sortDesc5(r, (a >> 2) + 2, (b >> 2) + 2, (c >> 2) + 2, (d >> 2) + 2, (e >> 2) + 2);
  const s = a & 3;
  const flush = (b & 3) === s && (c & 3) === s && (d & 3) === s && (e & 3) === s;
  const g = groupPack(r[0], r[1], r[2], r[3], r[4]);
  const ng = g & 15;
  const top = (g >> 4) & 15;
  const tb = g >>> 8;
  if (ng === 5) {
    const wheel = r[0] === 14 && r[1] === 5 && r[2] === 4 && r[3] === 3 && r[4] === 2;
    const straight = r[0] - r[4] === 4 || wheel;
    const sh = wheel ? 5 : r[0];
    if (straight && flush) return (8 << 20) | (sh << 16);
    if (flush) return (5 << 20) | tb;
    if (straight) return (4 << 20) | (sh << 16);
    return tb;
  }
  const cat = ng === 4 ? 1 : ng === 3 ? (top === 3 ? 3 : 2) : top === 4 ? 7 : 6;
  return (cat << 20) | tb;
}

/** Category index of a high hand (0 high card … 8 straight flush). */
export function highCategory(h: ArrayLike<number>, o = 0): number { return highStrength(h, o) >>> 20; }
