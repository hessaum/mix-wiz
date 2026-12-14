// Post-tier labels (fallback copy of the legacy POST_LABELS, ported from src/lib/ranges.ts; `domain/postLabels.ts` wins
// when it has the game). Pure.
import type { GameSlug } from '../../../contracts/ids.ts';

const ARCHIE_POST = (() => {
  const LOW = ['wheel', '6-low', 'no low'];
  const HIGH = ['straight+', 'trips', 'two pair', 'pair 66+', 'no high'];
  return LOW.flatMap((l) => HIGH.map((h) => `${l} / ${h}`));
})();
const splitPost = (low: string[]) => {
  const BAD = ['badugi (≤7)', 'badugi (8+)', '3-card', 'no badugi'];
  return low.flatMap((l) => BAD.map((b) => `${l} / ${b}`));
};

export const POST_LABELS_FALLBACK: Record<GameSlug, readonly string[]> = {
  deuce: ['wheel (7-5-4-3-2)', '7-low', 'smooth 8', 'rough 8 (8-7)', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair or worse'],
  a5: ['wheel (5-low)', '6-low', '7-low', '8-low', '9-low', '10-low', 'jack-high', 'queen+ high', 'one pair', 'two pair+'],
  high: ['straight flush / royal', 'quads', 'full house', 'flush', 'straight', 'trips', 'two pair', 'high pair (JJ+)', 'low pair', 'high card'],
  archie: ARCHIE_POST,
  badeucy: splitPost(['7-low', '8-low', '9-low', '10-low', 'J+ / pair']),
  badacey: splitPost(['6-low', '7-low', '8-low', '9-low', '10+ / pair']),
  badugi: ['badugi ≤5', 'badugi 6', 'badugi 7', 'badugi 8', 'badugi 9', 'badugi 10+', '3-card', '2-card', '1-card'],
};

/** Post-tier labels of a game: the domain table when it has the game, else the fallback copy. */
export function postLabelsFor(game: GameSlug, domain?: Partial<Record<GameSlug, readonly string[]>> | null): readonly string[] {
  const d = domain?.[game];
  return d && d.length ? d : POST_LABELS_FALLBACK[game];
}

export function tierLabel(game: GameSlug, i: number, domain?: Partial<Record<GameSlug, readonly string[]>> | null): string {
  return postLabelsFor(game, domain)[i] ?? `tier ${i}`;
}

/** Compact tier label for small cells: "wheel (7-5-4-3-2)" → "wheel", "rough 8 (8-7)" → "rough 8". */
export function tierShort(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*/g, '').replace(/ or worse$/, '+').trim();
}
