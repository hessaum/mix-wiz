// Current Study context for the reading widgets that only receive the contract props (ClassMatrix, ClassTable,
// ActionsTable take `node` / `reach`, not the StudyCtx). Every reading component that does get the ctx (ViewMenu,
// DetailPanel, StrategyView, RangesTab, BreakdownTab) publishes it here, and the widgets pick it up when it describes the
// node they render (identity, else same node id and row count). One Study workspace exists at a time (same reasoning as
// hover.ts), so a module-level external store is enough and the route needs no provider.
// The Card Matrix toggle of the view bar (§2.3.7) lives in the URL: `w=c` (StudyQuery.mode 'c').
import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { NodeView, StudyCtx } from '@contracts';

let current: StudyCtx | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };

export function publishStudyCtx(ctx: StudyCtx | null): void {
  if (ctx === current) return;
  current = ctx;
  emit();
}

/** Publishes `ctx` before paint (layout effect) so siblings rendered in the same commit see it. */
export function usePublishStudyCtx(ctx: StudyCtx | null | undefined): void {
  useLayoutEffect(() => { if (ctx) publishStudyCtx(ctx); }, [ctx]);
}

export function sameNode(a: NodeView, b: NodeView): boolean {
  return a === b || (a.id === b.id && a.rows.length === b.rows.length && a.actions.length === b.actions.length);
}

/** The explicit ctx, else the published one when it is about `node`; null otherwise. */
export function useStudyCtxFor(node: NodeView, explicit?: StudyCtx | null): StudyCtx | null {
  const c = useSyncExternalStore(subscribe, () => current, () => null);
  if (explicit) return explicit;
  return c && sameNode(c.node, node) ? c : null;
}

/** Card Matrix is on (`w=c`). Rendering still checks the node / game supports it (`cardsOk`). */
export function cardMatrixOn(ctx: StudyCtx | null | undefined): boolean {
  return ctx?.q.mode === 'c';
}

/**
 * Next `w=` value for the Card matrix toggle: on → 'c'; off → the Matrix / Table mode that was in the URL before it was
 * turned on (`previous`), else null (prefs / viewport default).
 */
export function cardMatrixToggle(mode: StudyCtx['q']['mode'], previous: 'm' | 't' | null): StudyCtx['q']['mode'] {
  return mode === 'c' ? previous : 'c';
}
