// Typed worker client (SPEC §4.6): one module worker for table work plus a pool of min(4, hardwareConcurrency − 1) for
// Monte Carlo equity. Frozen names: `call(req, {signal, onProgress})` and its alias `callWorker`. Owner: WP0b.
// Abort → a `cancel` message to the worker that runs the job, and the promise rejects with an AbortError.
// Equity fan-out (SPEC §2.8 / §4.6): one `equity` call is sent as EQUITY_PARTS parts to the least
// busy pool slots (so it occupies up to 4 slots). An MC run splits `budget.maxSamples` between the parts, each seeded
// with `hashSeed(seed, 'equity-part', index, count)`; the parts stream additive accumulators that are summed (wins,
// ties, samples, Σx, Σx², tiers, Compare / Best-discard sums) and finished once, so the SE is pooled over every sample.
// Progress is the merge of the latest report of each part. The part count does not depend on the pool size, so a seed
// gives the same numbers on every device. Exact, tier-model, eqDist and Next-draw runs are not splittable and run whole
// (with the request seed) in one slot: `equityFanOut` decides from the request whether to send one part, every part, or
// part 0 first (all exact hands: the rest follow only when part 0 reports a Monte Carlo share), so no slot loads the
// tables just to skip.
import type { EquityProgress, ProgressOf, ReqOf, ReqType, ResMap, WorkerMessage } from './protocol.ts';
import { EQUITY_PARTS, equityFanOut, mergeEquityParts, type EquityPartResult, type EquitySlot } from '../../domain/equityParts.ts';

export interface CallOpts<T extends ReqType = ReqType> { signal?: AbortSignal; onProgress?(p: ProgressOf<T>): void }

interface Pending { resolve(v: unknown): void; reject(e: unknown): void; onProgress?(p: unknown): void; worker: Slot }
interface Slot { w: Worker; busy: number }

let nextId = 1;
const pending = new Map<number, Pending>();
let mainSlot: Slot | null = null;
const pool: Slot[] = [];

function spawn(): Slot {
  const w = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
  const slot: Slot = { w, busy: 0 };
  w.onmessage = (e: MessageEvent<WorkerMessage>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if (m.kind === 'progress') { p.onProgress?.(m.value); return; }
    pending.delete(m.id);
    p.worker.busy = Math.max(0, p.worker.busy - 1);
    if (m.kind === 'result') p.resolve(m.value);
    else p.reject(new Error(m.error));
  };
  w.onerror = (e) => {
    for (const [id, p] of pending) if (p.worker === slot) { pending.delete(id); p.reject(new Error(e.message || 'Worker error')); }
    slot.busy = 0;
  };
  return slot;
}

function poolSize(): number {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(4, hc - 1));
}

