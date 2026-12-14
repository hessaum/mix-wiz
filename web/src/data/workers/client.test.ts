// Worker client equity fan-out (client.ts): one `call` occupies up to 4 pool slots as 4 parts,
// merges their progress and results, is deterministic for a fixed seed, and an abort cancels every part. Runs in node
// with an in-process fake Worker that dispatches to the real equity handler (tables read from public/ranges).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EquityRequest } from '../../contracts/lab.ts';
import type { EquityProgress, HandlerCtx, Req, WorkerMessage, WorkerRequest } from './protocol.ts';
import { setWorkerFileLoader } from './handlers/equity/tables.ts';
import { equityHandler } from './handlers/equity/index.ts';
import { EQUITY_PARTS, equitySkipResult, mergeEquityParts, type EquityPartResult } from '../../domain/equityParts.ts';
import { createEquityRun } from '../../domain/equity.ts';
import { equityEnvFor } from './handlers/equity/env.ts';
import { call, terminateWorkers } from './client.ts';

const RANGES = fileURLToPath(new URL('../../../public/ranges/', import.meta.url));
const ok = existsSync(`${RANGES}deuce_humc_pre.bin`);
setWorkerFileLoader(async (f) => {
  const p = `${RANGES}${f}`;
  if (!existsSync(p)) return null;
  const b = readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
});

