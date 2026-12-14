// Reference 2-7 / A-5 class classifiers for the verify scripts: a port of the legacy `src/lib/cards.ts` classify /
// classifyA5 (themselves ports of the Rust classifiers), using the verified evaluator. Used only to cross-check the
// `.bin` tables and the app's instant first guess (`domain/lookup.ts#classifyFirstGuess`).
import { deuceLowCode } from '../../src/domain/eval/lowball.ts';

function live(hand: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 52; i++) if (!hand.includes(i)) out.push(i);
  return out;
}

function forEachCombo(arr: readonly number[], k: number, cb: (combo: number[]) => boolean | void): void {
  const n = arr.length;
  if (k > n) return;
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    if (cb(idx.map((i) => arr[i])) === true) return;
    let i = k - 1;
    while (i >= 0 && idx[i] === i + n - k) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** Smallest achievable no-pair 2-7 high card drawing exactly k (null when impossible). */
function bestLowHighDeuce(hand: readonly number[], k: number): number | null {
  const deck = live(hand);
  let best: number | null = null;
  const h = new Int32Array(5);
  forEachCombo([0, 1, 2, 3, 4], k, (disc) => {
    const kept = hand.filter((_, i) => !disc.includes(i));
    forEachCombo(deck, k, (draw) => {
      for (let i = 0; i < kept.length; i++) h[i] = kept[i];
      for (let i = 0; i < k; i++) h[kept.length + i] = draw[i];
      const code = deuceLowCode(h);
      if (code >>> 20 === 0) { const hi = (code >>> 16) & 15; if (best === null || hi < best) best = hi; }
    });
    return best === 7;
  });
  return best;
}

export function classifyDeuceRef(hand: readonly number[]): string {
  const code = deuceLowCode(hand);
  if (code >>> 20 === 0) {
    const hi = (code >>> 16) & 15;
    if (hi === 7) return 'pat7';
    if (hi === 8) return 'pat8';
    if (hi === 9) return 'pat9';
    if (hi === 10) return 'pat10';
  }
  const b1 = bestLowHighDeuce(hand, 1);
  if (b1 === 7) return 'draw1_7';
  if (b1 === 8) return 'draw1_8';
  if (b1 === 9) return 'draw1_9';
  if (b1 === 10) return 'draw1_10';
  const b2 = bestLowHighDeuce(hand, 2);
  if (b2 !== null && b2 <= 8) return 'draw2_strong';
  if (b2 === 9 || b2 === 10) return 'draw2_weak';
  return 'draw3_plus';
}

const aceLow = (c: number) => { const r = (c >> 2) + 2; return r === 14 ? 1 : r; };
function madeLowHighA5(hand: readonly number[]): number | null {
  let seen = 0;
  let hi = 0;
  for (const c of hand) {
    const v = aceLow(c);
    if (seen & (1 << v)) return null;
    seen |= 1 << v;
    if (v > hi) hi = v;
  }
  return hi;
}
function bestLowHighA5(hand: readonly number[], k: number): number | null {
  const deck = live(hand);
  let best: number | null = null;
  forEachCombo([0, 1, 2, 3, 4], k, (disc) => {
    const kept = hand.filter((_, i) => !disc.includes(i));
    forEachCombo(deck, k, (draw) => {
      const hi = madeLowHighA5(kept.concat(draw));
      if (hi !== null && (best === null || hi < best)) best = hi;
    });
    return best === 5;
  });
  return best;
}

export function classifyA5Ref(hand: readonly number[]): string {
  const m = madeLowHighA5(hand);
  if (m !== null) {
    if (m <= 6) return 'pat6';
    if (m === 7) return 'pat7';
    if (m === 8) return 'pat8';
    if (m === 9) return 'pat9';
    if (m === 10) return 'pat10';
  }
  const b1 = bestLowHighA5(hand, 1);
  if (b1 !== null && b1 <= 6) return 'draw1_6';
  if (b1 === 7) return 'draw1_7';
  if (b1 === 8) return 'draw1_8';
  if (b1 === 9 || b1 === 10) return 'draw1_rough';
  const b2 = bestLowHighA5(hand, 2);
  if (b2 !== null && b2 <= 7) return 'draw2_strong';
  if (b2 === 8 || b2 === 9 || b2 === 10) return 'draw2_weak';
  return 'draw3_plus';
}
