// Per-game showdown: pot shares of the active players' final hands, exactly as `Game::award` in the Rust crates
// (single winner with ties split for 2-7 / A-5 / High / Badugi; half-pot splits for Badeucy, Badacey and Archie 66).
import type { GameSlug } from '../../contracts/ids.ts';
import { a5LowStrength, deuceLowStrength } from './lowball.ts';
import { highStrength } from './high.ts';
import { badugiStrength4 } from './badugi.ts';
import { archieAwardHalves, splitAwardHalves, type HalfShares } from './split.ts';

/** Cards per hand: Badugi is a 4-card game, every other game holds 5. */
export function handSizeOf(game: GameSlug): number { return game === 'badugi' ? 4 : 5; }

/** True for the split-pot games (Badeucy, Badacey, Archie 66). */
export function isSplitPotGame(game: GameSlug): boolean { return game === 'badeucy' || game === 'badacey' || game === 'archie'; }

/** Labels of the two halves of a split-pot game ([low half, other half]). */
export function splitHalfLabels(game: GameSlug): [string, string] | null {
  if (game === 'archie') return ['low (6-or-better)', 'high (66+)'];
  if (game === 'badeucy') return ['2-7 low', 'badugi'];
  if (game === 'badacey') return ['A-5 low', 'badugi'];
  return null;
}

/** Single-winner strength function of a game (null for the split-pot games). */
export function singleWinnerStrength(game: GameSlug): ((h: ArrayLike<number>, o?: number) => number) | null {
  switch (game) {
    case 'deuce': return deuceLowStrength;
    case 'a5': return a5LowStrength;
    case 'high': return highStrength;
    case 'badugi': return badugiStrength4;
    default: return null;
  }
}

/**
 * A reusable showdown for a game: `shares(buf, n, out, outLow?)` reads n hands laid out back to back in `buf`
 * (handSizeOf(game) ids each) and writes each player's pot share into `out` (and, for split games, the low-half
 * part into `outLow`). Allocation-free for the single-winner games.
 */
export function makeShowdown(game: GameSlug): (buf: ArrayLike<number>, n: number, out: Float64Array, outLow?: Float64Array) => void {
  const size = handSizeOf(game);
  const sw = singleWinnerStrength(game);
  if (sw) {
    const s = new Float64Array(8);
    return (buf, n, out, outLow) => {
      let best = -1;
      for (let i = 0; i < n; i++) { s[i] = sw(buf, i * size); if (s[i] > best) best = s[i]; }
      let w = 0;
      for (let i = 0; i < n; i++) if (s[i] === best) w++;
      for (let i = 0; i < n; i++) { out[i] = s[i] === best ? 1 / w : 0; if (outLow) outLow[i] = 0; }
    };
  }
  return (buf, n, out, outLow) => {
    const finals: number[][] = [];
    for (let i = 0; i < n; i++) finals.push([buf[i * size], buf[i * size + 1], buf[i * size + 2], buf[i * size + 3], buf[i * size + 4]]);
    const r: HalfShares = game === 'archie' ? archieAwardHalves(finals) : splitAwardHalves(game === 'badeucy' ? 'deuce' : 'a5', finals);
    for (let i = 0; i < n; i++) { out[i] = r.total[i]; if (outLow) outLow[i] = r.low[i]; }
  };
}

/** Pot shares of final hands (card-id arrays) for a game. */
export function awardShares(game: GameSlug, finals: readonly (readonly number[])[]): number[] {
  const size = handSizeOf(game);
  const buf: number[] = [];
  for (const h of finals) {
    if (h.length !== size) throw new Error(`${game} hands hold ${size} cards`);
    buf.push(...h);
  }
  const out = new Float64Array(finals.length);
  makeShowdown(game)(buf, finals.length, out);
  return Array.from(out);
}
