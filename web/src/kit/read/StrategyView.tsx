// Strategy tab body (WP3 composite, exported by `@kit/read`): view bar + Class Matrix / Class Table / Card Matrix with
// every derived input (reach, equity, Improve %, EQR, compare pair, diff baseline, filters, pinned hand badge) and the
// composition drawer (`E`). The Study route can mount this directly; the parts stay usable on their own.
import { useMemo, useState } from 'react';
import type { ClassLayout, StudyCtx } from '@contracts';
import { classLayoutFor } from '@domain';
import { ClassMatrix } from '../ClassMatrix/index.tsx';
import { ClassTable, type ClassTableGroupBy } from '../ClassTable/index.tsx';
import { CardMatrix } from '../CardMatrix/index.tsx';
import { CompositionDrawer } from '../CompositionDrawer/index.tsx';
import { ViewMenu, useMatrixMode, useScale } from '../ViewMenu/index.tsx';
import { useAutoRead } from './lib/autoRead.ts';
import { setReadHover, useReadHover } from './lib/hover.ts';
import { cardMatrixOn, usePublishStudyCtx } from './lib/studyCtx.ts';
import s from './StrategyView.module.css';

export interface StrategyViewProps {
  ctx: StudyCtx;
  /** Layout override (defaults to domain/classLayout for the node's row space). */
  layout?: ClassLayout;
  /** Hide the view bar (when the workspace renders ViewMenu itself). */
  hideViewBar?: boolean;
  /** Controlled composition drawer (`E`); internal state otherwise. */
  expanded?: string | null;
  onExpand?(rowKey: string | null): void;
}

export function layoutForNode(ctx: StudyCtx): ClassLayout {
  const space = ctx.node.rows[0]?.space ?? 'pre';
  const keys = ctx.node.rows.map((r) => r.key);
  try {
    return classLayoutFor(ctx.sol.game, space, keys);
  } catch {
    return { rows: keys.length, cols: 1, cells: keys, kind: 'ladder' };
  }
}

export function StrategyView({ ctx, layout: layoutIn, hideViewBar, expanded: expIn, onExpand }: StrategyViewProps) {
  usePublishStudyCtx(ctx);
  const auto = useAutoRead(ctx);
  const { m } = auto;
  const mode = useMatrixMode(ctx);
  const { scale } = useScale(ctx);
  const hovered = useReadHover();
  const [expLocal, setExpLocal] = useState<string | null>(null);
  const expanded = expIn !== undefined ? expIn : expLocal;
  const setExpanded = (k: string | null) => (onExpand ? onExpand(k) : setExpLocal(k));
  const cards = cardMatrixOn(ctx);
  const [groupBy, setGroupBy] = useState<ClassTableGroupBy>('class');
  const layout = useMemo(() => layoutIn ?? layoutForNode(ctx), [layoutIn, ctx]);
  const { node, q } = ctx;
  const view = m.support[q.view] === true ? q.view : 's';
  const pin = (k: string | null) => ctx.setQuery({ pinnedRow: k ?? undefined });
  const a = auto.props;
  const common = {
    node, reach: m.reach, view, impTarget: a.impTarget, actionFilter: q.actionFilter, cmp: a.cmp,
    diffBase: m.diffBase, evUnit: m.evUnit, potBb: node.potBb, equity: a.equity, pinned: q.pinnedRow, hovered: hovered ?? undefined,
    handBadge: a.handBadge, hideOff: a.hideOff, showFallback: a.showFallback, offPath: ctx.info.offPath, pass: a.pass, passScaling: a.passScaling,
    onHover: setReadHover, onPin: pin, onExpand: (k: string) => setExpanded(k), standalone: true,
  };

  return (
    <div className={s.wrap}>
      {!hideViewBar && (
        <div className={s.bar}>
          <ViewMenu ctx={ctx} value={view} onChange={(v) => ctx.setQuery({ view: v })} support={m.support} />
        </div>
      )}
      {cards && auto.cardsOk ? (
        <CardMatrix ctx={ctx} onPinHand={(cs) => ctx.setQuery({ pinnedHand: cs.join('') })} />
      ) : mode === 't' ? (
        <ClassTable
          {...common}
          priors={ctx.adapter.priors()}
          game={ctx.sol.game}
          groupBy={groupBy}
          onGroupBy={setGroupBy}
          equityTag={a.equityTag}
          anteBb={a.anteBb}
          sizeUnit={m.sizeUnit}
          showFallbackToggle={a.showFallbackToggle}
          onShowFallback={a.onShowFallback}
        />
      ) : (
        <ClassMatrix
          {...common}
          layout={layout}
          scale={scale}
          anteBb={a.anteBb}
          equityTag={a.equityTag}
          cmpThresholdBb={a.cmpThresholdBb}
          drawOverlays={a.drawOverlays}
          caption={a.caption}
          showFallbackToggle={a.showFallbackToggle}
          onShowFallback={a.onShowFallback}
        />
      )}
      <CompositionDrawer ctx={ctx} rowKey={expanded ?? ''} open={!!expanded} onClose={() => setExpanded(null)} />
    </div>
  );
}
