// Feasibility of (pre class × blocker tier) cells of the Snow report (SPEC §2.14.3, §2.12 / gotcha 103). Pure.
// GENERATED from public/ranges/<game>_humc_pre.bin by enumerating all C(52,5) hands: bit t of mask[class] is set when at
// least one hand of that class has blocker tier t (cards in the game's blocker region, capped at 4; deuce buckets mapped
// 13 → 11 classes). A cell whose bit is clear has no hands: the humc file stores 0.0 there, which must not read as "0 % Pat".
// Class order = humc `classes[]`. A mask of 0 is an impossible class (archie `pre1`).
import type { GameSlug } from '../../../contracts/ids.ts';

export const SNOW_TIER_MASK: Partial<Record<GameSlug, readonly number[]>> = {
  deuce: [0b10000, 0b10000, 0b11000, 0b11100, 0b10000, 0b11000, 0b11100, 0b11110, 0b11100, 0b11111, 0b11111],
  a5: [0b10000, 0b11000, 0b11100, 0b11110, 0b11111, 0b11000, 0b11100, 0b11110, 0b11111, 0b11110, 0b11111, 0b11111],
  high: [0b11111, 0b11111, 0b11111, 0b11111, 0b11100, 0b11111, 0b11111, 0b11111, 0b11111, 0b01100, 0b00011],
  archie: [0b10000, 0b00000, 0b10000, 0b11000, 0b10000, 0b11000, 0b11100, 0b11000, 0b01100, 0b11111, 0b01100, 0b00111],
  badacey: [0b11000, 0b11000, 0b11000, 0b11110, 0b11110, 0b11110, 0b11111, 0b11111, 0b11111, 0b01111, 0b11111, 0b11111],
  badeucy: [0b10000, 0b10000, 0b10000, 0b11100, 0b11100, 0b11100, 0b11111, 0b11111, 0b11111, 0b01111, 0b11111, 0b11111],
};

/** Whether class `classIdx` has any hand at blocker tier `tier` (unknown game or class → true). */
export function tierFeasible(game: GameSlug, classIdx: number, tier: number): boolean {
  const m = SNOW_TIER_MASK[game]?.[classIdx];
  return m == null ? true : ((m >> tier) & 1) === 1;
}

/** Whether a class has no hands at all (every tier infeasible). */
export function classImpossible(game: GameSlug, classIdx: number): boolean {
  return SNOW_TIER_MASK[game]?.[classIdx] === 0;
}
