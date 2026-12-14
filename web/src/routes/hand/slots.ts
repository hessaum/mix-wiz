// Header card slots of the Hand report (SPEC §2.6): every card the user typed is drawn, even past a duplicate or a bad
// token, and the row is sized by the game's hand size (4 for Badugi). Duplicates are flagged so the header can mark them
// in the danger colour. Pure; relative imports only (node --test). Owner: WP8.
import { parseCardsDetailed } from '../../domain/cards.ts';

/** `twin`: first copy of a card typed twice; `repeat`: a later copy (the offending one). */
export type SlotDup = 'twin' | 'repeat' | null;
export interface HandSlot { card: string | null; dup: SlotDup }

const CARD_RE = /(10|[2-9tjqka])\s*([cdhs♣♧♦♢♥♡♠♤])/gi;

/** Every card that can be read from the text, in order, duplicates kept ("8s8s4h3s2c" → 8s 8s 4h 3s 2c). */
export function readableCards(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(CARD_RE)) {
    const c = parseCardsDetailed(m[0]).cards[0];
    if (c) out.push(c);
  }
  return out;
}

/** The slot row: every readable card (flagged when typed twice), then empty slots up to `size`. */
export function handSlots(text: string, size: number): HandSlot[] {
  const cards = readableCards(text);
  const count = new Map<string, number>();
  for (const c of cards) count.set(c, (count.get(c) ?? 0) + 1);
  const seen = new Set<string>();
  const slots: HandSlot[] = cards.map((card) => {
    const dup: SlotDup = (count.get(card) ?? 0) < 2 ? null : seen.has(card) ? 'repeat' : 'twin';
    seen.add(card);
    return { card, dup };
  });
  while (slots.length < size) slots.push({ card: null, dup: null });
  return slots;
}
