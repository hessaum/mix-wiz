// Post-draw tier labels and opponent-draw column labels (SPEC §0.3, §2.3.3, §4.5.6; gotchas 102, 114). Pure module.
// Owner: WP0b. Index order matches the solver's post_bucket (m0 = strongest).
import type { GameSlug } from '../contracts/ids.ts';

const ARCHIE_LOW = ['wheel', '6-low', 'no low'];
const ARCHIE_HIGH = ['straight+', 'trips', 'two pair', 'pair 66+', 'no high'];
const BADUGI_SPLIT = ['badugi (≤7)', 'badugi (8+)', '3-card', 'no badugi'];
const BADEUCY_LOW = ['7-low', '8-low', '9-low', '10-low', 'J+ / pair'];
const BADACEY_LOW = ['6-low', '7-low', '8-low', '9-low', '10+ / pair'];

const cross = (a: readonly string[], b: readonly string[], sep: string) => a.flatMap((x) => b.map((y) => `${x}${sep}${y}`));

/** Post-draw tier labels per game (deuce 10, a5 10, high 10, archie 15, badeucy/badacey 20, badugi 9). */
export const POST_LABELS: Partial<Record<GameSlug, readonly string[]>> = {
  deuce: ['wheel (7-5-4-3-2)', '7-low', 'smooth 8', 'rough 8 (8-7)', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair or worse'],
  a5: ['wheel (5-low)', '6-low', '7-low', '8-low', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair+'],
  high: ['straight flush / royal', 'quads', 'full house', 'flush', 'straight', 'trips', 'two pair', 'high pair (JJ+)', 'low pair', 'high card'],
  archie: cross(ARCHIE_LOW, ARCHIE_HIGH, ' / '),
  badeucy: cross(BADEUCY_LOW, BADUGI_SPLIT, ' / '),
  badacey: cross(BADACEY_LOW, BADUGI_SPLIT, ' / '),
  badugi: ['badugi ≤5', 'badugi 6', 'badugi 7', 'badugi 8', 'badugi 9', 'badugi 10+', '3-card', '2-card', '1-card'],
};

const SPLIT_BADUGI_SHORT = ['B≤7', 'B8+', '3c', '–'];
/** Short codes (≤ 6 chars) of the post tiers (§2.3.3: first token of the label; split games "7L/B≤7"). */
export const POST_SHORT: Partial<Record<GameSlug, readonly string[]>> = {
  deuce: ['wheel', '7-low', 'sm 8', 'rgh 8', '9-low', '10-low', 'J-hi', 'Q+ hi', 'pair', '2pr+'],
  a5: ['wheel', '6-low', '7-low', '8-low', '9-low', '10-low', 'J-hi', 'Q+ hi', 'pair', '2pr+'],
  high: ['SF', 'quads', 'FH', 'flush', 'str', 'trips', '2pr', 'JJ+', 'pair', 'high'],
  archie: cross(['wh', '6L', '–'], ['ST+', 'trp', '2pr', '66+', '–'], '/'),
  badeucy: cross(['7L', '8L', '9L', 'TL', 'J+'], SPLIT_BADUGI_SHORT, '/'),
  badacey: cross(['6L', '7L', '8L', '9L', 'T+'], SPLIT_BADUGI_SHORT, '/'),
  badugi: ['B≤5', 'B6', 'B7', 'B8', 'B9', 'B10+', '3c', '2c', '1c'],
};

/** Axes of the 2-D post grids (archie low × high, split games low × badugi). */
export const POST_AXES: Partial<Record<GameSlug, { rows: readonly string[]; cols: readonly string[] }>> = {
  archie: { rows: ARCHIE_LOW, cols: ARCHIE_HIGH },
  badeucy: { rows: BADEUCY_LOW, cols: BADUGI_SPLIT },
  badacey: { rows: BADACEY_LOW, cols: BADUGI_SPLIT },
};

/** Parses a post row key "m<i>" (numeric, never lexical: gotcha 46); null for other keys. */
export function postIndex(rowKey: string): number | null {
  const m = /^m(\d+)$/.exec(rowKey);
  return m ? Number(m[1]) : null;
}

/** Label of post tier `m<i>` for a game (falls back to `tier i`). */
export function postTierLabel(game: GameSlug, i: number): string {
  return POST_LABELS[game]?.[i] ?? (i === 0 ? 'best made' : `tier ${i}`);
}

/** Short code of post tier `m<i>` (falls back to `T<i>`). */
export function postTierShort(game: GameSlug, i: number): string {
  return POST_SHORT[game]?.[i] ?? `T${i}`;
}

const OPP_DRAW_LABELS = { pat: 'vs Pat', draw1: 'vs Draw 1', draw2: 'vs Draw 2', draw3: 'vs Draw 3' } as const;
// In 5-card High the opponent's draw count is a proxy for hand type, not monotone in strength (gotcha 114).
const HIGH_OPP_DRAW_LABELS = { pat: 'vs made (straight+)', draw1: 'vs 2-pair / draw', draw2: 'vs trips', draw3: 'vs pair / junk' } as const;

/** Opponent-draw column labels; High is not monotone in strength (gotcha 114). */
export function oppDrawLabels(game: GameSlug): Record<'pat' | 'draw1' | 'draw2' | 'draw3', string> {
  return { ...(game === 'high' ? HIGH_OPP_DRAW_LABELS : OPP_DRAW_LABELS) };
}

/** Default Improve % target tier key per game (§2.3.4): deuce/a5 "8-low or better", high "two pair or better", archie "6-low", split "8-low badugi". */
export function defaultImproveTarget(game: GameSlug): string {
  switch (game) {
    case 'deuce': return 'm3';
    case 'a5': return 'm3';
    case 'high': return 'm6';
    case 'archie': return 'm9';
    case 'badeucy': return 'm5';
    case 'badacey': return 'm9';
    case 'badugi': return 'm3';
  }
}
