// `.bin` hand tables (SPEC §4.3): one byte per colex-ranked 5-card hand (2,598,960 bytes) — pre class / post tier.
// `lookupByte` tries a single-byte Range request (accepted only as a 206 with exactly 1 byte); otherwise it loads the whole
// table (`ensureTable`), keeps a main-thread copy in the `bin` LRU (cap 4) and transfers a copy to the compute worker.
// When the server ignores Range (a 200 with the whole body), that body is streamed into the table rather than fetched
// again. Both calls take `{ onProgress, signal }` (BinLoadOpts): progress follows the whole-table download (the §2.6
// "Range unsupported" state); concurrent callers share one request, and a caller's abort only ends its own wait.
// The tables are valid only for abstraction_version 2: before a table (or one of its bytes) is used, the game manifest's
// `abstraction_version` (else the card model's) is compared with BIN_ABSTRACTION_VERSION; a mismatch rejects with
// BinVersionError (a MissingFileError, so card-exact features degrade as for a missing table instead of misclassifying).
// Owner: WP0b.
import type { GameSlug } from '../contracts/ids.ts';
import { tier } from './cache.ts';
import { MissingFileError, NetworkError, fileNames, isAbortError, loadCardModel, loadGameManifest, rangesUrl } from './loaders.ts';
import { call } from './workers/client.ts';

/** The `.bin` tables are valid only for abstraction_version 2. */
export const BIN_ABSTRACTION_VERSION = 2;
export const BIN_BYTES = 2598960;

/** A hand table built for another abstraction than the client's (treated as missing). */
export class BinVersionError extends MissingFileError {
  found: number;
  constructor(file: string, found: number) {
    super(file);
    this.name = 'BinVersionError';
    this.found = found;
    this.message = `Hand table built for another abstraction (${file}: v${found}, expected v${BIN_ABSTRACTION_VERSION})`;
  }
}

const versionChecks = new Map<GameSlug, Promise<number | null>>();
/**
 * The game's abstraction version: the game manifest's `abstraction_version`, else the card model's; null when neither
 * states one (then the table is used as is). Memoized per game; both files are small and cached by the loaders.
 */
export function abstractionVersionOf(game: GameSlug): Promise<number | null> {
  let p = versionChecks.get(game);
  if (!p) {
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    p = loadGameManifest(game).then((m) => num((m.data as { abstraction_version?: unknown }).abstraction_version), () => null)
      .then((v) => v ?? loadCardModel(game).then((cm) => num((cm.data as { abstraction_version?: unknown }).abstraction_version), () => null));
    versionChecks.set(game, p);
    p.catch(() => versionChecks.delete(game));
  }
  return p;
}

/** Rejects with BinVersionError when the game's abstraction differs from the tables' (§4.3). */
export async function assertBinVersion(game: GameSlug, kind: 'pre' | 'post'): Promise<void> {
  const v = await abstractionVersionOf(game);
  if (v != null && v !== BIN_ABSTRACTION_VERSION) throw new BinVersionError(fileNames.bin(game, kind), v);
}

/** Tests only: forget the memoized version checks and byte lookups. */
export function resetBinsForTests(): void { versionChecks.clear(); byteMemo.clear(); byteJobs.clear(); tableJobs.clear(); rangeOk.clear(); tables().clear(); inWorker.clear(); }

const tables = () => tier<Uint8Array>('bin');
const inWorker = new Set<string>();
/** Range support learned per file: true after a 206 of one byte, false after a server answered a Range request with a full body. */
const rangeOk = new Map<string, boolean>();

