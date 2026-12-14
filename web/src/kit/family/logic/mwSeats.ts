// Multiway seat chips (SPEC §2.14.2): seats [3…8] with per-game availability and "MTT only" / "Cash only" tags. Pure.
import type { CatalogApi } from '../../../contracts/data.ts';
import type { Fmt, GameSlug } from '../../../contracts/ids.ts';

export interface SeatChip { seats: number; available: boolean; tag: 'MTT only' | 'Cash only' | null; reason: string | null; fmts: Fmt[] }

export const MW_SEATS = [3, 4, 5, 6, 7, 8] as const;

export function seatChips(catalog: Pick<CatalogApi, 'seats' | 'fmts'>, game: GameSlug, gameLabel: string): SeatChip[] {
  const avail = new Set(catalog.seats(game));
  return MW_SEATS.map((n) => {
    if (!avail.has(n)) return { seats: n, available: false, tag: null, reason: `No ${gameLabel} ${n}-max solution`, fmts: [] };
    const fmts = catalog.fmts('mw', game, n);
    const tag = fmts.length === 1 ? (fmts[0] === 'mtt' ? 'MTT only' : 'Cash only') : null;
    return { seats: n, available: true, tag, reason: null, fmts };
  });
}

/** Next available seat count in direction dir (no wrap); null at the end. */
export function stepSeats(chips: readonly SeatChip[], current: number, dir: 1 | -1): number | null {
  const avail = chips.filter((c) => c.available).map((c) => c.seats);
  const next = dir > 0 ? avail.find((n) => n > current) : [...avail].reverse().find((n) => n < current);
  return next ?? null;
}
