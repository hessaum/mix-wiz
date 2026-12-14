// Colex index of a 5-card hand (SPEC §0.3): the `.bin` hand-table index. Pure module. Owner: WP0b.
// Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3); sort a0 < … < a4; idx = Σ C(a_i, i+1). 2,598,960 hands.

/** C(n, k) for n ≤ 52, k ≤ 5. */
const BINOM: number[][] = (() => {
  const t: number[][] = [];
  for (let n = 0; n <= 52; n++) {
    t.push([]);
    for (let k = 0; k <= 5; k++) {
      if (k === 0) t[n].push(1);
      else if (n === 0) t[n].push(0);
      else t[n].push(t[n - 1][k - 1] + t[n - 1][k]);
    }
  }
  return t;
})();

/** Number of distinct 5-card hands (`.bin` length). */
export const HANDS_5 = 2598960;

/** C(n, k) for 0 ≤ n ≤ 52, 0 ≤ k ≤ 5 (0 outside that range). */
export function binom(n: number, k: number): number {
  if (n < 0 || k < 0 || k > 5 || n > 52) return 0;
  return BINOM[n][k];
}

/** Colex index of 5 distinct card ids (any order): Σ C(a_i, i+1) over the ascending ids (§0.3). */
export function colex5(ids: readonly number[]): number {
  if (ids.length !== 5) throw new RangeError(`colex5 needs 5 cards, got ${ids.length}`);
  const a = [...ids].sort((x, y) => x - y);
  let idx = 0;
  for (let i = 0; i < 5; i++) {
    const c = a[i];
    if (!Number.isInteger(c) || c < 0 || c > 51 || (i > 0 && c === a[i - 1])) throw new RangeError(`colex5: invalid card ids ${ids.join(',')}`);
    idx += BINOM[c][i + 1];
  }
  return idx;
}

/** Inverse of colex5: the ascending card ids of hand `idx` (0 ≤ idx < 2,598,960). */
export function unrank5(idx: number): number[] {
  if (!Number.isInteger(idx) || idx < 0 || idx >= HANDS_5) throw new RangeError(`unrank5: index out of range ${idx}`);
  const out = new Array<number>(5);
  let rest = idx;
  let hi = 52;
  for (let i = 4; i >= 0; i--) {
    let c = hi - 1;
    while (BINOM[c][i + 1] > rest) c--;
    out[i] = c;
    rest -= BINOM[c][i + 1];
    hi = c;
  }
  return out;
}
