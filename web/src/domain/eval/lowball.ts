// 2-7 and A-5 lowball evaluators: faithful ports of `deuce_eval::eval5` / `deuce_low_strength` and
// `a5_low_strength` (crates/deuce-eval/src/{eval,variants}.rs). Strength: higher = stronger (lower hand).
// Verified against the Rust golden vectors by `scripts/verify-eval.ts` (D12).
import { groupPack, sortDesc5 } from './core.ts';

/** 2-7 hand categories, best (lowest) first; the numeric value is the packed category field. */
export const DEUCE_CATEGORY = ['high card', 'one pair', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush'] as const;

const r = new Int32Array(5);

/** Packed 2-7 lowball rank code (smaller = better), exactly `LowballRank::code()`. */
export function deuceLowCode(h: ArrayLike<number>, o = 0): number {
  const a = h[o], b = h[o + 1], c = h[o + 2], d = h[o + 3], e = h[o + 4];
  sortDesc5(r, (a >> 2) + 2, (b >> 2) + 2, (c >> 2) + 2, (d >> 2) + 2, (e >> 2) + 2);
  const s = a & 3;
  const flush = (b & 3) === s && (c & 3) === s && (d & 3) === s && (e & 3) === s;
  const g = groupPack(r[0], r[1], r[2], r[3], r[4]);
  const ng = g & 15;
  const top = (g >> 4) & 15;
  let tb = g >>> 8;
  let cat: number;
  if (ng === 5) {
    const straight = r[0] - r[4] === 4;
    cat = straight && flush ? 8 : flush ? 5 : straight ? 4 : 0;
    if (straight) tb = r[0] << 16;
  } else if (ng === 4) cat = 1;
  else if (ng === 3) cat = top === 3 ? 3 : 2;
  else cat = top === 4 ? 7 : 6;
  return (cat << 20) | tb;
}

/** 2-7 strength (higher = stronger): `0x00FF_FFFF − code`. */
export function deuceLowStrength(h: ArrayLike<number>, o = 0): number {
  return 0xffffff - deuceLowCode(h, o);
}

/** A-5 lowball strength (ace low; straights and flushes do not count; best 5-4-3-2-A). */
export function a5LowStrength(h: ArrayLike<number>, o = 0): number {
  const v = (id: number) => { const x = (id >> 2) + 2; return x === 14 ? 1 : x; };
  sortDesc5(r, v(h[o]), v(h[o + 1]), v(h[o + 2]), v(h[o + 3]), v(h[o + 4]));
  const g = groupPack(r[0], r[1], r[2], r[3], r[4]);
  const ng = g & 15;
  const top = (g >> 4) & 15;
  const tb = g >>> 8;
  const cat = ng === 5 ? 0 : ng === 4 ? 1 : ng === 3 ? (top === 3 ? 3 : 2) : top === 4 ? 5 : 4;
  return 0xffffff - ((cat << 20) | tb);
}

/** Category index of a 2-7 hand (0 = no pair/straight/flush … 8 = straight flush). */
export function deuceCategory(h: ArrayLike<number>, o = 0): number { return deuceLowCode(h, o) >>> 20; }
