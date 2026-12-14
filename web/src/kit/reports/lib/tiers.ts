// Class × blocker-tier hand counts from a `.bin` pre hand table (§0.3: tier = cards of the hand in the game's blocker
// region, capped at 4). A class × tier cell with no hand is impossible (e.g. deuce Pat 7 can only be tier 4+), so the
// card-removal report shows it as "n/a" and the deal-weighted All row skips it. Pure module. Owner: WP7.
import type { GameSlug } from '../../../contracts/ids.ts';
import { blockerRegion } from '../../../domain/cards.ts';
import { preByteToClass } from '../../../domain/lookup.ts';

export const TIER_COUNT = 5;

/** counts[class][tier] over all 2,598,960 hands (class = display class index of the pre table). */
export function classTierCounts(game: GameSlug, table: Uint8Array, nClasses: number): number[][] {
  const region = new Set(blockerRegion(game).ranks);
  const inRegion = new Uint8Array(52);
  for (let id = 0; id < 52; id++) inRegion[id] = region.has((id >> 2) + 2) ? 1 : 0;
  const counts = Array.from({ length: nClasses }, () => new Array<number>(TIER_COUNT).fill(0));
  const byteToClass = new Int16Array(256);
  for (let b = 0; b < 256; b++) byteToClass[b] = preByteToClass(game, b);
  let idx = 0;
  for (let e = 4; e < 52; e++) {
    const te = inRegion[e];
    for (let d = 3; d < e; d++) {
      const td = te + inRegion[d];
      for (let c = 2; c < d; c++) {
        const tc = td + inRegion[c];
        for (let b = 1; b < c; b++) {
          const tb = tc + inRegion[b];
          for (let a = 0; a < b; a++) {
            const k = byteToClass[table[idx++]];
            if (k >= 0 && k < nClasses) counts[k][Math.min(4, tb + inRegion[a])]++;
          }
        }
      }
    }
  }
  return counts;
}

/**
 * Deal-weighted mean per tier over the possible cells: Σ_c n[c][t]·v[c][t] / Σ_c n[c][t] (classes whose value is
 * missing or whose cell is impossible are skipped). Null when no class contributes.
 */
export function dealWeightedByTier(values: readonly (readonly (number | null)[])[], counts: readonly (readonly number[])[]): (number | null)[] {
  return Array.from({ length: TIER_COUNT }, (_, t) => {
    let a = 0; let w = 0;
    values.forEach((row, c) => {
      const v = row[t];
      const n = counts[c]?.[t] ?? 0;
      if (v == null || !Number.isFinite(v) || n <= 0) return;
      a += n * v; w += n;
    });
    return w > 0 ? a / w : null;
  });
}
