// Loose hand parsing and the grid column order for CardPicker (SPEC §2.6). Pure; relative imports only. Owner: WP1.
// `parseHandLoose` (unspaced input, "10", suit glyphs incl. emoji forms, any case, separators; duplicates / dead cards
// reported with their text position) is `domain/cards.ts`'s single implementation, re-exported here.
import type { GameSlug } from '@contracts';
import { rankChar, rankOrder } from '../../domain/cards.ts';
import { SUITS } from '../PlayingCard/card.ts';

/**
 * Column characters of the picker grid: the game's "good first" rank order (§2.6), taken from `domain/cards.ts`
 * `rankOrder` (the single source; this only maps rank values to their characters, 10 → T).
 */
export function rankColumns(game: GameSlug = 'deuce'): string[] {
  return rankOrder(game).map(rankChar);
}

/** Grid rows (§2.6): ♣ ♦ ♥ ♠. */
export const SUIT_ROWS = [...SUITS] as ('c' | 'd' | 'h' | 's')[];

/** The single loose hand parser lives in `domain/cards.ts` (§2.6); CardPicker re-exports it under its historical names. */
export { parseHandLoose } from '../../domain/cards.ts';
export type { HandTokenError as TokenError, ParsedHandToken as ParsedToken, LooseHandParse as ParseResult } from '../../domain/cards.ts';

/** Canonical compact text of a hand, e.g. "7s5d4c3h2s". */
export function handText(cards: readonly string[]): string {
  return cards.join('');
}
