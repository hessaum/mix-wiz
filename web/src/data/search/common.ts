// Shared helpers of the omnibox providers (SPEC §2.1). Pure module (relative `.ts` imports). Owner: WP0b.
import type { SolutionId } from '../../contracts/ids.ts';
import type { Route, StudyQuery } from '../../contracts/route.ts';

/** Default Study query (built here because `defaultStudyQuery` lives in app/). */
export function studyQuery(over: Partial<StudyQuery> = {}): StudyQuery {
  return { line: [], tab: 'strategy', view: 's', mode: null, scale: null, ...over };
}

/** The current route with Study query fields replaced (only for Study routes). */
export function withStudyQuery(route: Route, over: Partial<StudyQuery>): Route | null {
  if (route.area !== 'study') return null;
  return { area: 'study', sol: route.sol, q: { ...route.q, ...over } };
}

export function studyRoute(sol: SolutionId, over: Partial<StudyQuery> = {}): Route {
  return { area: 'study', sol, q: studyQuery(over) };
}

/** Lower-case alphanumerics only ("1→7" → "17", "Pat 8" → "pat8"). */
export const norm = (s: string) => s.toLowerCase().replace(/→|->/g, '').replace(/[^a-z0-9]/g, '');