/** Options of `ensureTable` / `lookupByte`. */
export interface BinLoadOpts {
  /**
   * Download progress 0…1 of the whole 2.6 MB table, reported only while it streams (the Range-unsupported fallback, §2.6):
   * 0 when the body starts, then per chunk, 1 when it is complete. Not called for single-byte Range answers or cache hits.
   */
  onProgress?(f: number): void;
  /**
   * Aborts this caller's wait (rejects with an AbortError). The shared download stops only when every caller waiting
   * for it has aborted (after a macrotask, so a caller that comes straight back rejoins it); callers without a signal
   * keep it alive.
   */
  signal?: AbortSignal;
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

/**
 * One in-flight job shared by every caller that asks for the same thing: progress is broadcast to each caller's listener
 * (a late joiner first gets the last value), each caller can abort its own wait, and the job's own signal aborts once the
 * last waiting caller has left and none joined within a macrotask (`onIdle` then forgets the job, so a new caller starts afresh).
 */
class SharedJob<T> {
  readonly promise: Promise<T>;
  private readonly ctl = new AbortController();
  private readonly listeners = new Set<(f: number) => void>();
  private users = 0;
  private last: number | null = null;
  private readonly onIdle: () => void;

  constructor(run: (signal: AbortSignal, progress: (f: number) => void) => Promise<T>, onIdle: () => void) {
    this.onIdle = onIdle;
    this.promise = run(this.ctl.signal, (f) => {
      this.last = f;
      for (const l of [...this.listeners]) { try { l(f); } catch { /* a listener's bug must not break the download */ } }
    });
    this.promise.catch(() => { /* every caller handles its own copy; this keeps an abandoned job quiet */ });
  }

  /**
   * Stops the job once it has had no caller for a macrotask: a caller that leaves and comes straight back (React
   * StrictMode's effect → cleanup → effect, a re-render that restarts its lookups) rejoins the same request.
   */
  private idleSoon(): void {
    setTimeout(() => {
      if (this.users > 0 || this.ctl.signal.aborted) return;
      this.onIdle();
      this.ctl.abort();
    }, 0);
  }

