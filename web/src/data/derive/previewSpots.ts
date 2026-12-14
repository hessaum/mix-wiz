// Preflop preview spots (SPEC §4.5.8): the spot names of the guard and their lines. Pure module. Owner: WP0b.
export type PreflopSpot =
  | 'rfi' | 'bb_3bet' | 'opener_vs_3bet' | 'opener_vs_3bet_small' | 'opener_vs_3bet_jam' | 'bb_vs_limp' | 'opener_vs_iso'
  | 'opener_vs_iso_big' | 'bb_vs_openjam';

/** Spots reached with a sized token (two raise sizes at the parent), so they have no fixed line. */
export type SizedPreflopSpot = 'opener_vs_iso_big' | 'opener_vs_3bet_small';

/**
 * Line tokens from the full-tree root to each preflop spot (rfi = root; bb_3bet = →open; bb_vs_openjam = →open-jam;
 * opener_vs_3bet_jam = →open→BB jam; …). `opener_vs_iso_big` (the limper facing the larger of two iso sizes) and
 * `opener_vs_3bet_small` (the opener facing the smaller of two 3-bet sizes) are reached with a sized token, so they have
 * no fixed line; with two 3-bet sizes `opener_vs_3bet` is sized too (`r-r9.3`), and `r-r` picks the smaller size.
 */
export const PREFLOP_SPOT_LINE: Record<Exclude<PreflopSpot, SizedPreflopSpot>, string[]> = {
  rfi: [], bb_3bet: ['r'], opener_vs_3bet: ['r', 'r'], opener_vs_3bet_jam: ['r', 'a'], bb_vs_limp: ['l'], opener_vs_iso: ['l', 'r'], bb_vs_openjam: ['a'],
};
