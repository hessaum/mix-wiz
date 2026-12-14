// Hand-table lookups for the Hand report (SPEC §2.6): one byte per game and kind from `<game>_humc_<kind>.bin`, through
// the data layer's `lookupByte` (single-byte Range request, whole-table fallback, §4.3 abstraction-version guard,
// de-duplicated across callers). `onFull` hears the whole-table download (the §2.6 "Range unsupported" state);
// `binRangeSupport` afterwards tells how the byte was answered.
import type { GameSlug } from '@contracts';
import { binRangeSupport, lookupByte, tableIfLoaded } from '@data';

/** How a byte was answered: a single-byte Range request, the whole table downloaded for it, or a table already held. */
export type LookupMode = 'range' | 'full' | 'data';
type Found = { byte: number; mode: LookupMode };

/** One byte of a hand table; `onFull` hears the progress of a whole-table download when Range is unsupported. */
export async function lookup(game: GameSlug, kind: 'pre' | 'post', idx: number, signal?: AbortSignal, onFull?: (f: number) => void): Promise<Found> {
  const held = tableIfLoaded(game, kind) != null;
  const byte = await lookupByte(game, kind, idx, { signal, onProgress: onFull });
  if (held) return { byte, mode: 'data' };
  const range = binRangeSupport(game, kind);
  return { byte, mode: range === true ? 'range' : range === false ? 'full' : 'data' };
}