function pick(t: ReqType): Slot {
  if (t !== 'equity') return (mainSlot ??= spawn());
  if (pool.length < poolSize() && pool.every((s) => s.busy > 0)) pool.push(spawn()); // grows on demand; never empty after this
  return pool.reduce((a, b) => (b.busy < a.busy ? b : a));
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

function transferOf(req: { t: ReqType } & Record<string, unknown>): Transferable[] {
  if (req.t === 'loadBin' && req.buf instanceof ArrayBuffer) return [req.buf];
  return [];
}

export function call<T extends ReqType>(req: ReqOf<T>, opts?: CallOpts<T>): Promise<ResMap[T]> {
  if (typeof Worker === 'undefined') return Promise.reject(new Error('Web workers are unavailable'));
  if (opts?.signal?.aborted) return Promise.reject(abortError());
  if (req.t === 'equity' && !(req as ReqOf<'equity'>).slot) return callEquity(req as ReqOf<'equity'>, opts as CallOpts<'equity'>) as Promise<ResMap[T]>;
  return callOne(req, opts, pick(req.t));
}

function callOne<T extends ReqType>(req: ReqOf<T>, opts: CallOpts<T> | undefined, slot: Slot): Promise<ResMap[T]> {
  const signal = opts?.signal;
  if (signal?.aborted) return Promise.reject(abortError());
  const id = nextId++;
  return new Promise<ResMap[T]>((resolve, reject) => {
    const onAbort = () => {
      if (!pending.has(id)) return;
      pending.delete(id);
      slot.busy = Math.max(0, slot.busy - 1);
      slot.w.postMessage({ id: nextId++, req: { t: 'cancel', id } });
      reject(abortError());
    };
    pending.set(id, {
      resolve: (v) => { signal?.removeEventListener('abort', onAbort); resolve(v as ResMap[T]); },
      reject: (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      onProgress: opts?.onProgress as ((p: unknown) => void) | undefined,
      worker: slot,
    });
    slot.busy++;
    signal?.addEventListener('abort', onAbort, { once: true });
    slot.w.postMessage({ id, req }, transferOf(req as unknown as { t: ReqType } & Record<string, unknown>));
  });
}

/** One equity request as EQUITY_PARTS parts on the pool; resolves to the merged result (see the header). */
function callEquity(req: ReqOf<'equity'>, opts: CallOpts<'equity'> | undefined): Promise<ResMap['equity']> {
  const count = EQUITY_PARTS;
  const plan = equityFanOut(req.req);
  const outer = opts?.signal;
  const inner = new AbortController();
  const onAbort = () => inner.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  const latest: (EquityPartResult | null)[] = new Array<EquityPartResult | null>(count).fill(null);
  const runs: Promise<EquityPartResult>[] = [];
  let fail: (e: unknown) => void = () => {};
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  failed.catch(() => {}); // observed through the race below
  let elapsedMs = 0;
  let restSent = false;
  const sendRest = () => {
    if (restSent || inner.signal.aborted) return;
    restSent = true;
    for (let index = 1; index < count; index++) send(index, { index, count });
  };
  const progressOf = (i: number) => (p: EquityProgress) => {
    if (inner.signal.aborted) return;
    if (!p.part) { opts?.onProgress?.(p); return; } // an unsplit run streams as is
    if (p.part.kind !== 'part') return;
    if (i === 0 && plan === 'probe') sendRest(); // part 0 runs its Monte Carlo share: the other parts follow
    const { done, elapsedMs: ms, ...res } = p;
    void done;
    latest[i] = res;
    elapsedMs = Math.max(elapsedMs, ms);
    opts?.onProgress?.({ ...mergeEquityParts(latest.filter((r): r is EquityPartResult => r != null)), done: false, elapsedMs });
  };
  // parts go to the least busy slots one after another (callOne marks a slot busy at once, so they spread)
  function send(index: number, slot: EquitySlot | null): Promise<EquityPartResult> {
    const r = callOne(slot ? { ...req, slot } : req, { signal: inner.signal, onProgress: progressOf(index) }, pick('equity'))
      .then((x) => { latest[index] = x; return x; }); // a finished part counts with its final sums in later progress
    r.catch(fail); // the first failure cancels the other parts
    runs[index] = r;
    return r;
  }
  const first = send(0, plan === 'whole' ? null : { index: 0, count });
  if (plan === 'split') sendRest();
  const all = first.then((r0) => {
    if (plan === 'probe' && r0.part?.kind === 'part') sendRest(); // finished before its first progress report
    return Promise.all(runs);
  });
  return Promise.race([failed, all]).then(
    (rs) => { outer?.removeEventListener('abort', onAbort); return mergeEquityParts(rs); },
    (e: unknown) => {
      outer?.removeEventListener('abort', onAbort);
      inner.abort();
      throw outer?.aborted ? abortError() : e;
    },
  );
}

/** Alias of `call` (kept so either name works). */
export const callWorker = call;

/** Terminates every worker (tests, Settings › Data › Clear). Pending calls reject. */
export function terminateWorkers(): void {
  for (const s of [mainSlot, ...pool]) s?.w.terminate();
  for (const [, p] of pending) p.reject(abortError());
  pending.clear();
  mainSlot = null;
  pool.length = 0;
}
