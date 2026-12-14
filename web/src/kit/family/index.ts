// Kit sub-barrel `@kit/family` (SPEC §4.1). Created by WP0a; owned by WP4. Add lines for new files inside your own folders.
export * from './SnowReport.tsx';
export * from './TdSummary.tsx';
export * from './MwHeaderExtras.tsx';
// WP4 additions: helpers for the route that mounts TdSummary (row click → Strategy at the street's first node).
export { strategyStreetOf, tdStreetTitle, TD_EQUIVALENCE_NOTE } from './logic/tdSummary.ts';
export { blockerDefinition } from './logic/snow.ts';
