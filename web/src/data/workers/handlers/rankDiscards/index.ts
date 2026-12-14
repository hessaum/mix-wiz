// The `rankDiscards` worker handler (SPEC §2.5 item 8 Draw Lab, §2.9.5 Discard check). Owner: WP9.
// Every keep set of an exact hand ranked by card-model equity vs the opponent's post reach (`oppPost`) with
// `share` = card_model.equity.share; each keep set's final-tier distribution is exact (`.bin` post lookups).
import type { Handler } from '../../protocol.ts';
import { cardFromId } from '../../../../domain/cards.ts';
import { rankDiscardOptions } from '../../../../domain/discard.ts';
import { spaceSize } from '../equity/tables.ts';
import { postTierFn } from '../drawOutcomes/index.ts';

export const rankDiscardsHandler: Handler<'rankDiscards'> = async (req) => {
  const size = req.game === 'badugi' ? 4 : 5;
  if (req.hand.length !== size || new Set(req.hand).size !== size) throw new Error(`rankDiscards: ${req.game} needs ${size} distinct cards`);
  const tierOf = await postTierFn(req.game);
  const hand = req.hand.map(cardFromId);
  const dead = req.dead.filter((d) => !req.hand.includes(d)).map(cardFromId);
  return rankDiscardOptions(req.game, hand, dead, req.oppPost, req.share, { tierOf, nTiers: Math.max(spaceSize(req.game, 'post'), req.share.length) });
};
