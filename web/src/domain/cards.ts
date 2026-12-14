// Cards: ids, parsing (incl. `parseHandLoose` with token positions), display, per-game rank order and the blocker tier (SPEC §0.3, §2.6, §2.14.3). Pure module.
// Owner: WP0b. Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3), the `.bin` convention.
import type { GameSlug } from '../contracts/ids.ts';

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
/** Suit glyphs in id order (c, d, h, s). */
export const SUIT_GLYPHS = ['♣', '♦', '♥', '♠'] as const;
export const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'] as const;

const GLYPH_TO_SUIT: Record<string, string> = { '♣': 'c', '♧': 'c', '♦': 'd', '♢': 'd', '♥': 'h', '♡': 'h', '♠': 's', '♤': 's' };

/** Rank value 2..14 (ace high) of a card id. */
export function rankOf(id: number): number { return (id >> 2) + 2; }
/** Suit index 0..3 (c, d, h, s) of a card id. */
export function suitOf(id: number): number { return id & 3; }
/** Rank character of a rank value 2..14. */
export function rankChar(rank: number): string { return RANK_CHARS[rank - 2] ?? '?'; }

/** Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3), as in the `.bin` index (§0.3). Throws on invalid text. */
export function cardId(card: string): number {
  const id = tryCardId(card);
  if (id == null) throw new RangeError(`Invalid card: ${card}`);
  return id;
}

/** Card id of "7s" / "Td" / "10h" / "7♠" (any case), or null. */
export function tryCardId(card: string): number | null {
  let s = card.trim();
  if (s.length < 2) return null;
  const last = s[s.length - 1];
  const suitChar = GLYPH_TO_SUIT[last] ?? last.toLowerCase();
  let rankPart = s.slice(0, -1).toUpperCase();
  if (rankPart === '10') rankPart = 'T';
  s = rankPart + suitChar;
  if (s.length !== 2) return null;
  const r = RANK_CHARS.indexOf(s[0]);
  const su = SUIT_CHARS.indexOf(s[1]);
  if (r < 0 || su < 0) return null;
  return r * 4 + su;
}

export function cardFromId(id: number): string {
  if (!Number.isInteger(id) || id < 0 || id > 51) throw new RangeError(`Invalid card id: ${id}`);
  return RANK_CHARS[id >> 2] + SUIT_CHARS[id & 3];
}

/** "7♠" style label of a card string or id. */
export function cardGlyph(card: string | number): string {
  const id = typeof card === 'number' ? card : tryCardId(card);
  if (id == null) return String(card);
  return RANK_CHARS[id >> 2] + SUIT_GLYPHS[id & 3];
}

/** "8♠7♦4♥3♠2♣" (no separators) for a list of cards. */
export function handGlyphs(cards: readonly (string | number)[], sep = ''): string {
  return cards.map((c) => cardGlyph(c)).join(sep);
}

export interface ParsedCards { cards: string[]; error: string | null; /** index (into `cards`) of the first duplicate, when any */ dupIndex: number | null; /** offending token for a syntax error */ bad: string | null }

/**
 * Loose parser: unspaced ("7s5d4c3h2s"), "10", suit glyphs, any case, spaces and commas ("7s 5d,4c 3h 2s").
 * Returns every card it could read plus the first problem.
 */
export function parseCardsDetailed(text: string): ParsedCards {
  const cards: string[] = [];
  const src = text.replace(/[,;|/]+/g, ' ').trim();
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    let rank: string;
    if (src.startsWith('10', i)) { rank = 'T'; i += 2; }
    else { rank = ch.toUpperCase(); i += 1; }
    if (!RANK_CHARS.includes(rank)) return { cards, error: `Unknown rank "${ch}"`, dupIndex: null, bad: ch };
    while (i < src.length && /\s/.test(src[i])) i++;
    const sch = src[i];
    if (sch == null) return { cards, error: `Missing suit after "${rank}"`, dupIndex: null, bad: rank };
    const suit = GLYPH_TO_SUIT[sch] ?? sch.toLowerCase();
    if (!SUIT_CHARS.includes(suit)) return { cards, error: `Unknown suit "${sch}"`, dupIndex: null, bad: sch };
    i += 1;
    const card = rank + suit;
    const dup = cards.indexOf(card);
    cards.push(card);
    if (dup >= 0) return { cards, error: `Duplicate card ${cardGlyph(card)}`, dupIndex: cards.length - 1, bad: card };
  }
  return { cards, error: null, dupIndex: null, bad: null };
}

