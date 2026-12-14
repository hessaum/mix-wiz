// Test seams of SPEC §7.3, owned by the shell so no package needs a window global or a cross-route import. Owner: WP0a.
//
// - `window.__mixwizImport(data)` (only under freeze=1 / WebDriver): imports a history JSON (object or string) through
//   `createHistoryStore().importAll()` (the store module is loaded on demand, outside the entry chunk). Used by `scripts/e2e/shot.mjs --idb-fixture`. This is the one sanctioned window
//   global (named by §7.3); packages must not add others.
// - `fixture=history` with freeze=1: before the outlet renders ANY route, the shell imports
//   `src/routes/review/fixtures/history.json` once per page load (dynamic import via routes.tsx). Review and Practice
//   (stats) therefore see the fixture in the HistoryStore on their first query and need no fixture code themselves.
import { useEffect, useState } from 'react';
import { historyStore } from './api/history.ts';
import { loadHistoryFixture } from './routes.tsx';

/** Imports a history export (parsed object or JSON string); resolves to the number of imported records. */
export function mixwizImport(data: unknown): Promise<number> {
  try {
    const json = typeof data === 'string' ? data : JSON.stringify(data);
    return historyStore.importAll(json);
  } catch (e) {
    return Promise.reject(e);
  }
}

declare global {
  interface Window { __mixwizImport?: (data: unknown) => Promise<number> }
}

/** Installs `window.__mixwizImport` when frozen (no-op otherwise). */
export function installTestHooks(frozen: boolean): void {
  if (frozen && typeof window !== 'undefined') window.__mixwizImport = mixwizImport;
}

let fixturePromise: Promise<void> | null = null;
let fixtureDone = false;

/** Imports the history fixture once per page load. Failures (missing file, store not implemented yet) only warn. */
export function importHistoryFixture(): Promise<void> {
  fixturePromise ??= loadHistoryFixture()
    .then(async (data) => {
      if (data == null) { console.warn('fixture=history: src/routes/review/fixtures/history.json is not present'); return; }
      await mixwizImport(data);
    })
    .catch((e: unknown) => { console.warn('fixture=history: import failed:', e); })
    .finally(() => { fixtureDone = true; });
  return fixturePromise;
}

/** True when the outlet may render: no fixture requested, or the fixture import has finished. */
export function useHistoryFixtureReady(want: boolean): boolean {
  const [done, setDone] = useState(() => !want || fixtureDone);
  useEffect(() => {
    if (!want || done) return;
    let alive = true;
    importHistoryFixture().finally(() => { if (alive) setDone(true); });
    return () => { alive = false; };
  }, [want, done]);
  return !want || done;
}
