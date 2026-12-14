// The `drawOutcomes` worker handler (SPEC §2.5 item 5, Catch map, Lab nextDraw). Owner: WP9.
// For an exact hand: every keep set drawing k ≤ 3 cards, with the exact distribution of the final post tier over the
// C(unseen, k) replacements (`.bin` post lookups; Badugi uses its 4-card evaluator). `keep` holds card ids; `tiers` is
// indexed by post tier and sums to 1.
import type { Handler } from '../../protocol.ts';
import { builtinTierFn, drawOutcomeTiers, type DrawTierFn } from '../../../../domain/discard.ts';
import { colexOf5, spaceSize, workerBin } from '../equity/tables.ts';

/** Post-tier lookup of a game (`.bin` post table, or Badugi's evaluator). */
export async function postTierFn(game: Parameters<typeof spaceSize>[0]): Promise<DrawTierFn> {
  const builtin = builtinTierFn(game);
  if (builtin) return builtin;
  const post = await workerBin(game, 'post');
  if (!post) throw new Error(`${game}: no post hand table`);
  return (ids) => post[colexOf5(ids)];
}

export const drawOutcomesHandler: Handler<'drawOutcomes'> = async (req) => {
  const size = req.game === 'badugi' ? 4 : 5;
  if (req.hand.length !== size || new Set(req.hand).size !== size || req.hand.some((c) => !(c >= 0 && c < 52))) throw new Error(`drawOutcomes: ${req.game} needs ${size} distinct cards`);
  const tierOf = await postTierFn(req.game);
  return drawOutcomeTiers(req.hand, req.dead.filter((d) => !req.hand.includes(d)), tierOf, spaceSize(req.game, 'post'), 3);
};
