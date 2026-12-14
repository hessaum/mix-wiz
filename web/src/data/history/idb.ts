// IndexedDB `mixwiz` v1 (SPEC §1.4): `sessions` (keyPath id) and `hands` (keyPath id; indexes sessionId, at, game).
// A tiny promise wrapper; `openHistoryDb()` resolves null when IndexedDB is unavailable (private mode, node tests),
// and the store falls back to memory. Owner: WP5.
export const IDB_NAME = 'mixwiz';
export const IDB_VERSION = 1;
export const STORE_SESSIONS = 'sessions';
export const STORE_HANDS = 'hands';

let opening: Promise<IDBDatabase | null> | null = null;

export function openHistoryDb(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(IDB_NAME, IDB_VERSION); } catch { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_HANDS)) {
        const hands = db.createObjectStore(STORE_HANDS, { keyPath: 'id' });
        hands.createIndex('sessionId', 'sessionId', { unique: false });
        hands.createIndex('at', 'at', { unique: false });
        hands.createIndex('game', 'sol.game', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); opening = null; };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return opening;
}

/** Wraps an IDBRequest. */
export function idbReq<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

/** Resolves when a transaction completes. */
export function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}
