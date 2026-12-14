// Worker-side hand tables shared by WP9's handlers (SPEC §4.6): the `.bin` pre/post tables (the ones WP0b's `loadBin`
// put into this worker, else fetched once per game and kind), JSON side files (card model, cash-100 RangeFile) and
// per-class card counts. Owner: WP9. Lives inside the `equity` handler folder; the sibling handlers import it.
import type { GameSlug } from '../../../../contracts/ids.ts';
import { CLASS_CATALOG } from '../../../../domain/classes.ts';
import { POST_LABELS } from '../../../../domain/postLabels.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from '../../../../domain/lookup.ts';
import { getTable } from '../base/tables.ts';

export const BIN_HAND_COUNT = 2598960;
export type Space = 'pre' | 'post';
type Loader = (file: string) => Promise<ArrayBuffer | null>;

function baseUrl(): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  const b = env?.BASE_URL ?? '/';
  return b.endsWith('/') ? b : `${b}/`;
}

async function fetchLoader(file: string): Promise<ArrayBuffer | null> {
  const res = await fetch(`${baseUrl()}ranges/${file}`);
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

let loader: Loader = fetchLoader;
const bins = new Map<string, Promise<Uint8Array | null>>();
const jsons = new Map<string, Promise<unknown>>();
const memo = new Map<string, unknown>();

/** Replaces the file loader (node tests read `public/ranges` from disk) and clears every cache. */
export function setWorkerFileLoader(fn: Loader | null): void {
  loader = fn ?? fetchLoader;
  bins.clear();
  jsons.clear();
  memo.clear();
}

/** Hands a table that is already in the worker (WP0b `loadBin`) to WP9's handlers. */
export function putWorkerBin(game: GameSlug, kind: Space, buf: Uint8Array): void {
  bins.set(`${game}:${kind}`, Promise.resolve(buf));
}

/** The raw `.bin` table (2,598,960 bytes, colex-indexed); null for Badugi (no 4-card table ships). */
export function workerBin(game: GameSlug, kind: Space): Promise<Uint8Array | null> {
  if (game === 'badugi') return Promise.resolve(null);
  const k = `${game}:${kind}`;
  // a table WP0b's `loadBin` already put into this worker is used as is (no second download)
  const shared = getTable(game, kind);
  if (shared && !bins.has(k)) bins.set(k, Promise.resolve(shared));
  let p = bins.get(k);
  if (!p) {
    p = loader(`${game}_humc_${kind}.bin`).then((b) => {
      if (!b) return null;
      if (b.byteLength !== BIN_HAND_COUNT) throw new Error(`${game}_humc_${kind}.bin: ${b.byteLength} bytes (expected ${BIN_HAND_COUNT})`);
      return new Uint8Array(b);
    });
    bins.set(k, p);
    p.catch(() => bins.delete(k));
  }
  return p;
}

/** A JSON file of `public/ranges` (null when missing). */
export function workerJson<T>(file: string): Promise<T | null> {
  let p = jsons.get(file) as Promise<T | null> | undefined;
  if (!p) {
    p = loader(file).then((b) => (b ? (JSON.parse(new TextDecoder().decode(b)) as T) : null));
    jsons.set(file, p);
    p.catch(() => jsons.delete(file));
  }
  return p;
}

const PREFIX: Record<GameSlug, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_', badugi: 'badugi_' };
export function gamePrefix(game: GameSlug): string { return PREFIX[game]; }

/** Rows of a space: pre = display classes (deuce: 13 refined buckets → 11), post = tiers. */
export function spaceSize(game: GameSlug, space: Space): number {
  return space === 'pre' ? CLASS_CATALOG[game].length : POST_LABELS[game]?.length ?? 10;
}
/** Row of a table byte in a space. */
export function rowOfByte(game: GameSlug, space: Space, byte: number): number {
  return space === 'pre' && game === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS[byte] ?? byte : byte;
}

/** Visits every 5-card hand in colex order: f(idx, a, b, c, d, e) with card ids a < b < c < d < e. */
export function eachHand5(f: (idx: number, a: number, b: number, c: number, d: number, e: number) => void): void {
  let idx = 0;
  for (let e = 4; e < 52; e++) for (let d = 3; d < e; d++) for (let c = 2; c < d; c++) for (let b = 1; b < c; b++) for (let a = 0; a < b; a++) f(idx++, a, b, c, d, e);
}

const BIN: number[][] = Array.from({ length: 53 }, (_, n) => Array.from({ length: 6 }, (_, k) => {
  if (k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}));
/** Colex index of a 5-card hand (any order). */
export function colexOf5(ids: ArrayLike<number>): number {
  const a = Array.from(ids).sort((x, y) => x - y);
  let t = 0;
  for (let i = 0; i < a.length; i++) t += BIN[a[i]][i + 1];
  return t;
}

/** Per row of a space: total hands and hands holding each card (row-major `row * 52 + card`). */
export async function rowCardCounts(game: GameSlug, space: Space): Promise<{ C: number; total: Float64Array; card: Float64Array }> {
  const key = `counts:${game}:${space}`;
  const hit = memo.get(key) as { C: number; total: Float64Array; card: Float64Array } | undefined;
  if (hit) return hit;
  const t = await workerBin(game, space);
  if (!t) throw new Error(`${game}: no ${space} hand table (Badugi has no 4-card table)`);
  const C = spaceSize(game, space);
  const total = new Float64Array(C);
  const card = new Float64Array(C * 52);
  eachHand5((idx, a, b, c, d, e) => {
    const k = rowOfByte(game, space, t[idx]);
    if (k >= C) return;
    total[k]++;
    const o = k * 52;
    card[o + a]++; card[o + b]++; card[o + c]++; card[o + d]++; card[o + e]++;
  });
  const res = { C, total, card };
  memo.set(key, res);
  return res;
}

/** Cached derived value (per worker). */
export function workerMemo<T>(key: string, f: () => T): T {
  if (memo.has(key)) return memo.get(key) as T;
  const v = f();
  memo.set(key, v);
  return v;
}

/** Yields to the worker's event loop (lets `cancel` messages in). */
export function yieldToEvents(): Promise<void> { return new Promise((r) => setTimeout(r, 0)); }
