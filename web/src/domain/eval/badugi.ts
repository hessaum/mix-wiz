// Badugi evaluators: ports of `deuce_eval::badugi_strength` / `badugi_size` (best badugi inside a 5-card holding,
// used by the Badeucy / Badacey badugi half) and `deuce_game::games::badugi::badugi4` (4-card Triple Draw Badugi),
// plus the TD Badugi buckets (`pre_bucket4`, `post_bucket4`). Strength: higher = stronger; a bigger badugi beats a
// smaller one, and among equal sizes the lower cards win (ace low).

const vals = new Int32Array(5);

/** Best badugi among the `n` cards at h[o..o+n): `size << 24 | (0xFFFFFF − lowCode)`, plus the best badugi's high card. */
function bestBadugi(h: ArrayLike<number>, o: number, n: number): { strength: number; size: number; high: number } {
  let bestSize = 0;
  let bestCode = 0x7fffffff;
  let bestHigh = 0;
  const masks = (1 << n) - 1;
  for (let mask = 1; mask <= masks; mask++) {
    let bits = 0;
    for (let m = mask; m; m &= m - 1) bits++;
    if (bits < bestSize) continue;
    let rankSeen = 0;
    let suitSeen = 0;
    let k = 0;
    let ok = true;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const id = h[o + i];
      const rv = (id >> 2) + 2;
      const v = rv === 14 ? 1 : rv;
      const s = id & 3;
      if (rankSeen & (1 << v) || suitSeen & (1 << s)) { ok = false; break; }
      rankSeen |= 1 << v;
      suitSeen |= 1 << s;
      vals[k++] = v;
    }
    if (!ok) continue;
    // values descending, packed into nibbles (smaller code = better)
    for (let i = 1; i < k; i++) {
      const x = vals[i];
      let j = i;
      while (j > 0 && vals[j - 1] < x) { vals[j] = vals[j - 1]; j--; }
      vals[j] = x;
    }
    let code = 0;
    for (let i = 0; i < k; i++) code = (code << 4) | vals[i];
    if (k > bestSize || (k === bestSize && code < bestCode)) { bestSize = k; bestCode = code; bestHigh = vals[0]; }
  }
  return { strength: (bestSize << 24) + (0xffffff - bestCode), size: bestSize, high: bestHigh };
}

/** Best badugi inside a 5-card holding (`badugi_strength`). */
export function badugiStrength5(h: ArrayLike<number>, o = 0): number { return bestBadugi(h, o, 5).strength; }
/** Number of cards (1..4) of the best badugi inside a 5-card holding (`badugi_size`). */
export function badugiSize5(h: ArrayLike<number>, o = 0): number { return bestBadugi(h, o, 5).size; }

/** 4-card Badugi (`badugi4`): strength, best-badugi size (1..4) and its high card (ace-low 1..13). */
export function badugiEval4(h: ArrayLike<number>, o = 0): { strength: number; size: number; high: number } { return bestBadugi(h, o, 4); }
export function badugiStrength4(h: ArrayLike<number>, o = 0): number { return bestBadugi(h, o, 4).strength; }

/** TD Badugi pre bucket (`pre_bucket4`; = display class index of `pre_classes`). */
export function badugiPreBucket4(h: ArrayLike<number>, o = 0): number {
  const { size, high } = bestBadugi(h, o, 4);
  if (size === 4) return high <= 7 ? 0 : 1;
  if (size === 3) return high <= 6 ? 2 : 3;
  if (size === 2) return high <= 4 ? 4 : 5;
  return 6;
}

/** TD Badugi post bucket (`post_bucket4`, 9 tiers: badugi ≤5, 6, 7, 8, 9, 10+, 3-card, 2-card, 1-card). */
export function badugiPostBucket4(h: ArrayLike<number>, o = 0): number {
  const { size, high } = bestBadugi(h, o, 4);
  if (size === 4) return high <= 5 ? 0 : high === 6 ? 1 : high === 7 ? 2 : high === 8 ? 3 : high === 9 ? 4 : 5;
  if (size === 3) return 6;
  if (size === 2) return 7;
  return 8;
}
