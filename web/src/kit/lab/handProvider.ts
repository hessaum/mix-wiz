// Omnibox provider (SPEC §2.1, §8.4 WP8): a typed hand also offers "Equity of <hand> in the Lab" ("eq <hand>" works too).
// The shell's own hand search (data/search/hand.ts) already emits the Hand report row (`#/hand/<game>/<cards>`), so this
// provider does not repeat it; its ids carry their own prefix so they never collide with the shell's `hand:` ids.
// Registered by the Lab and Hand routes.
import type { GameSlug, OmniboxProvider, OmniboxResult } from '@contracts';
import { gameLabel, handSize, parseCards } from '@domain';

function cardsOf(q: string, game: GameSlug): string[] | null {
  const t = q.trim().replace(/^eq\s+/i, '');
  if (!t || /[^0-9AKQJTakqjtcdhs♣♦♥♠,\s]/.test(t)) return null;
  try {
    const cards = parseCards(t);
    if (!cards || cards.length !== handSize(game) || new Set(cards).size !== cards.length) return null;
    return cards;
  } catch { return null; }
}

export const handProvider: OmniboxProvider = {
  id: 'wp8-hand',
  search(q, ctx): OmniboxResult[] {
    const g: GameSlug = ctx.game === 'badugi' ? 'deuce' : ctx.game;
    const cards = cardsOf(q, g);
    if (!cards) return [];
    const txt = cards.join('');
    return [
      { id: `wp8-lab:${g}:${txt}`, group: 'hand', title: `Equity of ${cards.join(' ')} in the Lab`, subtitle: `${gameLabel(g)} · vs 100% of hands`, to: { area: 'lab', page: 'equity', params: { g, p1: `h:${txt}`, p2: 'r:100%', dr: '1' } } },
    ];
  },
};
