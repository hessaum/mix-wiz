// Legacy hashes (SPEC §1.3.5, D7): parsed forever, mapped deterministically (game deuce, cash-100, 6-max), never using
// localStorage memory. The matcher runs on the hash with its `?…` query stripped, BEFORE the canonical parser.
// Pure module. Owner: WP0a.
import type { Route, StudyQuery } from '../../contracts/route.ts';
import type { SolutionId } from '../../contracts/ids.ts';

export const LEGACY_RE = /^#\/(hu|multiway|sixmax|snow|triple)(?:\/([a-z]+))?(?:\/([a-z]+))?\/?$/;
/** First segments that are legacy-only (never canonical areas). */
export const LEGACY_SEGMENTS = ['hu', 'multiway', 'sixmax', 'snow', 'triple'] as const;

export function defaultStudyQuery(over: Partial<StudyQuery> = {}): StudyQuery {
  return { line: [], tab: 'strategy', view: 's', mode: null, scale: null, ...over };
}

const study = (sol: SolutionId, q: Partial<StudyQuery> = {}): Route => ({ area: 'study', sol, q: defaultStudyQuery(q) });
const HU_PRE: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' };
const HU_FULL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };
const MW6: SolutionId = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 };
const RC: SolutionId = { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 };
const TD: SolutionId = { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 };

function huRow(sub: string | undefined, third: string | undefined): Route {
  if (sub === 'draws' && !third) return study(HU_PRE, { line: ['r', 'c'] });
  if (sub === 'equity' && !third) return { area: 'lab', page: 'classeq', params: { g: 'deuce' } };
  if (sub === 'trainer' && third === 'full') return study(HU_FULL);
  if (sub === 'trainer' && !third) return { area: 'practice', page: 'play', drill: 'preset:hu-preflop' };
  // '', 'strategy' and every unknown sub-path → the base row
  return study(HU_PRE);
}

function tripleRow(sub: string | undefined, third: string | undefined): Route {
  if (sub === 'walk' && !third) return study(TD, { tab: 'strategy' });
  // touches no HU state (old parseHash bug fixed, gotcha 3)
  if (sub === 'trainer' && !third) return { area: 'practice', page: 'play', drill: 'preset:td-deuce' };
  return study(TD, { tab: 'summary' });
}

/**
 * Maps a legacy hash (query already stripped) to its canonical route, or null when it is not legacy.
 * `#/hu/<unknown>[/…]` → as `#/hu`; `#/triple/<unknown>[/…]` → as `#/triple`; `#/multiway/<x>` etc. → as the bare segment.
 */
export function matchLegacy(pathHash: string): Route | null {
  const m = LEGACY_RE.exec(pathHash);
  let seg: string | undefined;
  let sub: string | undefined;
  let third: string | undefined;
  if (m) {
    [, seg, sub, third] = m;
  } else {
    // deeper or non-[a-z] sub-paths of a legacy segment still land on that segment's base row
    const first = /^#\/([a-z]+)(?:[/?]|$)/.exec(pathHash)?.[1];
    if (!first || !(LEGACY_SEGMENTS as readonly string[]).includes(first)) return null;
    seg = first;
    sub = '\0unknown';
  }
  switch (seg) {
    case 'hu': return huRow(sub, third);
    case 'multiway':
    case 'sixmax': return study(MW6);
    case 'snow': return study(RC, { tab: 'snow' });
    case 'triple': return tripleRow(sub, third);
    default: return null;
  }
}
