// The page-wide HistoryStore behind `useHistoryStore()` (SPEC §1.4, §4.3; rule 8: services via `@app` hooks). Owner: shell.
// Every HistoryStore method is async, so the shell hands out a facade that loads `data/history/store.ts` (and its
// IndexedDB backend) on first use, keeping it out of the entry chunk (§7.4). The facade delegates to the store
// module's one shared instance (`createHistoryStore()`), so it sees the same data as any direct user of that module.
import type { HistoryStore } from '../../contracts/practice.ts';

type HistoryModule = typeof import('../../data/history/store.ts');

let mod: Promise<HistoryModule> | null = null;

/** Loads the history store module once (shared by the facade, the prune toasts and the test hooks). */
export function loadHistoryModule(): Promise<HistoryModule> {
  mod ??= import('../../data/history/store.ts');
  return mod;
}

const store = (): Promise<HistoryStore> => loadHistoryModule().then((m) => m.createHistoryStore());

/** The one HistoryStore of the page. */
export const historyStore: HistoryStore = {
  available: () => store().then((s) => s.available()),
  putSession: (x) => store().then((s) => s.putSession(x)),
  putHand: (h) => store().then((s) => s.putHand(h)),
  listHands: (q) => store().then((s) => s.listHands(q)),
  deleteHands: (ids) => store().then((s) => s.deleteHands(ids)),
  setStarred: (id, v) => store().then((s) => s.setStarred(id, v)),
  getHand: (id) => store().then((s) => s.getHand(id)),
  listSessions: (limit) => store().then((s) => s.listSessions(limit)),
  exportAll: () => store().then((s) => s.exportAll()),
  importAll: (json) => store().then((s) => s.importAll(json)),
  count: () => store().then((s) => s.count()),
};
