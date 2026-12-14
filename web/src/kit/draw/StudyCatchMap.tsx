// Study container of the Catch map (SPEC §2.5.5): at a draw node with an exact hand pinned, for a 1-card kept core
// (default: the best 1-card set of the Draw Lab ranking; chips list the other 1-card cores) it computes each card's post
// tier (hand-table lookups), the solver mix of that tier at the hero's first post-draw decision and model equity vs
// the opponent's post reach, then renders <CatchMap/>.
import { useMemo, useState } from 'react';
import type { CardModel, StudyCtx } from '@contracts';
import { Chip } from '@ds';
import { CatchMap } from './CatchMap.tsx';
import { AsyncFrame, Caption } from './parts/index.tsx';
import { cardFromId, cardId, combinations, liveIds, sortForGame } from './logic/cards.ts';
import { buildCatchCells } from './logic/catchMap.ts';
import { expectedTier, outcomeHistogram } from './logic/drawMakes.ts';
import { coreLabel, keepFor } from './logic/keptCores.ts';
import { tierLabel } from './logic/labels.ts';
import { equityByTier, heroPostNode, oppPostAfter } from './logic/studyDraw.ts';
import { useAsync, useDrawSource } from './source.tsx';

export interface StudyCatchMapProps { ctx: StudyCtx; hand: string[]; dead?: string[] }

export function StudyCatchMap({ ctx, hand, dead = [] }: StudyCatchMapProps) {
  const source = useDrawSource();
  const game = ctx.sol.game;
  const handKey = `${game}:${hand.join('')}:${dead.join('')}`;
  const ids = hand.map(cardId);
  const deadIds = dead.map(cardId);

  const cm = useAsync<CardModel>(ctx.adapter.cardModel ? null : `cm:${game}`, () => source.cardModel(game));
  const cardModel = ctx.adapter.cardModel ?? cm.data;

  const hero = useMemo(() => heroPostNode(ctx.adapter, ctx.derive, ctx.path, ctx.node, 1), [ctx.adapter, ctx.derive, ctx.path, ctx.node]);
  // Equity basis = the Draw Lab's for a 1-card draw: the opponent's whole post-draw reach once both players drew (not
  // only the branch of their most likely post-draw action), so the same hand reads the same equity in both panels.
  const oppPost = useMemo(() => oppPostAfter(ctx.adapter, ctx.derive, ctx.path, ctx.node, 1), [ctx.adapter, ctx.derive, ctx.path, ctx.node]);
  const oppLabel = useMemo(() => {
    const seat = hero?.oppSeat;
    return ctx.info.reachBySeat.find((r) => r.seat === seat)?.label ?? ctx.info.drawHistory.find((h) => h.seat === seat)?.label ?? 'the opponent';
  }, [hero, ctx.info]);

  // Default core: Draw Lab ranking (model equity) → expected tier of the exact outcomes → lowball heuristic.
  const ranking = useAsync(cardModel && oppPost ? `rank1:${handKey}:${ctx.node.id}` : null,
    () => source.rankDiscards(game, ids, deadIds, oppPost!, cardModel!.equity.share));
  const outcomes = useAsync(ranking.status === 'error' ? `out:${handKey}` : null, () => source.drawOutcomes(game, ids, deadIds));
  const cores = useMemo(() => combinations(hand, 4).map((keep) => sortForGame(game, keep)), [hand, game]);
  const defaultCore = useMemo(() => {
    const k1 = ranking.data?.filter((r) => r.k === 1).sort((a, b) => b.equity - a.equity)[0];
    if (k1) return sortForGame(game, k1.keep);
    const o = outcomes.data?.filter((x) => x.k === 1)
      .map((x) => ({ keep: x.keep.map(cardFromId), e: expectedTier(outcomeHistogram(x.tiers, 32)) }))
      .sort((a, b) => a.e - b.e)[0];
    if (o) return sortForGame(game, o.keep);
    return sortForGame(game, keepFor(game, hand, 1));
  }, [ranking.data, outcomes.data, game, hand]);
  const [chosen, setChosen] = useState<string | null>(null);
  const keep = cores.find((c) => c.join('') === chosen) ?? defaultCore;
  const keepIds = keep.map(cardId);

  const tiers = useAsync(`tiers:${handKey}:${keep.join('')}`, async () => {
    const live = liveIds([...ids, ...deadIds]);
    const [now, ...each] = await source.postTiers(game, [ids, ...live.map((c) => [...keepIds, c])]);
    const byId = new Map<number, number>();
    live.forEach((c, i) => byId.set(c, each[i]));
    return { now, byId };
  });

  const eq = useMemo(() => (cardModel && oppPost ? equityByTier(oppPost, cardModel.equity.share) : null), [cardModel, oppPost]);
  const mixRows = hero && hero.offPath === 'on' ? hero.node : null;
  const labels = source.postLabels(game);

  return (
    <>
      <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-label="1-card kept core">
        {cores.map((c) => {
          const on = c.join('') === keep.join('');
          return (
            <Chip key={c.join('')} selected={on} onClick={() => setChosen(c.join(''))}>
              keep {coreLabel(game, c, 1)}{c.join('') === defaultCore.join('') ? ' ★' : ''}
            </Chip>
          );
        })}
      </div>
      <AsyncFrame res={tiers} rows={5} errorTitle="Catch map unavailable">
        {(t) => {
          const cells = buildCatchCells({
            game, hand, dead,
            tierOf: (id) => t.byId.get(id) ?? null,
            mixOf: (tier) => {
              if (!mixRows) return null;
              const ri = mixRows.rows.findIndex((r) => r.key === `m${tier}`);
              if (ri < 0 || mixRows.rowStatus[ri] === 'off' || mixRows.rowStatus[ri] === 'impossible') return null;
              return mixRows.strategy[ri] ?? null;
            },
            equityOf: (tier) => eq?.[tier] ?? null,
          });
          return (
            <CatchMap
              game={game} hand={hand} keep={keep} dead={dead} cells={cells}
              actions={mixRows ? mixRows.actions : null}
              equityBefore={t.now != null ? eq?.[t.now] ?? null : null}
              beforeLabel={t.now != null ? `if pat: ${tierLabel(game, t.now, { [game]: labels })}` : null}
              tag="exact outcome · model equity"
              mixCaption={hero ? `${hero.caption}${hero.offPath !== 'on' ? ' (off-path: mix not shown)' : ''}` : null}
              equityBasis={oppPost ? `${oppLabel}’s whole post-draw reach (same basis as the Draw Lab)` : null}
            />
          );
        }}
      </AsyncFrame>
      {!hero && <Caption>No post-draw decision follows this draw in this solution, so the mix column is empty.</Caption>}
    </>
  );
}