/** Parses "7s5d4c3h2s", "7♠5♦4♣3♥2♠", "10s9d…", "7s 5d,4c…"; null when invalid (bad token or duplicate). */
export function parseCards(text: string): string[] | null {
  const p = parseCardsDetailed(text);
  return p.error || p.cards.length === 0 ? null : p.cards;
}

/** Card ids of a hand of card strings (throws on invalid). */
export function handIds(hand: readonly string[]): number[] { return hand.map(cardId); }

/** Number of cards a hand has in this game (Badugi is a 4-card game). */
export function handSize(game: GameSlug): 4 | 5 { return game === 'badugi' ? 4 : 5; }

/**
 * "Good first" rank order per game for pickers and top-card grouping (§2.6):
 * deuce/badeucy 2…A; a5/badacey/archie/badugi A 2 … K; high A K … 2.
 */
export function rankOrder(game: GameSlug): number[] {
  const up = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  if (game === 'high') return [...up].reverse();
  if (game === 'a5' || game === 'badacey' || game === 'archie' || game === 'badugi') return [14, ...up.slice(0, 12)];
  return up;
}

/** Ace plays low in this game (rank sort and labels). */
export function aceLow(game: GameSlug): boolean { return game === 'a5' || game === 'badacey' || game === 'archie' || game === 'badugi'; }

/** Cards sorted for display: worst-to-best low reading for lowball ("8-7-4-3-2"), high first for High. */
export function sortForDisplay(game: GameSlug, hand: readonly string[]): string[] {
  const order = rankOrder(game);
  const pos = (c: string) => order.indexOf(rankOf(cardId(c)));
  const asc = [...hand].sort((a, b) => pos(a) - pos(b) || suitOf(cardId(a)) - suitOf(cardId(b)));
  return game === 'high' ? asc : asc.reverse();
}

/** Blocker region ranks per game (§0.3: `BlkKind::of_slug`). */
export function blockerRegion(game: GameSlug): { ranks: number[]; label: string } {
  if (game === 'a5' || game === 'badacey' || game === 'archie') return { ranks: [14, 2, 3, 4, 5], label: 'A–5' };
  if (game === 'high') return { ranks: [10, 11, 12, 13, 14], label: 'T–A' };
  return { ranks: [2, 3, 4, 5, 6, 7], label: '2–7' };
}

/** Blocker tier (§0.3): cards of the hand in the game's blocker region, capped at 4 (4 means 4+). */
export function blockerTier(game: GameSlug, hand: readonly string[]): number {
  const region = new Set(blockerRegion(game).ranks);
  let n = 0;
  for (const c of hand) if (region.has(rankOf(cardId(c)))) n++;
  return Math.min(4, n);
}

// ───────────── loose hand parsing with token positions (CardPicker's text field, §2.6) ─────────────

// Separators, plus the emoji / text variation selectors (U+FE0F / U+FE0E) that emoji keyboards and chat apps put after
// a suit glyph ("7♠️").
const LOOSE_SEPARATOR = /[\s,;/|·.+-]/;
const isLooseSep = (ch: string) => ch === '️' || ch === '︎' || LOOSE_SEPARATOR.test(ch);

/** Why a token of a loosely parsed hand was rejected. */
export type HandTokenError = 'invalid' | 'duplicate' | 'dead' | 'extra';

