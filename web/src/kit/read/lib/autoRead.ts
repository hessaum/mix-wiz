// Derived inputs of the Strategy widgets from a StudyCtx (SPEC §2.3.2, §2.3.4, §2.3.7): compare pair default, the active
// view's metric (equity / Improve %), Improve % target and caption, pinned exact-hand badge, Hide off-path / Show
// fallback, filter weights, EQR inputs. StrategyView uses it, and ClassMatrix / ClassTable use it on their own when the
// parent passes only the contract props (the Study route), so every view works with any parent.
import { useMemo } from 'react';
import type { StudyCtx, ViewMode } from '@contracts';
import { MTT_ANTE_BB } from '@domain';
import { impTargetLabel } from './equity.ts';
import { serializeFilter } from './filters.ts';
import { defaultCmpPair } from './model.ts';
import { LOWBALL_CARD_GAMES } from './cardGroups.ts';
import { usePinnedHand } from './usePinnedHand.ts';
import { usePassing, type Passing } from './usePassing.ts';
import { impTierRows, useReadModel, type ReadModel } from './useReadModel.ts';

export interface AutoReadProps {
  cmp: [string, string] | undefined;
  equity: (number | null)[] | null;
  impTarget: string | null;
  handBadge: { rowKey: string; cards: string[] } | null;
  hideOff: boolean;
  showFallback: boolean;
  equityTag: 'model' | 'research' | null;
  cmpThresholdBb: number;
  anteBb: number;
  drawOverlays: boolean;
  caption: string | undefined;
  /** Filter weights per row (null = no narrowing filter). */
  pass: number[] | null;
  passScaling: 'range' | 'full';
  /** Matrix footer: "Show fallback rows" (multiway / fallback rows present). */
  showFallbackToggle: boolean;
  onShowFallback(v: boolean): void;
}

export interface AutoRead { m: ReadModel; props: AutoReadProps; passing: Passing; cardsOk: boolean; view: ViewMode }

const EQ_VIEWS: ReadonlySet<ViewMode> = new Set<ViewMode>(['eq', 'seq', 'eqr', 'imp']);

export function useAutoRead(ctx: StudyCtx, viewIn?: ViewMode): AutoRead {
  const m = useReadModel(ctx);
  const hand = usePinnedHand(ctx);
  const { node, q } = ctx;
  const passing = usePassing(node, m.reach, m.filter, ctx.sol.game);
  const view = viewIn ?? q.view;
  const postRows = useMemo(() => impTierRows(ctx.adapter, ctx.sol.game), [ctx.adapter, ctx.sol.game]);

  const props = useMemo<AutoReadProps>(() => {
    const metric = view === 'imp' ? m.imp?.values ?? null : m.equity?.values ?? null;
    const unsupported = m.support[view] !== true ? m.support[view] as string : null;
    const failed = m.cardModel.status === 'error' || m.research.status === 'error';
    const loadingCaption = EQ_VIEWS.has(view) && !metric
      ? unsupported ?? (failed ? 'Equity data could not be loaded here: tiles show the strategy' : 'Loading equity data…')
      : null;
    const ti = m.imp?.target ? postRows.findIndex((r) => r.key === m.imp?.target) : -1;
    const impCaption = view === 'imp' && m.imp?.target && ti >= 0
      ? `Improve %: P(final tier ${impTargetLabel(ctx.sol.game, ti, postRows[ti].label)}) · model · no card removal`
      : null;
    const fallbackRows = node.rowStatus.some((x) => x === 'fallback');
    return {
      cmp: (q.cmp ?? defaultCmpPair(node, m.mix)) ?? undefined,
      equity: metric,
      impTarget: m.imp?.target ?? null,
      handBadge: hand.cards && hand.rowKey ? { rowKey: hand.rowKey, cards: hand.cards } : null,
      hideOff: m.hideOff,
      showFallback: !!m.filter.showFallback,
      equityTag: view === 'imp' ? 'model' : m.equity?.tag ?? null,
      cmpThresholdBb: m.cmpThresholdBb,
      anteBb: ctx.info.anteNote ? MTT_ANTE_BB : 0,
      drawOverlays: node.kind === 'draw' && node.rows.some((r) => r.kind === 'made'),
      caption: impCaption ?? loadingCaption ?? undefined,
      pass: passing.active ? passing.weights : null,
      passScaling: m.filter.scaling === 'full' ? 'full' : 'range',
      showFallbackToggle: fallbackRows, // only where this node has uniform-fallback rows (archie multiway `unvisited`)
      onShowFallback: (v: boolean) => ctx.setQuery({ filter: serializeFilter({ ...m.filter, showFallback: v || undefined }) }),
    };
  }, [view, m, postRows, ctx, node, q.cmp, hand.cards, hand.rowKey, passing]);

  const cardsOk = LOWBALL_CARD_GAMES.includes(ctx.sol.game) && node.rows[0]?.space === 'pre';
  return { m, props, passing, cardsOk, view };
}

/** Fills the props a parent left undefined (or null where null means "not given") with the derived ones. */
export function withAuto<P extends object>(given: P, auto: Partial<AutoReadProps>): P & AutoReadProps {
  const out: Record<string, unknown> = { ...auto };
  for (const [k, v] of Object.entries(given)) if (v !== undefined) out[k] = v;
  return out as P & AutoReadProps;
}
