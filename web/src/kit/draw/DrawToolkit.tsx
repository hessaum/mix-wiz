// Draw toolkit (SPEC §2.5; Detail › Hand at draw nodes): opponent-draw sensitivity, Catch map (exact hand, 1-card core),
// "What this draw makes", kept cores and the Draw Lab button. One composite so the Detail panel mounts a single
// component: <DrawToolkit ctx={ctx} rowKey={pinned or hovered class} hand={exact hand or null} onDrawLab={…} />.
// The `D` key belongs to Study alone ('study.drawlab', StudyPage): the toolkit registers no hotkey, so D opens the
// Draw Lab exactly once and no binding id is registered twice.
import { useState } from 'react';
import type { CardModel, DiscardRank, StudyCtx } from '@contracts';
import { Button } from '@ds';
import { DrawLabDrawer } from './DrawLabDrawer.tsx';
import { DrawMakes } from './DrawMakes.tsx';
import { KeptCores } from './KeptCores.tsx';
import { OppSensitivity } from './OppSensitivity.tsx';
import { StudyCatchMap } from './StudyCatchMap.tsx';
import { Caption, Section } from './parts/index.tsx';
import { cardId } from './logic/cards.ts';
import { countOfAction, isDrawNode } from './logic/draws.ts';
import { oppPostAfter } from './logic/studyDraw.ts';
import { useAsync, useDrawSource } from './source.tsx';
import s from './parts/parts.module.css';

export interface DrawToolkitProps {
  ctx: StudyCtx;
  /**
   * Opens the shell's Draw Lab drawer. When given (Study: the shell owns the drawer and its `D` binding,
   * 'study.drawlab'), the toolkit mounts no drawer; standalone mounts (gallery) omit it and get their own drawer,
   * opened by the button only (no hotkey).
   */
  onDrawLab?(): void;
  /** Selected class (pinned or hovered). */
  rowKey: string | null;
  /** Exact hand (10-char hand split into cards), when one is pinned. */
  hand: string[] | null;
  dead?: string[];
}

/** Whether the toolkit applies at this node (every action is a draw). */
export function isDrawToolkitNode(ctx: Pick<StudyCtx, 'node'>): boolean { return isDrawNode(ctx.node); }

export function DrawToolkit({ ctx, rowKey, hand, dead = [], onDrawLab }: DrawToolkitProps) {
  const source = useDrawSource();
  const game = ctx.sol.game;
  const [labOpen, setLabOpen] = useState(false);
  const [cum, setCum] = useState(false);
  const active = isDrawNode(ctx.node);
  const hasModel = game !== 'badugi';
  const cm = useAsync<CardModel>(active && hasModel && !ctx.adapter.cardModel ? `cm:${game}` : null, () => source.cardModel(game));
  const cardModel = ctx.adapter.cardModel ?? cm.data;
  const exact = !!hand && hand.length === 5 && game !== 'badugi';
  const ownLab = !onDrawLab;

  // Default kept core per k = the Draw Lab's best set (model equity vs the opponent's post reach after drawing k).
  const handIds = exact ? hand!.map(cardId) : [];
  const deadIds = dead.map(cardId);
  const prefer = useAsync(active && exact && cardModel ? `prefer:${game}:${hand!.join('')}:${dead.join('')}:${ctx.node.id}` : null, async () => {
    const out: Partial<Record<number, number[]>> = {};
    const cache = new Map<Float64Array, DiscardRank[]>();
    for (let k = 0; k <= 3; k++) {
      const opp = oppPostAfter(ctx.adapter, ctx.derive, ctx.path, ctx.node, k);
      if (!opp) continue;
      if (!cache.has(opp)) cache.set(opp, await source.rankDiscards(game, handIds, deadIds, opp, cardModel!.equity.share));
      const best = cache.get(opp)!.filter((r) => r.k === k).sort((a, b) => b.equity - a.equity)[0];
      if (best) out[k] = best.keep.map(cardId);
    }
    return out;
  });

  if (!active) return null;
  const ri = rowKey ? ctx.node.rows.findIndex((r) => r.key === rowKey) : -1;
  const row = ri >= 0 ? ctx.node.rows[ri] : null;
  const strat = ri >= 0 ? ctx.node.strategy[ri] ?? [] : [];
  let topK = -1;
  let topV = -1;
  ctx.node.actions.forEach((a, i) => { const k = countOfAction(a); if (k != null && (strat[i] ?? 0) > topV) { topV = strat[i] ?? 0; topK = k; } });

  return (
    <div data-test="draw-toolkit" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-6)' }}>
      <Section
        title="Draw toolkit"
        sub={row ? row.label : 'pick a class'}
        actions={(
          <Button size="sm" variant="secondary" icon="cards" kbd={ownLab ? undefined : 'D'} disabled={ownLab && !exact} disabledReason="Pick an exact hand first (H)" onClick={() => (onDrawLab ? onDrawLab() : setLabOpen(true))}>
            Draw Lab
          </Button>
        )}
      >
        {!row && <Caption>Hover or pin a class to see what each draw makes, how its Pat rate reacts to the opponent’s draw, and example kept cores.</Caption>}
      </Section>
      {row && <OppSensitivity adapter={ctx.adapter} path={ctx.path} rowKey={row.key} derive={ctx.derive} />}
      {exact && <StudyCatchMap ctx={ctx} hand={hand!} dead={dead} />}
      {row && row.space === 'pre' && hasModel && cardModel && (
        <DrawMakes
          game={game} rowKey={row.key} cardModel={cardModel} hand={exact ? hand : null} dead={dead}
          cumulative={cum} onCumulative={setCum} classes={ctx.adapter.rowsFor('pre').map((r) => r.key)} activeK={topK} preferKeep={prefer.data ?? null}
        />
      )}
      {row && hasModel && !cardModel && cm.status === 'error' && <Caption>No card model for this game: “What this draw makes” is unavailable.</Caption>}
      {row && row.space === 'pre' && <KeptCores game={game} rowKey={row.key} k={topK} label={row.label} />}
      {!hasModel && <div className={s.note}>Class-level only: no 4-card hand classifier or card model ships for Badugi.</div>}
      {exact && ownLab && <DrawLabDrawer game={game} hand={hand!} ctx={ctx} open={labOpen} onClose={() => setLabOpen(false)} dead={dead} />}
    </div>
  );
}
