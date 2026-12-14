// Preflop preview guard (SPEC §4.5.8, D4). Pure module (relative `.ts` imports; JSON import attribute). Owner: WP0b.
// The guard file is written by `scripts/verify-preflop.ts` (format shared with that script): hard denies are folded
// into `allowed`; a pair or spot absent from the file → false.
// The app reaches this module only through `previewLazy.ts` (dynamic import), so the 28 KB guard stays out of the shell
// entry chunk; scripts and tests import it directly (synchronous API).
import type { Fmt, GameSlug } from '../../contracts/ids.ts';
import guard from '../generated/preflopGuard.json' with { type: 'json' };
import type { PreflopSpot } from './previewSpots.ts';

export type { PreflopSpot } from './previewSpots.ts';
export { PREFLOP_SPOT_LINE } from './previewSpots.ts';

interface SpotGap { gap: number; allowed: boolean; rows?: number }
interface PairGuard { allowed: boolean; partial: boolean; maxGap: number; denied?: string; spots: Partial<Record<PreflopSpot, SpotGap>>; iso_to?: number[]; three_bet_to?: number[]; three_bet_jam?: boolean }
interface GuardFile { threshold: number; hardDeny: string[]; pairs: Record<string, PairGuard> }
const G = guard as unknown as GuardFile;

/** Max on-row |σ_full − σ_pre| recorded for a pair and spot (null when unknown). */
export function previewGap(game: GameSlug, fmt: Fmt, depth: number, spot: PreflopSpot): number | null {
  return G.pairs?.[`${game}:${fmt}:${depth}`]?.spots?.[spot]?.gap ?? null;
}

/** D4 preview guard (reads data/generated/preflopGuard.json; archie and a5 MTT 100 hard-denied). */
export function previewAllowed(game: GameSlug, fmt: Fmt, depth: number, spot: PreflopSpot): boolean {
  if (game === 'archie' || (game === 'a5' && fmt === 'mtt' && depth === 100)) return false;
  return G.pairs?.[`${game}:${fmt}:${depth}`]?.spots?.[spot]?.allowed === true;
}

/** BB iso sizes of a pair's RangeFile when it has two (recorded by the guard; tells the two iso spots apart). */
export function previewIsoSizes(game: GameSlug, fmt: Fmt, depth: number): number[] | null {
  return G.pairs?.[`${game}:${fmt}:${depth}`]?.iso_to ?? null;
}

/**
 * Sizes that tell a pair's sized preview spots apart (recorded by the guard from the RangeFile): two iso sizes, the
 * [3-bet, small 3-bet] sizes over the open (capped at the stack), and whether the BB may jam over the open.
 */
export function previewSizes(game: GameSlug, fmt: Fmt, depth: number): { iso: number[] | null; threeBet: number[] | null; threeBetJam: boolean; depth: number } {
  const p = G.pairs?.[`${game}:${fmt}:${depth}`];
  return { iso: p?.iso_to ?? null, threeBet: p?.three_bet_to ?? null, threeBetJam: p?.three_bet_jam === true, depth };
}
