// Worker RPC protocol (SPEC §4.6). Types by WP0a; WP0b owns the file afterwards (WP9 adds handlers).
import type { GameSlug } from '../../contracts/ids.ts';
import type { DiscardRank, EquityRequest } from '../../contracts/lab.ts';
import type { EquityPartResult, EquitySlot } from '../../domain/equityParts.ts';

export type Req =
  | { t: 'loadBin'; game: GameSlug; kind: 'pre' | 'post'; buf: ArrayBuffer }
  | { t: 'classify'; game: GameSlug; hands: Uint8Array /* 5n card ids */ }
  | { t: 'sampleClassHands'; game: GameSlug; kind: 'pre' | 'post'; row: number; n: number; seed: number; dead: number[] }
  | { t: 'classIndex'; game: GameSlug }
  | { t: 'cardMatrix'; game: GameSlug }
  | { t: 'keyRanks'; game: GameSlug; ranks: number[] }
  | { t: 'matchShare'; game: GameSlug; space: 'pre' | 'post'; pattern: string }
  | { t: 'blockers'; game: GameSlug; space: 'pre' | 'post'; oppReach: Float64Array; heroCards?: number[]; bySuit: boolean }
  | { t: 'drawOutcomes'; game: GameSlug; hand: number[]; dead: number[] }
  | { t: 'rankDiscards'; game: GameSlug; hand: number[]; dead: number[]; oppPost: Float64Array; share: number[][] }
  /** `slot`: one part of a split MC request (set by the client's fan-out, `call` callers leave it out). */
  | { t: 'equity'; req: EquityRequest; seed: number; budget: { maxMs: number; maxSamples: number }; slot?: EquitySlot }
  | { t: 'cancel'; id: number };

export interface ResMap {
  loadBin: { ok: true };
  classify: { pre: Uint8Array; post: Uint8Array };
  sampleClassHands: Uint8Array;
  classIndex: { done: true };
  cardMatrix: Float32Array;
  keyRanks: Float32Array;
  matchShare: Float32Array;
  blockers: Float64Array;
  drawOutcomes: { k: number; keep: number[]; tiers: Float64Array }[];
  rankDiscards: DiscardRank[];
  /** `part` is set only on the answers of a split part; `call` merges the parts and returns a result without it. */
  equity: EquityPartResult;
  cancel: { ok: true };
}
export type ReqType = Req['t'];
export type ReqOf<T extends ReqType> = Extract<Req, { t: T }>;
/** Streamed every ~100 ms by long jobs (equity). */
export type EquityProgress = EquityPartResult & { done: boolean; elapsedMs: number };

/** Progress payload per request type (only long jobs stream progress). */
export interface ProgressMap { equity: EquityProgress }
export type ProgressOf<T extends ReqType> = T extends keyof ProgressMap ? ProgressMap[T] : never;

/** What a handler gets besides its request: progress posting and cooperative cancellation. */
export interface HandlerCtx<T extends ReqType = ReqType> {
  /** Posts a `progress` envelope for this request (equity: every ~100 ms). */
  progress(p: ProgressOf<T>): void;
  /** True once a `cancel` for this request id arrived (long handlers check it between batches). */
  cancelled(): boolean;
}
/** A worker handler for one request type. Base handlers: WP0b (`handlers/base`); the rest: WP9 (`handlers/<t>`). */
export type Handler<T extends ReqType = ReqType> = (req: ReqOf<T>, ctx: HandlerCtx<T>) => ResMap[T] | Promise<ResMap[T]>;
/** Dispatch table merged by `compute.worker.ts`. */
export type HandlerTable = { [T in ReqType]?: Handler<T> };

/** Envelopes on the wire. */
export interface WorkerRequest { id: number; req: Req }
export type WorkerMessage =
  | { id: number; kind: 'result'; value: unknown }
  | { id: number; kind: 'progress'; value: unknown }
  | { id: number; kind: 'error'; error: string };
