// The compute worker entry (SPEC §4.6). WP0b owns this file (handler table, cancel) and implements `handlers/base`;
// WP9 implements `handlers/{equity,drawOutcomes,rankDiscards,cardMatrix,keyRanks,matchShare,blockers}`,
// which are already registered below, so WP9 only replaces bodies inside its own folders.
import type { Handler, HandlerCtx, HandlerTable, Req, WorkerMessage, WorkerRequest } from './protocol.ts';
import { baseHandlers } from './handlers/base/index.ts';
import { equityHandler } from './handlers/equity/index.ts';
import { drawOutcomesHandler } from './handlers/drawOutcomes/index.ts';
import { rankDiscardsHandler } from './handlers/rankDiscards/index.ts';
import { cardMatrixHandler } from './handlers/cardMatrix/index.ts';
import { keyRanksHandler } from './handlers/keyRanks/index.ts';
import { matchShareHandler } from './handlers/matchShare/index.ts';
import { blockersHandler } from './handlers/blockers/index.ts';

const wp9Handlers: HandlerTable = {
  equity: equityHandler,
  drawOutcomes: drawOutcomesHandler,
  rankDiscards: rankDiscardsHandler,
  cardMatrix: cardMatrixHandler,
  keyRanks: keyRanksHandler,
  matchShare: matchShareHandler,
  blockers: blockersHandler,
};
const handlers: HandlerTable = { ...wp9Handlers, ...baseHandlers };

/** Ids of jobs still running; a cancel is recorded only for those (a late cancel of a finished job is a no-op, no leak). */
const running = new Set<number>();
const cancelled = new Set<number>();
const scope = self as unknown as { onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null; postMessage(m: WorkerMessage): void };
scope.onmessage = (e) => {
  const { id, req } = e.data;
  if (req.t === 'cancel') { if (running.has(req.id)) cancelled.add(req.id); scope.postMessage({ id, kind: 'result', value: { ok: true } }); return; }
  const h = handlers[req.t] as Handler | undefined;
  if (!h) { scope.postMessage({ id, kind: 'error', error: `NotImplemented: ${req.t}` }); return; }
  const ctx: HandlerCtx = {
    progress: (value) => scope.postMessage({ id, kind: 'progress', value }),
    cancelled: () => cancelled.has(id),
  };
  running.add(id);
  Promise.resolve()
    .then(() => (h as (r: Req, c: HandlerCtx) => unknown)(req, ctx))
    .then((value) => { if (!cancelled.has(id)) scope.postMessage({ id, kind: 'result', value }); })
    .catch((err: unknown) => scope.postMessage({ id, kind: 'error', error: String(err) }))
    .finally(() => { running.delete(id); cancelled.delete(id); });
};
