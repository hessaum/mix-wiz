// Close-decision heuristic notes (SPEC §2.9.4): one templated, game-specific sentence keyed by
// game × decision type × the two actions, always labelled "heuristic note" in the UI. Pure.
import type { GameSlug } from '../../../contracts/ids.ts';

type Pair = string; // "<keyA>|<keyB>" with keys sorted
const pair = (a: string, b: string): Pair => [a, b].sort().join('|');

const LOWBALL: GameSlug[] = ['deuce', 'a5', 'badeucy', 'badacey', 'archie'];

const DRAW_NOTES: Record<Pair, (game: GameSlug) => string> = {
  [pair('pat', 'd1')]: (g) => g === 'high'
    ? 'Standing pat with a made hand and drawing one to improve are close when the opponent is drawing several cards.'
    : 'Rough made hands facing a small draw sit between snowing it as a made hand and breaking to a one-card draw.',
  [pair('d1', 'd2')]: () => 'Smooth three-card holdings draw two almost as well as the best four-card draw draws one; the gap is usually small.',
  [pair('d2', 'd3')]: () => 'Weak two-card draws and three-card draws keep similar equity; position and blockers decide between them.',
  [pair('pat', 'd2')]: () => 'Snowing a weak hand as a made hand competes with a two-card draw when the opponent is drawing.',
  [pair('pat', 'd3')]: () => 'Snowing trash is close to drawing three when the opponent rarely stands pat.',
  [pair('d1', 'd3')]: () => 'A broken one-card draw and a three-card draw can carry similar value against a strong range.',
};

const BET_NOTES: Record<string, (game: GameSlug) => string> = {
  'aggressive|passive': () => 'Betting for value or as a bluff and checking behind are close with medium-strength hands; position changes the balance.',
  'fold|passive': () => 'Calling and folding are close when the price is right at the edge of the hand’s equity.',
  'aggressive|fold': () => 'Raising as a bluff and folding are close with hands that block the opponent’s continuing range.',
  'aggressive|aggressive': () => 'Neighbouring bet sizes have similar value here; the smaller size keeps more of the opponent’s range in.',
};

const RAISE_CALL_NOTE = 'Raising and flatting are close with hands that play well against the opponent’s continuing range; position and the stack behind change the balance.';

/** Heuristic sentence for a close decision, or null when no template applies. */
export function heuristicNote(game: GameSlug, type: 'draw' | 'bet', a: { key: string; family: string }, b: { key: string; family: string }): string | null {
  if (type === 'draw') {
    const f = DRAW_NOTES[pair(a.key, b.key)];
    if (!f) return null;
    const s = f(game);
    return LOWBALL.includes(game) || game === 'high' || game === 'badugi' ? s : s;
  }
  const fam = (x: string) => (x === 'allin' ? 'aggressive' : x);
  const k = [fam(a.family), fam(b.family)].sort().join('|');
  // facing a bet the passive option is a call (or limp), not a check: aggressive vs call reads differently
  if (k === 'aggressive|passive') {
    const passive = fam(a.family) === 'passive' ? a : b;
    if (passive.key !== 'check' && passive.key !== 'x') return RAISE_CALL_NOTE;
  }
  return BET_NOTES[k]?.(game) ?? null;
}
