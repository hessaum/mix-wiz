// The one live practice session (SPEC §2.9.4 "S Study this spot … header ← back to session"): it survives a trip to
// Study and back for the same drill ref + seed. A finished (or failed) session is reused only when the user left it
// for Study; reopening the play URL, Run again and Retry start a fresh session. Owner: WP5.
import type { PracticeSession } from './engine/session.ts';

let live: { key: string; session: PracticeSession; studyTrip: boolean } | null = null;

/** The live session for `key` when it may be resumed, else null (a finished session is dropped). */
export function takeLive(key: string): PracticeSession | null {
  if (!live || live.key !== key) return null;
  const st = live.session.getSnapshot().status;
  if ((st === 'complete' || st === 'error') && !live.studyTrip) { dropLive(); return null; }
  return live.session;
}

export function setLive(key: string, session: PracticeSession): void {
  if (live && live.session !== session) live.session.dispose();
  live = { key, session, studyTrip: false };
}

/** Called right before navigating to Study from the session, so coming back resumes it (even when finished). */
export function markStudyTrip(): void { if (live) live.studyTrip = true; }

/** Forgets the live session (Run again, Retry, Sessions › Run again). */
export function dropLive(): void {
  live?.session.dispose();
  live = null;
}
