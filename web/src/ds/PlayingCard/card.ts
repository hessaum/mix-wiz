// Card-string helpers shared by PlayingCard, Hand and CardPicker (SPEC §3.3). Pure; no React, no DOM. Owner: WP1.
// A card is "<rank><suit>" with rank in 23456789TJQKA and suit in cdhs ("7s", "Td"). `back` cards may be "??" / "".

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export type SuitChar = 'c' | 'd' | 'h' | 's';

export const SUIT_GLYPH: Record<SuitChar, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };
export const SUIT_NAME: Record<SuitChar, string> = { c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' };
export const RANK_NAME: Record<string, string> = {
  '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
  T: 'ten', J: 'jack', Q: 'queen', K: 'king', A: 'ace',
};

export interface CardParts { rank: string; suit: SuitChar }

/** Splits a canonical card ("7s", "Td"; also accepts "10d" and lower-case ranks); null when invalid. */
export function cardParts(card: string): CardParts | null {
  const t = card.trim();
  const m = /^(10|[2-9tjqka])([cdhs])$/i.exec(t);
  if (!m) return null;
  const rank = m[1] === '10' ? 'T' : m[1].toUpperCase();
  return { rank, suit: m[2].toLowerCase() as SuitChar };
}

/** Canonical form ("td" → "Td"); null when invalid. */
export function normCard(card: string): string | null {
  const p = cardParts(card);
  return p ? p.rank + p.suit : null;
}

/** 2..14 (ace high). */
export function rankValue(rank: string): number {
  return RANKS.indexOf(rank.toUpperCase()) + 2;
}

/** Spoken name, e.g. "seven of spades". */
export function cardName(card: string): string {
  const p = cardParts(card);
  return p ? `${RANK_NAME[p.rank]} of ${SUIT_NAME[p.suit]}` : 'card';
}

/** Display form with the suit glyph, e.g. "7♠". */
export function cardText(card: string): string {
  const p = cardParts(card);
  return p ? p.rank + SUIT_GLYPH[p.suit] : card;
}
