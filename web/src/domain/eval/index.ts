// Card-exact evaluators (WP9; SPEC §4.1, D12). Ports of `crates/deuce-eval` (2-7 low, A-5 low, High, 5-card badugi,
// Archie 66 qualifiers and award), `SplitDraw::award` (Badeucy / Badacey) and the 4-card Triple Draw Badugi
// evaluator. Each game stays `unsupported` until `scripts/verify-eval.ts` matched it against the Rust golden vectors
// (`scripts/fixtures/rust_vectors.json`) and wrote `domain/generated/evalVerified.json`.
// Pure module: relative `.ts` imports and `import type` only from contracts (SPEC §4.1 rule 2).
// The names exported here reach the `@domain` barrel, so every one is evaluator-specific (no generic card helpers).
import type { GameSlug } from '../../contracts/ids.ts';
import evalVerified from '../generated/evalVerified.json' with { type: 'json' };
import { cardIdsOf } from './core.ts';
import { awardShares, handSizeOf } from './award.ts';

export { deuceLowCode, deuceLowStrength, a5LowStrength, deuceCategory, DEUCE_CATEGORY } from './lowball.ts';
export { highStrength, highCategory, HIGH_CATEGORY } from './high.ts';
export { badugiStrength5, badugiSize5, badugiEval4, badugiStrength4, badugiPreBucket4, badugiPostBucket4 } from './badugi.ts';
export { archieLowQualifies, archieHighQualifies, archieAward, archieAwardHalves, splitAward, splitAwardHalves, type HalfShares } from './split.ts';
export { awardShares, makeShowdown, handSizeOf, isSplitPotGame, splitHalfLabels, singleWinnerStrength } from './award.ts';

/** D12: card-exact evaluators are unsupported per game until verify-eval passes. */
export function evalSupported(game: GameSlug): boolean {
  return (evalVerified as Record<string, boolean>)[game] === true;
}

/**
 * Showdown comparison of two hands for a game: > 0 when `a` wins, < 0 when `b` wins, 0 for a split.
 * For split-pot games the value is a's pot share minus b's (±1 scoop, ±0.5 when one half is split off, 0 when chopped).
 * Throws on invalid, duplicate or wrong-size hands.
 */
export function compareShowdown(game: GameSlug, a: readonly string[], b: readonly string[]): number {
  const size = handSizeOf(game);
  if (a.length !== size || b.length !== size) throw new Error(`${game} hands hold ${size} cards`);
  const ids = cardIdsOf([...a, ...b]);
  const [sa, sb] = awardShares(game, [ids.slice(0, size), ids.slice(size)]);
  return sa - sb;
}
