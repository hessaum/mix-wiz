// Pinned exact hand (`h=`): class (pre space) or tier (post space) from a `.bin` single-byte lookup (§2.3.7, D24),
// plus the tier the hand would be if pat (post table) and its blocker tier.
import type { StudyCtx } from '@contracts';
import { blockerTierOf, colexOf, parseHand, preByteToClass } from './hand.ts';
import { useAsync, useReadSources } from './sources.tsx';
import { impTierRows } from './useReadModel.ts';

export interface PinnedHand {
  cards: string[] | null;
  status: 'none' | 'invalid' | 'unsupported' | 'loading' | 'ready' | 'error';
  error?: string;
  /** Row key of the hand at this node's space (class slug or m<k>). */
  rowKey: string | null;
  classKey: string | null;
  classLabel: string | null;
  tierLabel: string | null;
  blocker: { tier: number; ranks: string[] } | null;
}

export function usePinnedHand(ctx: StudyCtx): PinnedHand {
  const src = useReadSources();
  const game = ctx.sol.game;
  const cards = ctx.q.pinnedHand ? parseHand(ctx.q.pinnedHand, game === 'badugi' ? 4 : 5) : null;
  const idx = cards && cards.length === 5 ? colexOf(cards) : null;
  const unsupported = game === 'badugi';
  const key = cards && idx != null && !unsupported ? `${game}:${idx}` : null;
  const res = useAsync(key, async () => {
    const [pre, post] = await Promise.all([src.lookupByte(game, 'pre', idx as number), src.lookupByte(game, 'post', idx as number).catch(() => null)]);
    return { pre, post };
  });
  if (!ctx.q.pinnedHand) return { cards: null, status: 'none', rowKey: null, classKey: null, classLabel: null, tierLabel: null, blocker: null };
  if (!cards) return { cards: null, status: 'invalid', rowKey: null, classKey: null, classLabel: null, tierLabel: null, blocker: null };
  if (unsupported) return { cards, status: 'unsupported', rowKey: null, classKey: null, classLabel: null, tierLabel: null, blocker: null };
  const blocker = blockerTierOf(game, cards);
  const data = res.data;
  if (!data) return { cards, status: res.status === 'error' ? 'error' : 'loading', error: res.error, rowKey: null, classKey: null, classLabel: null, tierLabel: null, blocker };
  const preRows = ctx.adapter.rowsFor('pre');
  const postRows = impTierRows(ctx.adapter, game);
  const cls = preRows[preByteToClass(game, data.pre)] ?? null;
  const tier = data.post != null ? postRows[data.post] ?? null : null;
  const space = ctx.node.rows[0]?.space ?? 'pre';
  return {
    cards, status: 'ready', classKey: cls?.key ?? null, classLabel: cls?.label ?? null, tierLabel: tier?.label ?? null, blocker,
    rowKey: space === 'post' ? tier?.key ?? null : cls?.key ?? null,
  };
}