export interface ParsedHandToken {
  /** The raw text of the token. */
  text: string;
  /** Character offsets in the input (end exclusive). */
  start: number;
  end: number;
  /** Canonical card ("Ts"), null for an unreadable token. */
  card: string | null;
  error?: HandTokenError;
}

export interface LooseHandParse {
  /** Valid, distinct, live cards in input order (at most `max`). */
  cards: string[];
  tokens: ParsedHandToken[];
  /** First problem as a sentence, or null. */
  error: string | null;
  /** Character offset of the first problem (for a text field's caret), or null. */
  errorAt: number | null;
  /** The cards that caused a duplicate / dead / extra error. */
  offending: string[];
}

/**
 * Tokenizes and validates a typed or pasted hand, keeping every token's position so a UI can highlight the offending
 * one. Accepts unspaced input, "10", suit glyphs (♣♦♥♠, the outline forms, and the emoji forms with U+FE0F), any case,
 * and commas / spaces / dashes between cards: "7♠5♦4♣3♥2♠", "10s9d8c7h6s", "7s 5d,4c 3h 2s". `max` (default 5) caps the
 * card count; `dead` cards are rejected. Unlike `parseCardsDetailed` it never stops at the first problem.
 */
export function parseHandLoose(text: string, opts: { max?: number; dead?: readonly string[] } = {}): LooseHandParse {
  const max = opts.max ?? 5;
  const dead = new Set((opts.dead ?? []).map((c) => tryCardId(c)).filter((id): id is number => id != null).map(cardFromId));
  const tokens: ParsedHandToken[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (isLooseSep(ch)) { i++; continue; }
    const start = i;
    let rank: string | null = null;
    if (text.startsWith('10', i)) { rank = 'T'; i += 2; }
    else if (RANK_CHARS.includes(ch.toUpperCase())) { rank = ch.toUpperCase(); i += 1; }
    if (!rank) {
      // unreadable: swallow up to the next separator so the error spans the bad chunk
      while (i < text.length && !isLooseSep(text[i])) i++;
      tokens.push({ text: text.slice(start, i), start, end: i, card: null, error: 'invalid' });
      continue;
    }
    const sc = text[i];
    const suit = sc === undefined ? null : SUIT_CHARS.includes(sc.toLowerCase()) ? sc.toLowerCase() : GLYPH_TO_SUIT[sc] ?? null;
    if (!suit) {
      // a rank without a suit: include one following junk character (not a separator, not the next rank)
      if (sc !== undefined && !isLooseSep(sc) && !RANK_CHARS.includes(sc.toUpperCase()) && !text.startsWith('10', i)) i++;
      tokens.push({ text: text.slice(start, i), start, end: i, card: null, error: 'invalid' });
      continue;
    }
    i += 1;
    tokens.push({ text: text.slice(start, i), start, end: i, card: rank + suit });
  }

  const seen = new Set<string>();
  const cards: string[] = [];
  const offending: string[] = [];
  for (const t of tokens) {
    if (!t.card) continue;
    if (seen.has(t.card)) { t.error = 'duplicate'; offending.push(t.card); continue; }
    seen.add(t.card);
    if (dead.has(t.card)) { t.error = 'dead'; offending.push(t.card); continue; }
    if (cards.length >= max) { t.error = 'extra'; offending.push(t.card); continue; }
    cards.push(t.card);
  }

  const first = tokens.find((t) => t.error);
  let error: string | null = null;
  if (first) {
    switch (first.error) {
      case 'invalid': error = `"${first.text}" is not a card (use rank 2–9 T J Q K A or 10, then suit c d h s or ♣ ♦ ♥ ♠)`; break;
      case 'duplicate': error = `${first.card} appears twice`; break;
      case 'dead': error = `${first.card} is already used`; break;
      case 'extra': error = `Too many cards: at most ${max}`; break;
    }
  }
  return { cards, tokens, error, errorAt: first ? first.start : null, offending };
}
