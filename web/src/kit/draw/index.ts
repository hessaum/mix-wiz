// Kit sub-barrel `@kit/draw` (SPEC §4.1). Created by WP0a; owned by WP4. Add lines for new files inside your own folders.
export * from './PublicDrawBanner.tsx';
export * from './OppDrawSelector.tsx';
export * from './DrawMakes.tsx';
export * from './CatchMap.tsx';
export * from './OppSensitivity.tsx';
export * from './KeptCores.tsx';
export * from './DrawLabDrawer.tsx';
export * from './DrawMatchupGrid.tsx';
// WP4 additions: the Detail › Hand composite, the Study Catch map container, the data source and shared parts.
export * from './DrawToolkit.tsx';
export * from './StudyCatchMap.tsx';
export { DrawSourceProvider, useDrawSource, useAsync, memoAsync, type DrawSource, type DrawOutcome, type Async } from './source.tsx';
export { Section, Note, Caption, SkeletonLines, AsyncFrame, partsCss } from './parts/index.tsx';
export { drawSituation, drawRounds, rewriteDrawToken, drawShort, drawLong, drawToken, countOfToken, isDrawNode, type DrawSituation, type DrawCount } from './logic/draws.ts';
export { pct, pct0, pctNum, signedBb, int } from './logic/format.ts';
// createFixtureDrawSource (./fixtureSource.ts) is gallery-only and deliberately not exported here, so it never ships in a
// production chunk; the draw fixtures import it by path.