/** Requests seen by every fake worker (to check the fan-out), and the number of workers spawned. */
const seen: { worker: number; req: Req }[] = [];
let spawned = 0;
class FakeWorker {
  onmessage: ((e: MessageEvent<WorkerMessage>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  private readonly n = spawned++;
  private readonly cancelled = new Set<number>();
  private dead = false;
  postMessage(m: WorkerRequest): void {
    const { id, req } = m;
    seen.push({ worker: this.n, req });
    const send = (msg: WorkerMessage) => setTimeout(() => { if (!this.dead) this.onmessage?.({ data: msg } as MessageEvent<WorkerMessage>); }, 0);
    if (req.t === 'cancel') { this.cancelled.add(req.id); send({ id, kind: 'result', value: { ok: true } }); return; }
    if (req.t !== 'equity') { send({ id, kind: 'error', error: `NotImplemented: ${req.t}` }); return; }
    const ctx: HandlerCtx<'equity'> = { progress: (value) => send({ id, kind: 'progress', value }), cancelled: () => this.cancelled.has(id) };
    void Promise.resolve().then(() => equityHandler(req, ctx)).then(
      (value) => { if (!this.cancelled.has(id)) send({ id, kind: 'result', value }); },
      (err: unknown) => send({ id, kind: 'error', error: String(err) }),
    );
  }
  terminate(): void { this.dead = true; }
}
(globalThis as unknown as { Worker: unknown }).Worker = FakeWorker;

const H = (s: string) => s.match(/../g) as string[];
const REQ: EquityRequest = {
  game: 'deuce', drawsRemaining: 1, dead: [], method: 'mc', questions: ['equity', 'tiers'], budget: 50000,
  players: [{ kind: 'hand', cards: H('7s5d4c3h9s'), policy: { kind: 'fixed', k: 1 } }, { kind: 'classes', classes: [{ key: 'pat8', weight: 1 }, { key: 'draw1_7', weight: 1 }], policy: null }],
};
const BUDGET = { maxMs: 60_000, maxSamples: 40_000 };

test('one equity call runs as 4 parts on the pool and returns the merged result, identical for a fixed seed', { skip: !ok }, async () => {
  terminateWorkers();
  seen.length = 0;
  spawned = 0;
  const progress: EquityProgress[] = [];
  const r1 = await call({ t: 'equity', req: REQ, seed: 21, budget: BUDGET }, { onProgress: (p) => progress.push(p) });
  const parts = seen.filter((s) => s.req.t === 'equity').map((s) => s.req as Extract<Req, { t: 'equity' }>);
  assert.deepEqual(parts.map((p) => p.slot), [0, 1, 2, 3].map((index) => ({ index, count: EQUITY_PARTS })));
  const pool = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  assert.equal(new Set(seen.map((s) => s.worker)).size, pool);
  assert.equal(r1.samples, BUDGET.maxSamples);
  assert.equal(r1.part, undefined);
  for (const p of progress) { assert.equal(p.done, false); assert.equal(p.part, undefined); }
  // same seed → the same merged numbers (and the same as merging the parts run directly)
  const r2 = await call({ t: 'equity', req: REQ, seed: 21, budget: BUDGET });
  assert.deepEqual(r2, r1);
  const env = await equityEnvFor(REQ);
  const direct: EquityPartResult[] = [];
  for (let index = 0; index < EQUITY_PARTS; index++) {
    const run = createEquityRun(REQ, 21, BUDGET, env, { index, count: EQUITY_PARTS });
    if (run.role === 'skip') { direct.push(equitySkipResult()); continue; }
    for (;;) { const r = run.step(1000); if (r.done) { const { done, ...res } = r; void done; direct.push(res); break; } }
  }
  assert.deepEqual(r1, mergeEquityParts(direct));
  terminateWorkers();
});

test('an unsplittable request (eqDist) streams and returns part 0 unchanged', { skip: !ok }, async () => {
  terminateWorkers();
  seen.length = 0;
  const req: EquityRequest = { ...REQ, questions: ['equity', 'eqDist'] };
  const r = await call({ t: 'equity', req, seed: 4, budget: { maxMs: 60_000, maxSamples: 20_000 } });
  assert.equal(r.samples, 20_000);
  assert.ok(r.eqDist);
  assert.equal(r.part, undefined);
  assert.equal(seen.filter((s) => s.req.t === 'equity').length, 1, 'only one slot is used');
  terminateWorkers();
});

test('an exact request runs whole in one slot; no skip parts are sent (they would only load the tables)', { skip: !ok }, async () => {
  terminateWorkers();
  seen.length = 0;
  const req: EquityRequest = { ...REQ, method: 'auto', players: [{ kind: 'hand', cards: H('7s5d4c3h9s'), policy: null }, { kind: 'hand', cards: H('8s6d4h3c2d'), policy: null }] };
  const r = await call({ t: 'equity', req, seed: 1, budget: BUDGET });
  assert.equal(r.method, 'exact');
  assert.equal(r.part, undefined);
  assert.equal(seen.filter((s) => s.req.t === 'equity').length, 1);
  terminateWorkers();
});

test('all exact hands but an MC plan: part 0 goes first and the other parts follow its first report', { skip: !ok }, async () => {
  terminateWorkers();
  seen.length = 0;
  // maxEquity is not a deterministic policy, so the exact plan fails and the run is Monte Carlo
  const req: EquityRequest = { ...REQ, method: 'auto', players: [{ kind: 'hand', cards: H('7s5d4c3h9s'), policy: { kind: 'maxEquity' } }, { kind: 'hand', cards: H('8s6d4h3c2d'), policy: null }] };
  const r = await call({ t: 'equity', req, seed: 3, budget: BUDGET });
  assert.equal(r.method, 'mc');
  assert.equal(r.samples, BUDGET.maxSamples);
  const parts = seen.filter((s) => s.req.t === 'equity').map((s) => (s.req as Extract<Req, { t: 'equity' }>).slot);
  assert.deepEqual(parts, [0, 1, 2, 3].map((index) => ({ index, count: EQUITY_PARTS })));
  const env = await equityEnvFor(req);
  const direct: EquityPartResult[] = [];
  for (let index = 0; index < EQUITY_PARTS; index++) {
    const run = createEquityRun(req, 3, BUDGET, env, { index, count: EQUITY_PARTS });
    for (;;) { const x = run.step(1000); if (x.done) { const { done, ...res } = x; void done; direct.push(res); break; } }
  }
  assert.deepEqual(r, mergeEquityParts(direct));
  terminateWorkers();
});

test('aborting an equity call cancels every part and rejects with AbortError', { skip: !ok }, async () => {
  terminateWorkers();
  seen.length = 0;
  const c = new AbortController();
  const p = call({ t: 'equity', req: REQ, seed: 2, budget: { maxMs: 60_000, maxSamples: 1_000_000 } }, { signal: c.signal });
  c.abort(); // the parts are posted; none has answered yet
  await assert.rejects(p, (e: Error) => e.name === 'AbortError');
  const cancels = seen.filter((s) => s.req.t === 'cancel');
  assert.equal(cancels.length, EQUITY_PARTS);
  terminateWorkers();
});

test('progress of a split run is the merge of the parts reported so far', { skip: !ok }, async () => {
  terminateWorkers();
  const req: EquityRequest = { ...REQ, questions: ['equity', 'bestDiscard'], comparePolicy: { player: 0, policy: { kind: 'pat' } } };
  const progress: EquityProgress[] = [];
  const r = await call({ t: 'equity', req, seed: 8, budget: { maxMs: 60_000, maxSamples: 200_000 } }, { onProgress: (p) => progress.push(p) });
  for (const p of progress) {
    assert.equal(p.done, false);
    assert.equal(p.part, undefined);
    assert.ok(p.samples > 0 && p.samples <= r.samples);
    assert.ok(Math.abs(p.players[0].equity + p.players[1].equity - 1) < 1e-9);
  }
  assert.ok(r.bestDiscard && r.compare);
  terminateWorkers();
});
