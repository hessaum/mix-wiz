// The app-facing preview guard (SPEC §4.5.8, D4), re-exported by the derive barrel: same names as `preview.ts`, but the
// guard module (and its 28 KB JSON) is loaded by `ensurePreviewGuard` (dynamic import, its own chunk) instead of sitting
// in the shell entry chunk. Until it is loaded `previewAllowed` is false (no preview) and `previewGap` null; `loadAdapter`
// starts it for full-tree solutions beside the RangeFile the preview would show. Owner: WP0b.
import type { Fmt, GameSlug } from '../../contracts/ids.ts';
import type { PreflopSpot } from './previewSpots.ts';

export type { PreflopSpot } from './previewSpots.ts';
export { PREFLOP_SPOT_LINE } from './previewSpots.ts';

type GuardModule = typeof import('./preview.ts');
let mod: GuardModule | null = null;
let pending: Promise<void> | null = null;

/** Loads the guard once (never rejects; a failed load is retried on the next call). */
export function ensurePreviewGuard(): Promise<void> {
  pending ??= import('./preview.ts').then((m) => { mod = m; }, () => { pending = null; });
  return pending;
}
/** True once the guard is loaded (`previewAllowed` answers false before). */
export function previewGuardLoaded(): boolean { return mod != null; }

/** Max on-row |σ_full − σ_pre| recorded for a pair and spot (null when unknown or the guard is not loaded yet). */
export function previewGap(game: GameSlug, fmt: Fmt, depth: number, spot: PreflopSpot): number | null {
  return mod ? mod.previewGap(game, fmt, depth, spot) : null;
}
/** D4 preview guard; false until `ensurePreviewGuard` has loaded it. */
export function previewAllowed(game: GameSlug, fmt: Fmt, depth: number, spot: PreflopSpot): boolean {
  return mod ? mod.previewAllowed(game, fmt, depth, spot) : false;
}
/** BB iso sizes of a pair with two iso sizes (null when unknown or not loaded). */
export function previewIsoSizes(game: GameSlug, fmt: Fmt, depth: number): number[] | null {
  return mod ? mod.previewIsoSizes(game, fmt, depth) : null;
}
/** Sizes that tell a pair's sized preview spots apart (null when the guard is not loaded yet). */
export function previewSizes(game: GameSlug, fmt: Fmt, depth: number): ReturnType<GuardModule['previewSizes']> | null {
  return mod ? mod.previewSizes(game, fmt, depth) : null;
}
