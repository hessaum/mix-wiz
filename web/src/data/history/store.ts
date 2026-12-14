// HistoryStore (SPEC §1.4, §4.3): IndexedDB `mixwiz` v1 with an in-memory fallback. One shared instance per page,
// so the shell's `fixture=history` import, Practice and Review see the same data. LRU cap of 5,000 hands (oldest by
// `at` pruned; listeners get a warning first). Export format: `{ version: 1, exportedAt, sessions, hands }`;
// `importAll` also accepts a bare `HandRecord[]` or `{ hands }`. Owner: WP5.
import type { GameSlug } from '../../contracts/ids.ts';
import type { HandRecord, HistoryStore, SessionRecord } from '../../contracts/practice.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import { STORE_HANDS, STORE_SESSIONS, idbDone, idbReq, openHistoryDb } from './idb.ts';

export const HISTORY_HAND_CAP = 5000;
export const HISTORY_EXPORT_VERSION = 1;

export interface HistoryExport { version: number; exportedAt: number; sessions: SessionRecord[]; hands: HandRecord[] }
export type HistoryQuery = Parameters<HistoryStore['listHands']>[0];

// ───────────── change / warning listeners ─────────────
const changeSubs = new Set<() => void>();
const warnSubs = new Set<(msg: { pruned: number; cap: number }) => void>();
let version = 0;
function changed(): void { version++; changeSubs.forEach((cb) => cb()); }

/** Notifies after every write (for `useSyncExternalStore` consumers). */
export function subscribeHistory(cb: () => void): () => void { changeSubs.add(cb); return () => { changeSubs.delete(cb); }; }
export function historyVersion(): number { return version; }
/** Called before the LRU cap prunes the oldest hands (the UI shows a warning toast). */
const nearSubs = new Set<(msg: { count: number; cap: number }) => void>();
let nearWarned = false;
/** Fires once per page load when the stored hand count first reaches 98 % of the cap (before anything is pruned). */
export function onHistoryNearCap(cb: (msg: { count: number; cap: number }) => void): () => void { nearSubs.add(cb); return () => { nearSubs.delete(cb); }; }

export function onHistoryPrune(cb: (msg: { pruned: number; cap: number }) => void): () => void { warnSubs.add(cb); return () => { warnSubs.delete(cb); }; }

// ───────────── query helpers (shared by both backends) ─────────────
export function matchesQuery(h: HandRecord, q: HistoryQuery): boolean {
  if (q.from != null && h.at < q.from) return false;
  if (q.to != null && h.at > q.to) return false;
  if (q.game != null && h.sol.game !== q.game) return false;
  if (q.source != null && h.source !== q.source) return false;
  if (q.sessionId != null && h.sessionId !== q.sessionId) return false;
  if (q.starred != null && !!h.starred !== q.starred) return false;
  return true;
}
const byAtDesc = (a: HandRecord, b: HandRecord) => b.at - a.at || b.idx - a.idx;
const bySessionDesc = (a: SessionRecord, b: SessionRecord) => b.startedAt - a.startedAt;

function parseImport(json: string): { sessions: SessionRecord[]; hands: HandRecord[] } {
  const data = JSON.parse(json) as unknown;
  const isHand = (x: unknown): x is HandRecord => typeof x === 'object' && x != null && typeof (x as HandRecord).id === 'string' && Array.isArray((x as HandRecord).decisions) && typeof (x as HandRecord).sol === 'object';
  const isSession = (x: unknown): x is SessionRecord => typeof x === 'object' && x != null && typeof (x as SessionRecord).id === 'string' && typeof (x as SessionRecord).startedAt === 'number';
  if (Array.isArray(data)) return { sessions: [], hands: data.filter(isHand) };
  if (typeof data !== 'object' || data == null) throw new Error('Not a Mix Wiz history export');
  const o = data as { sessions?: unknown; hands?: unknown };
  return {
    sessions: Array.isArray(o.sessions) ? o.sessions.filter(isSession) : [],
    hands: Array.isArray(o.hands) ? o.hands.filter(isHand) : [],
  };
}

// ───────────── memory backend ─────────────
interface Backend {
  persistent: boolean;
  putSessions(s: SessionRecord[]): Promise<void>;
  putHands(h: HandRecord[]): Promise<void>;
  allHands(): Promise<HandRecord[]>;
  allSessions(): Promise<SessionRecord[]>;
  getHand(id: string): Promise<HandRecord | null>;
  deleteHands(ids: string[]): Promise<void>;
  countHands(): Promise<number>;
}

function memoryBackend(): Backend {
  const sessions = new Map<string, SessionRecord>();
  const hands = new Map<string, HandRecord>();
  return {
    persistent: false,
    async putSessions(list) { for (const s of list) sessions.set(s.id, s); },
    async putHands(list) { for (const h of list) hands.set(h.id, h); },
    async allHands() { return [...hands.values()]; },
    async allSessions() { return [...sessions.values()]; },
    async getHand(id) { return hands.get(id) ?? null; },
    async deleteHands(ids) { for (const id of ids) hands.delete(id); },
    async countHands() { return hands.size; },
  };
}

