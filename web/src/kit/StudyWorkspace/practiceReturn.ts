// Study › "← Back to session" (SPEC §2.9.4: Practice opens Study in the same tab with `from=practice`). Every Study
// history entry shown since Practice is stamped with its depth in `history.state` (1 = the first Study entry after the
// Practice page; the router's replaceState keeps the state, its pushState starts a fresh one), so Back jumps straight
// to the Practice entry with `history.go(-depth)` whatever lines were walked in between, and browser Back / Forward
// inside Study keep the count right. The first Study entry gets depth 1 only when Practice navigated to it in this
// page (router entry `from: 'practice'`); otherwise (a pasted link, a new tab) it is depth 0, nothing of ours behind
// it, and Back then reopens the session from its `ps` ref (or Practice home) instead of leaving the app with
// `history.go(-1)`. Pure (no DOM import); StudyPage passes `window.history`. Owner: WP2.

export const DEPTH_KEY = 'mixwizStudyDepth';

/** The slice of `window.history` this module needs. */
export interface HistoryLike {
  readonly state: unknown;
  readonly length: number;
  replaceState(data: unknown, unused: string): void;
}

/** Depth of the last stamped entry seen while `from=practice` was on (null = not in a trip from Practice). */
let lastDepth: number | null = null;

export function depthOf(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null;
  const d = (state as Record<string, unknown>)[DEPTH_KEY];
  return typeof d === 'number' && Number.isInteger(d) && d >= 0 ? d : null;
}

/**
 * Called whenever Study shows a route. Returns the depth of the current history entry behind the Practice page, or
 * null when the route did not come from Practice (which also ends the trip). `enteredFromPractice`: Practice navigated
 * to this route in this page (same tab), so the entry right behind it is the Practice page.
 */
export function trackPracticeReturn(fromPractice: boolean, h: HistoryLike, enteredFromPractice = false): number | null {
  if (!fromPractice) { lastDepth = null; return null; }
  let d = depthOf(h.state);
  if (d == null) {
    // a new entry: right after Practice when it navigated here (else a cold open, nothing of ours behind it), or one
    // deeper than the last one (a cold trip stays at 0: there is still no Practice entry behind it)
    if (lastDepth == null || enteredFromPractice) d = enteredFromPractice && h.length > 1 ? 1 : 0;
    else d = lastDepth === 0 ? 0 : lastDepth + 1;
    const prev = h.state && typeof h.state === 'object' ? (h.state as Record<string, unknown>) : {};
    try { h.replaceState({ ...prev, [DEPTH_KEY]: d }, ''); } catch { /* state not writable: keep the in-memory count */ }
  }
  lastDepth = d;
  return d;
}

/** Test hook: forget the trip. */
export function resetPracticeReturn(): void { lastDepth = null; }
