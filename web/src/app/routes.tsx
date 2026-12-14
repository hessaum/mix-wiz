// Lazy route registry (SPEC §1.5, D18): one chunk per area; hovering / focusing a nav item prefetches the code only.
// Each `src/routes/<area>/index.tsx` default-exports its page component and reads the route via `useRouter()`. Owner: WP0a.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { Route, RouteModule } from '@contracts';

export type Area = Route['area'];

const LOADERS: Record<Area, () => Promise<RouteModule>> = {
  home: () => import('../routes/home/index.tsx'),
  study: () => import('../routes/study/index.tsx'),
  reports: () => import('../routes/reports/index.tsx'),
  practice: () => import('../routes/practice/index.tsx'),
  review: () => import('../routes/review/index.tsx'),
  lab: () => import('../routes/lab/index.tsx'),
  hand: () => import('../routes/hand/index.tsx'),
  library: () => import('../routes/library/index.tsx'),
  settings: () => import('../routes/settings/index.tsx'),
};

export const ROUTE_COMPONENTS = Object.fromEntries(
  (Object.keys(LOADERS) as Area[]).map((a) => [a, lazy(LOADERS[a])]),
) as Record<Area, LazyExoticComponent<ComponentType>>;

const prefetched = new Set<Area>();
/** Code-only prefetch (never solution data). */
export function prefetchArea(a: Area): void {
  if (prefetched.has(a)) return;
  prefetched.add(a);
  LOADERS[a]().catch(() => prefetched.delete(a));
}

// History fixture (SPEC §7.3; `src/routes/review/fixtures/history.json`, authored by WP6). Loaded only by the shell's
// `fixture=history` + `freeze=1` seam (app/testHooks.ts). Globbed (lazy, its own chunk) so the build passes before the
// file exists and it never ships in a normal chunk path.
const HISTORY_FIXTURE = import.meta.glob<{ default: unknown }>('../routes/review/fixtures/history.json');

/** The parsed history fixture, or null when the file does not exist (yet). */
export function loadHistoryFixture(): Promise<unknown> {
  const load = Object.values(HISTORY_FIXTURE)[0];
  return load ? load().then((m) => m.default) : Promise.resolve(null);
}