function idbBackend(db: IDBDatabase): Backend {
  const tx = (stores: string[], mode: IDBTransactionMode) => db.transaction(stores, mode);
  return {
    persistent: true,
    async putSessions(list) { const t = tx([STORE_SESSIONS], 'readwrite'); const st = t.objectStore(STORE_SESSIONS); for (const s of list) st.put(s); await idbDone(t); },
    async putHands(list) { const t = tx([STORE_HANDS], 'readwrite'); const st = t.objectStore(STORE_HANDS); for (const h of list) st.put(h); await idbDone(t); },
    async allHands() { return idbReq(tx([STORE_HANDS], 'readonly').objectStore(STORE_HANDS).getAll() as IDBRequest<HandRecord[]>); },
    async allSessions() { return idbReq(tx([STORE_SESSIONS], 'readonly').objectStore(STORE_SESSIONS).getAll() as IDBRequest<SessionRecord[]>); },
    async getHand(id) { return (await idbReq(tx([STORE_HANDS], 'readonly').objectStore(STORE_HANDS).get(id) as IDBRequest<HandRecord | undefined>)) ?? null; },
    async deleteHands(ids) { const t = tx([STORE_HANDS], 'readwrite'); const st = t.objectStore(STORE_HANDS); for (const id of ids) st.delete(id); await idbDone(t); },
    async countHands() { return idbReq(tx([STORE_HANDS], 'readonly').objectStore(STORE_HANDS).count()); },
  };
}

let backendP: Promise<Backend> | null = null;
function backend(): Promise<Backend> {
  backendP ??= openHistoryDb().then((db) => (db ? idbBackend(db) : memoryBackend())).catch(() => memoryBackend());
  return backendP;
}

/** Writes are serialized so prune / import / put never interleave. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function pruneIfNeeded(b: Backend, cap: number): Promise<void> {
  const n = await b.countHands();
  if (!nearWarned && n >= Math.floor(cap * 0.98) && n <= cap) {
    nearWarned = true;
    nearSubs.forEach((cb) => cb({ count: n, cap }));
  }
  if (n <= cap) return;
  const unstarred = (await b.allHands()).filter((h) => !h.starred).sort((a, z) => a.at - z.at);
  const drop = unstarred.slice(0, n - cap);
  if (drop.length === 0) return;
  warnSubs.forEach((cb) => cb({ pruned: drop.length, cap }));
  await b.deleteHands(drop.map((h) => h.id));
}

function makeStore(cap: number): HistoryStore {
  return {
    available: async () => (await backend()).persistent,
    putSession: (s) => serial(async () => { await (await backend()).putSessions([s]); changed(); }),
    putHand: (h) => serial(async () => { const b = await backend(); await b.putHands([h]); await pruneIfNeeded(b, cap); changed(); }),
    listHands: async (q) => {
      const all = (await (await backend()).allHands()).filter((h) => matchesQuery(h, q)).sort(byAtDesc);
      return q.limit != null ? all.slice(0, q.limit) : all;
    },
    deleteHands: (ids) => serial(async () => { await (await backend()).deleteHands(ids); changed(); }),
    setStarred: (id, v) => serial(async () => {
      const b = await backend();
      const h = await b.getHand(id);
      if (!h) return;
      await b.putHands([{ ...h, starred: v }]);
      changed();
    }),
    getHand: async (id) => (await backend()).getHand(id),
    listSessions: async (limit) => {
      const all = (await (await backend()).allSessions()).sort(bySessionDesc);
      return limit != null ? all.slice(0, limit) : all;
    },
    exportAll: async () => {
      const b = await backend();
      const out: HistoryExport = { version: HISTORY_EXPORT_VERSION, exportedAt: Date.now(), sessions: (await b.allSessions()).sort(bySessionDesc), hands: (await b.allHands()).sort(byAtDesc) };
      return JSON.stringify(out);
    },
    importAll: (json) => serial(async () => {
      const { sessions, hands } = parseImport(json);
      const b = await backend();
      if (sessions.length) await b.putSessions(sessions);
      if (hands.length) await b.putHands(hands);
      await pruneIfNeeded(b, cap);
      changed();
      return sessions.length + hands.length;
    }),
    count: async () => (await backend()).countHands(),
  };
}

let shared: HistoryStore | null = null;

/** The page-wide HistoryStore (IndexedDB, or memory when IndexedDB is unavailable). */
export function createHistoryStore(): HistoryStore {
  shared ??= makeStore(HISTORY_HAND_CAP);
  return shared;
}

/** Test helper: a store over a fresh memory backend with its own cap (never touches IndexedDB). */
export function createMemoryHistoryStoreForTests(cap = HISTORY_HAND_CAP): HistoryStore {
  const mem = memoryBackend();
  const prev = backendP;
  backendP = Promise.resolve(mem);
  const s = makeStore(cap);
  void prev;
  return s;
}

/** Hands of a game (convenience for stats pages). */
/**
 * A cheap identity of a loaded solution file, written as `HandRecord.fileHash` by every hand source (Practice, the
 * Review wizard / paste) and compared by Review for the "Solution updated since this hand" notice:
 * `<file>#<FNV-1a of "file|rootId|id=value,…" in base 36>`. Certificates change on every re-solve, so the hash does too.
 */
export function solutionHash(a: Pick<TreeAdapter, 'file' | 'rootId' | 'certificates'>): string {
  const cert = a.certificates.map((c) => `${c.id}=${c.value}`).join(',');
  let h = 2166136261;
  const s = `${a.file}|${a.rootId}|${cert}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${a.file}#${(h >>> 0).toString(36)}`;
}

export function handsOfGame(list: HandRecord[], game: GameSlug | null): HandRecord[] { return game ? list.filter((h) => h.sol.game === game) : list; }
