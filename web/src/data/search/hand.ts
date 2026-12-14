// Omnibox Hand provider (SPEC §2.1): any 5-card string (4 for badugi). In Study it pins the hand; elsewhere it opens the
// Hand report. The class shown is the instant JS first guess (deuce / a5); other games show only the game. Owner: WP0b.
import type { GameSlug } from '../../contracts/ids.ts';
import type { Route } from '../../contracts/route.ts';
import type { OmniboxResult } from '../../contracts/app.ts';
import { handGlyphs, handSize, parseCardsDetailed, sortForDisplay } from '../../domain/cards.ts';
import { classLabel } from '../../domain/classes.ts';
import { gameLabel } from '../../domain/games.ts';
import { classifyFirstGuess, postTierFirstGuess } from '../../domain/lookup.ts';
import { postTierLabel } from '../../domain/postLabels.ts';
import { withStudyQuery } from './common.ts';

/** Hand: any 5-card string (4 for badugi). */
export function searchHands(q: string, ctx: { route: Route; game: GameSlug }): OmniboxResult[] {
  const text = q.trim();
  if (!text || text.startsWith('>')) return [];
  const p = parseCardsDetailed(text);
  if (p.error || p.dupIndex != null) return [];
  const game = ctx.route.area === 'study' ? ctx.route.sol.game : ctx.game;
  if (p.cards.length !== handSize(game)) return [];
  const cards = sortForDisplay(game, p.cards);
  const str = cards.join('');
  const cls = classifyFirstGuess(game, cards);
  const tier = postTierFirstGuess(game, cards);
  const parts = [cls ? classLabel(game, cls) : null, tier != null ? postTierLabel(game, tier) : null].filter(Boolean);
  const title = `${handGlyphs(cards)} — ${gameLabel(game)}${parts.length ? `: ${parts.join(' · ')}` : ''}`;
  const inStudy = withStudyQuery(ctx.route, { pinnedHand: str, ...(cls ? { pinnedRow: cls } : {}) });
  return [{
    id: `hand:${game}:${str}`, group: 'hand', title,
    subtitle: inStudy ? 'Pin this hand in the open solution' : 'Open the hand report',
    to: inStudy ?? { area: 'hand', game, cards: str },
  }];
}
