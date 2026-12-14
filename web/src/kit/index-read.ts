// Kit sub-barrel `@kit/read` (SPEC §4.1). Created by WP0a; owned by WP3. Add lines for new files inside your own folders.
export * from './ClassMatrix/index.tsx';
export * from './ClassTable/index.tsx';
export * from './ActionsTable/index.tsx';
export * from './DetailPanel/index.tsx';
export * from './FilterPanel/index.tsx';
export * from './BlockersTab/index.tsx';
export * from './ViewMenu/index.tsx';
export * from './RangesTab/index.tsx';
export * from './StrengthProfile/index.tsx';
export * from './BreakdownTab/index.tsx';
export * from './CardMatrix/index.tsx';
export * from './ExampleHands/index.tsx';
export * from './CompositionDrawer/index.tsx';
export * from './read/StrategyView.tsx';
export * from './read/hotkeys.ts';
export { useReadModel, opponentSeat, reachOf, type ReadModel, type OppReach } from './read/lib/useReadModel.ts';
export { setReadHover, getReadHover, useReadHover } from './read/lib/hover.ts';
export { usePinnedHand, type PinnedHand } from './read/lib/usePinnedHand.ts';
export { ReadSourcesProvider, useReadSources, DATA_SOURCES as READ_DATA_SOURCES, type ReadSources } from './read/lib/sources.tsx';
export { parseFilter, serializeFilter, isNarrowing, hideOffDefault, effectiveHideOff, passWeights, type ReadFilter } from './read/lib/filters.ts';
export {
  viewSupport, cycleView, defaultCmpPair, nextGrouping, GROUPING_ORDER, GROUPING_LABEL, VIEW_ORDER, VIEW_LABEL, VIEW_HINT,
  labRangeString, mixOf, actionEvOf, nodeEvOf, rowEvFacts, verdictText, breakdownOf, snowBreakOf, groupActions, fmtEv, fmtPct, fmtCombos,
} from './read/lib/model.ts';