  join(opts?: BinLoadOpts): Promise<T> {
    const signal = opts?.signal;
    if (signal?.aborted) return Promise.reject(abortError());
    const listener = opts?.onProgress;
    this.users++;
    if (listener) {
      this.listeners.add(listener);
      if (this.last != null) listener(this.last);
    }
    return new Promise<T>((resolve, reject) => {
      let left = false;
      const leave = () => {
        if (left) return false;
        left = true;
        if (listener) this.listeners.delete(listener);
        signal?.removeEventListener('abort', onAbort);
        this.users--;
        return true;
      };
      const onAbort = () => {
        if (!leave()) return;
        if (this.users === 0) this.idleSoon();
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.promise.then((v) => { if (leave()) resolve(v); }, (e: unknown) => { if (leave()) reject(e); });
    });
  }
}

/** Races `fetch` against `signal` without tying the response body to it (a body may be handed on to the shared table job). */
function fetchUnbound(url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Response> {
  const p = fetch(url, init);
  if (!signal) return p;
  if (signal.aborted) {
    p.then((r) => r.body?.cancel(), () => undefined).catch(() => undefined);
    return Promise.reject(abortError());
  }
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => {
      p.then((r) => r.body?.cancel(), () => undefined).catch(() => undefined);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    p.then((r) => { signal.removeEventListener('abort', onAbort); if (signal.aborted) return; resolve(r); },
      (e: unknown) => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

/** Reads a whole-table body with progress; a body that is not exactly BIN_BYTES long is a missing file (SPA fallback, truncated). */
async function readTable(res: Response, file: string, signal: AbortSignal, progress: (f: number) => void): Promise<Uint8Array> {
  if (signal.aborted) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw abortError();
  }
  const declared = Number(res.headers.get('content-length'));
  const encoded = (res.headers.get('content-encoding') ?? 'identity') !== 'identity';
  if (declared > 0 && !encoded && declared !== BIN_BYTES) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw new MissingFileError(file);
  }
  progress(0);
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength !== BIN_BYTES) throw new MissingFileError(file);
    progress(1);
    return buf;
  }
  const reader = res.body.getReader();
  const onAbort = () => { reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const out = new Uint8Array(BIN_BYTES);
    let off = 0;
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch (e) {
        if (signal.aborted || isAbortError(e)) throw abortError();
        throw new NetworkError(file, typeof navigator !== 'undefined' && navigator.onLine === false, e);
      }
      if (signal.aborted) throw abortError();
      if (chunk.done) break;
      const v = chunk.value;
      if (off + v.byteLength > BIN_BYTES) { reader.cancel().catch(() => undefined); throw new MissingFileError(file); }
      out.set(v, off);
      off += v.byteLength;
      progress(Math.min(0.999, off / BIN_BYTES));
    }
    if (off !== BIN_BYTES) throw new MissingFileError(file);
    progress(1);
    return out;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Fetches the whole table (or reads `initial`, a full-body answer to a Range request) and checks its length. */
async function fetchTable(game: GameSlug, kind: 'pre' | 'post', signal: AbortSignal, progress: (f: number) => void, initial?: Response): Promise<Uint8Array> {
  const file = fileNames.bin(game, kind);
  if (initial) {
    try { return await readTable(initial, file, signal, progress); } catch (e) {
      // the handed-over body broke for a reason of its own (not this job's abort): fetch afresh below
      if (signal.aborted || e instanceof MissingFileError) throw e;
    }
  }
  let res: Response;
  try { res = await fetch(rangesUrl(file), { signal }); } catch (e) {
    if (isAbortError(e)) throw e;
    throw new NetworkError(file, typeof navigator !== 'undefined' && navigator.onLine === false, e);
  }
  if (res.status === 404 || res.status === 410) throw new MissingFileError(file);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${file}`);
  return readTable(res, file, signal, progress);
}

/** Main-thread copy of a loaded table, or null. */
export function tableIfLoaded(game: GameSlug, kind: 'pre' | 'post'): Uint8Array | null {
  return tables().get(`${game}:${kind}`) ?? null;
}

/**
 * How the server answered this table's single-byte Range requests so far: true (206 with one byte), false (it ignored
 * Range, so the whole table was or is being downloaded), null (not asked yet).
 */
export function binRangeSupport(game: GameSlug, kind: 'pre' | 'post'): boolean | null {
  return rangeOk.get(fileNames.bin(game, kind)) ?? null;
}

/**
 * Fetches a table once (checks the length and the abstraction version), caches it, and transfers a copy to the compute
 * worker. `onProgress` follows the download; `signal` aborts this caller's wait (see BinLoadOpts).
 */
export function ensureTable(game: GameSlug, kind: 'pre' | 'post', opts?: BinLoadOpts): Promise<void> {
  return loadTable(game, kind, opts).then(() => undefined);
}

const tableJobs = new Map<string, SharedJob<Uint8Array>>();

function loadTable(game: GameSlug, kind: 'pre' | 'post', opts?: BinLoadOpts, initial?: Response): Promise<Uint8Array> {
  const key = `${game}:${kind}`;
  const hit = tables().get(key);
  if (hit) {
    if (initial) initial.body?.cancel().catch(() => undefined);
    return sendToWorker(key, game, kind, hit).then(() => hit);
  }
  if (opts?.signal?.aborted) {
    if (initial) initial.body?.cancel().catch(() => undefined);
    return Promise.reject(abortError());
  }
  let job = tableJobs.get(key);
  if (job) {
    if (initial) initial.body?.cancel().catch(() => undefined);
  } else {
    const forget = () => { if (tableJobs.get(key) === job) tableJobs.delete(key); };
    job = new SharedJob<Uint8Array>(async (signal, progress) => {
      const [buf] = await Promise.all([fetchTable(game, kind, signal, progress, initial), assertBinVersion(game, kind)]);
      tables().set(key, buf);
      await sendToWorker(key, game, kind, buf);
      return buf;
    }, forget);
    const j = job;
    j.promise.then(forget, forget);
    tableJobs.set(key, j);
  }
  return job.join(opts);
}

async function sendToWorker(key: string, game: GameSlug, kind: 'pre' | 'post', buf: Uint8Array): Promise<void> {
  if (inWorker.has(key) || typeof Worker === 'undefined') return;
  const copy = buf.slice().buffer;
  try {
    await call({ t: 'loadBin', game, kind, buf: copy });
    inWorker.add(key);
  } catch { /* worker unavailable: main-thread lookups still work */ }
}

/** Forgets which tables the worker holds (after a worker restart). */
export function resetWorkerTables(): void { inWorker.clear(); }

/** Resolved bytes (small LRU) and in-flight lookups, keyed `${file}:${idx}`: concurrent and repeated lookups share one request. */
const BYTE_MEMO_CAP = 256;
const byteMemo = new Map<string, number>();
const byteJobs = new Map<string, SharedJob<number>>();

/**
 * One byte of a table: Range request first, whole table as the fallback. De-duplicated per (file, index); the §4.3
 * abstraction-version guard applies. `onProgress` reports the whole-table fallback's download (the §2.6 "Range
 * unsupported" state); `signal` aborts this caller's wait (see BinLoadOpts).
 */
export function lookupByte(game: GameSlug, kind: 'pre' | 'post', idx: number, opts?: BinLoadOpts): Promise<number> {
  if (!(idx >= 0 && idx < BIN_BYTES && Number.isInteger(idx))) return Promise.reject(new RangeError(`hand index out of range: ${idx}`));
  const local = tableIfLoaded(game, kind);
  if (local) return Promise.resolve(local[idx]);
  const key = `${fileNames.bin(game, kind)}:${idx}`;
  const hit = byteMemo.get(key);
  if (hit != null) {
    byteMemo.delete(key);
    byteMemo.set(key, hit);
    return Promise.resolve(hit);
  }
  if (opts?.signal?.aborted) return Promise.reject(abortError());
  let job = byteJobs.get(key);
  if (!job) {
    const forget = () => { if (byteJobs.get(key) === job) byteJobs.delete(key); };
    job = new SharedJob<number>(async (signal, progress) => {
      const [b] = await Promise.all([fetchByte(game, kind, idx, signal, progress), assertBinVersion(game, kind)]);
      byteMemo.set(key, b);
      if (byteMemo.size > BYTE_MEMO_CAP) byteMemo.delete(byteMemo.keys().next().value as string);
      return b;
    }, forget);
    const j = job;
    j.promise.then(forget, forget);
    byteJobs.set(key, j);
  }
  return job.join(opts);
}

async function fetchByte(game: GameSlug, kind: 'pre' | 'post', idx: number, signal: AbortSignal, progress: (f: number) => void): Promise<number> {
  const file = fileNames.bin(game, kind);
  const tableOpts: BinLoadOpts = { signal, onProgress: progress };
  if (rangeOk.get(file) !== false) {
    let res: Response | null = null;
    try {
      res = await fetchUnbound(rangesUrl(file), { headers: { Range: `bytes=${idx}-${idx}` } }, signal);
    } catch (e) {
      if (isAbortError(e)) throw e;
      /* network error on the Range request: the whole table below gets the last word */
    }
    if (res) {
      if (res.status === 404 || res.status === 410) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new MissingFileError(file);
      }
      if (res.status === 206) {
        const b = new Uint8Array(await res.arrayBuffer());
        if (b.byteLength === 1) { rangeOk.set(file, true); return b[0]; }
        rangeOk.set(file, false);
      } else if (res.status === 200) {
        // the server ignored Range and is sending the whole table: stream this body instead of asking again
        rangeOk.set(file, false);
        const t = await loadTable(game, kind, tableOpts, res);
        return t[idx];
      } else {
        try { await res.body?.cancel(); } catch { /* ignore */ }
      }
    }
  }
  const t = await loadTable(game, kind, tableOpts);
  return t[idx];
}
