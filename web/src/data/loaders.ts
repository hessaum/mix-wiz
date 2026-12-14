// Typed fetch + parse for every family (SPEC §4.3), ported from the legacy lib/ranges.ts loaders. Owner: WP0b.
// - One in-flight request per file (de-dup); each caller can abort independently, the fetch is aborted only when every
//   caller has aborted (ref-count). Parsed (and, for legacy files, purified) results are kept in the memory LRU tiers.
// - Byte progress reads the body stream and uses `generated/sizes.json` (uncompressed bytes) as the total, never
//   content-length (compressed behind gzip/br). Progress is clamped at 99% until parsing finishes. sizes.json is loaded
//   lazily (`ensureSizes`, its own chunk) so it stays out of the shell entry chunk; `bytesHint` is null until then.
// - A 404, or a 200 whose body is not JSON (SPA fallback), rejects with MissingFileError (Res status `missing`).
// - The response header `x-mixwiz-source` (set by public/sw.js) is recorded for the status bar. No HEAD probes.
// No `import.meta` here: the shell injects the base URL via setBaseUrl.
import type { Fmt, GameSlug } from '../contracts/ids.ts';
import type { CardModel } from '../contracts/data.ts';
import type { RawHuSizes } from '../domain/units.ts';
import { isLegacy, purifyNodesInPlace, purifyRow, purifyTableInPlace } from './purify.ts';
import { tier } from './cache.ts';

// ───────────── raw file shapes (SPEC §0.3, §4.7) ─────────────
export type ClassTable = Record<string, Record<string, number>>;
export interface ClassInfo { slug: string; label: string }
export type { RawHuSizes } from '../domain/units.ts';
/**
 * HU pre-draw tables (data contract A). rfi rows: fold / open / limp (+ jam when `sizes.open_jam`); bb_vs_limp rows:
 * check / iso (+ iso_big with two iso sizes; legacy files: check / raise); opener_vs_iso(_big): fold / call / 3bet;
 * bb_vs_openjam: fold / call. Empty tables mean "not in the tree".
 * bb_3bet rows: fold / call / 3bet (+ 3bet_small and 3bet_jam in engine files with `sizes.three_bet_small_to` /
 * `three_bet_jam`); opener_vs_3bet (vs the 3-bet) and opener_vs_3bet_small (vs the small 3-bet): fold / call / 4bet;
 * opener_vs_3bet_jam (vs the BB's jam): fold / call (its 4bet column is always 0).
 */
export interface HuRanges {
  rfi: ClassTable; bb_3bet: ClassTable; opener_vs_3bet: ClassTable;
  opener_vs_3bet_small?: ClassTable; opener_vs_3bet_jam?: ClassTable;
  bb_vs_limp?: ClassTable; opener_vs_iso?: ClassTable; opener_vs_iso_big?: ClassTable; bb_vs_openjam?: ClassTable;
}
export interface RangeFile {
  format: string; depth_bb: number; iterations: number; opener_ev_bb: number; exploitability_mbb: number; purified_exploitability_mbb?: number | null;
  post_draw_betting: boolean; abstraction_version: number; classes: ClassInfo[]; class_weights: Record<string, number>;
  /** Nominal pre-draw sizes (contract A); absent in legacy files (→ `HU_PRE_SIZES`). */
  sizes?: RawHuSizes;
  /** Probe-export open size (superseded by `sizes.open_to`). */
  open_to_bb?: number | null;
  ranges: HuRanges;
  draws: { oop: ClassTable; ip: ClassTable };
}
export interface FhAction { kind: string; label: string; size_bb: number; to: number }
export interface FhNode { phase: string; player: number; space: 'pre' | 'post' | ''; pot_bb: number; actions: FhAction[]; strategy: number[][]; ev?: number[][] }
/** fullhand_* and tdwalk_* files share this shape. */
export interface FullHandFile {
  game: string; format: string; depth_bb: number; iterations: number; opener_ev_bb: number; exploitability_mbb: number; purified_exploitability_mbb?: number | null;
  pre_classes: ClassInfo[]; post_classes: ClassInfo[]; root: number; nodes: Record<string, FhNode>;
  /** Nominal pre-draw sizes (contract B); the node actions stay the source of truth. */
  sizes?: RawHuSizes;
}
export interface TdStreetRaw { key: string; space: 'pre' | 'post'; actions: string[]; rows: Record<string, Record<string, number>> }
export interface TdSummaryFile {
  cap: number; depth_bb: number; exploitability_mbb: number; purified_exploitability_mbb?: number | null; format: string; game: string; iterations: number;
  late_draws: number; opener_ev_bb: number; pre_classes: ClassInfo[]; streets: TdStreetRaw[];
}
/**
 * A sixmax tree action. `to` is the child history; an action whose child is absent from `tree` ends the hand (fold win,
 * showdown, all-in draw-equity leaf) unless it carries `pruned: true` (serialized only when true): a low-reach
 * continuation the engine did play (e.g. a blind-vs-blind closing call that goes on to the draw) whose child was not
 * exported (line reach below the exporter threshold). Files from before the flag carry no `pruned` at all.
 */
export interface MwTreeAction { kind: string; size_bb: number; to?: string; pruned?: boolean }
/**
 * A sixmax tree node (contract C). Preflop actions: fold / check / call / limp (SB complete) / raise / allin. Blind-vs-blind
 * post-draw nodes (when `limp.post_draw_bvb`): draw decisions (pat / draw1 / draw2 / draw3, rows = `classes`) and post-draw
 * betting nodes (`post: true`; check / bet / call / raise / allin / fold, rows = `post_classes`). Sizes are hand totals.
 */
export interface MwTreeNode { seat: number; bet_to: number; actions: MwTreeAction[]; strategy: number[][]; post?: boolean; unvisited?: number[] }
export interface SixMaxFile {
  game: string; format: string; depth_bb: number; seats: number; max_in: number; iterations: number; positions: string[]; classes: ClassInfo[];
  post_classes: ClassInfo[]; post_draw: boolean; class_weights: Record<string, number>;
  /** position → class table ({fold, open}, + `limp` for the SB when it may complete; older files: `call`); flat tables merge open sizes (D9). */
  rfi: Record<string, ClassTable>;
  /** "OPENER_v_HERO" → class table ({fold, call, 3bet}); JSON keys are alphabetical (gotcha 31). */
  vs_open: Record<string, ClassTable>;
  /** "OPENER_v_BB" → opener's table ({fold, call, 4bet}). */
  vs_3bet: Record<string, ClassTable>;
  tree: Record<string, MwTreeNode>; tree_root: string; preflop_infosets: number; nash_gap_bb: number;
  mc_br_bb: number; mc_br_by_seat: number[]; note: string; purified_exploitability_mbb?: number | null;
  /** Limp options of the tree (contract C); absent in files without limping. */
  limp?: { sb_complete: boolean; post_draw_bvb: boolean };
  /** In-band open sizes ("to", bb) offered per seat (contract C). */
  open_sizes_by_seat?: Record<string, number[]>;
}
export interface HumcFile {
  engine: string; game: string; format: string; depth_bb: number; iterations: number; opener_ev_bb: number; abstract_exploit_mbb: number; post_draw_betting: boolean;
  classes: ClassInfo[]; class_weights: Record<string, number>; ranges: HuRanges;
  /** Nominal pre-draw sizes (contract A); absent in legacy files. */
  sizes?: RawHuSizes;
  open_to_bb?: number | null;
  draws: { oop: ClassTable; ip: ClassTable };
  snow: { ip_pat_by_vs_draw: Record<string, number[]>; ip_pat_by_blocker: Record<string, number[]>; oop_pat_by_blocker: Record<string, number[]>; ip_bluff_after_pat: number[]; ip_bluff_after_draw: number[] };
}
export interface HuManifest { abstraction_version: number; iterations: number; cash_depths: number[]; mtt_depths: number[]; name?: string; slug?: string }
export interface SpotManifest { spots: string[]; [k: string]: unknown }
export interface EquityResearch { samples: number; table: Record<string, Record<string, Record<string, number>>> }
export type ClassExamples = Record<string, Record<string, string[]>>;
export type ClassExampleDraws = Record<string, Record<string, Record<string, string[]>>>;
export type OpenSizing = Record<string, Record<string, { dominant: string; open_pct: number; fold_pct: number; mix: { size: string; freq: number }[] }>>;

// ───────────── loader API ─────────────
export interface LoadOpts { signal?: AbortSignal; onProgress?(p: { loaded: number; total: number | null }): void }
export interface Loaded<T> { data: T; file: string; bytes: number | null; source: 'sw' | 'memory' | 'network' }
/** A 404, or a 200 whose body is not JSON (SPA fallback), rejects with this error (`Res.status = 'missing'`). */
export class MissingFileError extends Error {
  file: string;
  constructor(file: string) { super(`Missing file: ${file}`); this.name = 'MissingFileError'; this.file = file; }
}
/** Network failure (offline or unreachable); `offline` when the browser reports no connection. */
export class NetworkError extends Error {
  file: string; offline: boolean;
  constructor(file: string, offline: boolean, cause?: unknown) {
    super(offline ? `Not available offline: ${file}` : `Network error loading ${file}${cause instanceof Error ? ` (${cause.message})` : ''}`);
    this.name = 'NetworkError'; this.file = file; this.offline = offline;
  }
}

let baseUrl = '/';
/** Called once by the shell with `import.meta.env.BASE_URL`. */
export function setBaseUrl(url: string): void { baseUrl = url.endsWith('/') ? url : `${url}/`; }
export function rangesUrl(file: string): string { return `${baseUrl}ranges/${file}`; }

let SIZES: Record<string, number> | null = null;
let sizesPromise: Promise<void> | null = null;
/** Loads `generated/sizes.json` once (dynamic import; never rejects: without it there is no byte total). */
export function ensureSizes(): Promise<void> {
  sizesPromise ??= import('./adapters/byteSizes.ts').then(
    (m) => { SIZES = m.BYTE_SIZES; },
    () => { sizesPromise = null; },
  );
  return sizesPromise;
}
/** Synchronous size hint from `generated/sizes.json` (uncompressed bytes), or null (unknown file, or not loaded yet). */
export function bytesHint(file: string): number | null { return SIZES?.[file] ?? null; }

/** Files at or above this size are cached in the `big` tier (cap 2); everything else in `small`. */
const BIG_BYTES = 1_000_000;
const tierOf = (file: string) => ((bytesHint(file) ?? 0) >= BIG_BYTES || /^(fullhand|tdwalk)_/.test(file) ? 'big' : 'small');

/** What the status bar shows for a file: served from the SW cache, the network or the memory LRU (§2.1). */
export interface FileInfo { file: string; bytes: number | null; source: 'sw' | 'memory' | 'network'; at: number }
const infos = new Map<string, FileInfo>();
const infoListeners = new Set<() => void>();
/** Last load info of a file (status bar), or null when it never loaded in this session. */
export function fileInfo(file: string): FileInfo | null { return infos.get(file) ?? null; }
/** Notified whenever a file finishes loading (status bar, picker certificate column). Returns the unsubscribe function. */
export function subscribeFileInfo(cb: () => void): () => void { infoListeners.add(cb); return () => { infoListeners.delete(cb); }; }
function noteInfo(i: FileInfo) { infos.set(i.file, i); for (const cb of infoListeners) cb(); }

// ───────────── fetch core ─────────────
type Progress = { loaded: number; total: number | null };
interface Shared { promise: Promise<{ data: unknown; bytes: number; source: 'sw' | 'network' }>; ctrl: AbortController; refs: number; listeners: Set<(p: Progress) => void>; last: Progress | null }
const inflight = new Map<string, Shared>();

export function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}
export function isAbortError(e: unknown): boolean { return e instanceof Error && e.name === 'AbortError'; }

function looksLikeHtml(text: string): boolean {
  const t = text.trimStart().slice(0, 32).toLowerCase();
  return t.startsWith('<!doctype') || t.startsWith('<html') || t.startsWith('<');
}

async function readBody(res: Response, total: number | null, emit: (p: Progress) => void): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  emit({ loaded: 0, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    emit({ loaded: total != null ? Math.min(loaded, Math.floor(total * 0.99)) : loaded, total });
  }
  const buf = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(buf);
}

async function fetchJson(file: string, signal: AbortSignal, emit: (p: Progress) => void): Promise<{ data: unknown; bytes: number; source: 'sw' | 'network' }> {
  let res: Response;
  try {
    res = await fetch(rangesUrl(file), { signal });
  } catch (e) {
    if (isAbortError(e) || signal.aborted) throw abortError();
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new NetworkError(file, offline, e);
  }
  if (res.status === 404 || res.status === 410) throw new MissingFileError(file);
  if (!res.ok) {
    if (res.status === 503 || res.status === 504) throw new NetworkError(file, typeof navigator !== 'undefined' && navigator.onLine === false);
    throw new Error(`HTTP ${res.status} loading ${file}`);
  }
  const source = res.headers.get('x-mixwiz-source') === 'cache' ? 'sw' : 'network';
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  await ensureSizes(); // started with the request (loadFile); normally already settled
  const total = bytesHint(file);
  const text = await readBody(res, total, emit);
  if (ct.includes('text/html') || looksLikeHtml(text)) throw new MissingFileError(file);
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new MissingFileError(file); }
  if (data == null || typeof data !== 'object') throw new MissingFileError(file);
  const bytes = text.length;
  emit({ loaded: total ?? bytes, total: total ?? bytes });
  return { data, bytes, source };
}

/**
 * Loads one JSON file under `/ranges/`, de-duplicated and cached; `post` runs once on the parsed body before caching
 * (purification of legacy files). Every caller keyed on the same file must pass the same `post`.
 */
function loadFile<T>(file: string, opts: LoadOpts | undefined, post?: (raw: unknown) => T): Promise<Loaded<T>> {
  const cacheTier = tier<{ data: T; bytes: number | null }>(tierOf(file));
  const hit = cacheTier.get(file);
  if (hit) {
    const info: FileInfo = { file, bytes: hit.bytes, source: 'memory', at: Date.now() };
    noteInfo(info);
    return Promise.resolve({ data: hit.data, file, bytes: hit.bytes, source: 'memory' });
  }
  const signal = opts?.signal;
  if (signal?.aborted) return Promise.reject(abortError());
  void ensureSizes();
  let sh = inflight.get(file);
  if (!sh) {
    const ctrl = new AbortController();
    const listeners = new Set<(p: Progress) => void>();
    const s: Shared = {
      ctrl, refs: 0, listeners, last: null,
      promise: fetchJson(file, ctrl.signal, (p) => { s.last = p; for (const l of listeners) l(p); })
        .then((r) => {
          const data = post ? post(r.data) : (r.data as T);
          cacheTier.set(file, { data, bytes: r.bytes });
          noteInfo({ file, bytes: r.bytes, source: r.source, at: Date.now() });
          return { data, bytes: r.bytes, source: r.source };
        })
        .finally(() => { if (inflight.get(file) === s) inflight.delete(file); }),
    };
    sh = s;
    inflight.set(file, s);
  }
  const shared = sh;
  shared.refs++;
  const onProgress = opts?.onProgress;
  if (onProgress) { shared.listeners.add(onProgress); if (shared.last) onProgress(shared.last); }
  return new Promise<Loaded<T>>((resolve, reject) => {
    let settled = false;
    const release = () => {
      if (onProgress) shared.listeners.delete(onProgress);
      shared.refs--;
      if (shared.refs <= 0 && inflight.get(file) === shared) { inflight.delete(file); shared.ctrl.abort(); }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      release();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    shared.promise.then(
      (r) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        if (onProgress) shared.listeners.delete(onProgress);
        shared.refs--;
        resolve({ data: r.data as T, file, bytes: r.bytes, source: r.source });
      },
      (e: unknown) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        if (onProgress) shared.listeners.delete(onProgress);
        shared.refs--;
        reject(e);
      },
    );
  });
}

/** Number of distinct files currently being fetched (tests, diagnostics). */
export function inflightCount(): number { return inflight.size; }

export function loadJsonFile<T>(file: string, opts?: LoadOpts): Promise<Loaded<T>> { return loadFile<T>(file, opts); }

// ───────────── file names ─────────────
const PREFIX: Record<GameSlug, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_', badugi: 'badugi_' };
export const fileNames = {
  spot: (g: GameSlug, fmt: Fmt, d: number) => `${PREFIX[g]}${fmt}_${d}bb.json`,
  fullHand: (g: GameSlug, fmt: Fmt, d: number) => `fullhand_${g}_${fmt}_${d}bb.json`,
  td: (g: GameSlug, fmt: Fmt, d: number) => `td_${g}_${fmt}_${d}bb.json`,
  tdWalk: (g: GameSlug, fmt: Fmt, d: number) => `tdwalk_${g}_${fmt}_${d}bb.json`,
  sixMax: (spotKey: string) => `sixmax_${spotKey}.json`,
  humc: (g: GameSlug, fmt: Fmt, d: number) => `humc_${g}_${fmt}_${d}bb.json`,
  gameManifest: (g: GameSlug) => (g === 'deuce' ? 'manifest.json' : `${g}_manifest.json`),
  equityResearch: (prefix: string) => `${prefix}equity_research.json`,
  cardModel: (g: GameSlug) => `${PREFIX[g]}card_model.json`,
  bin: (g: GameSlug, kind: 'pre' | 'post') => `${g}_humc_${kind}.bin`,
} as const;

/** Game slug of a multiway spot key ("a5_7max_mtt_30bb" → "a5"); the files carry no game field (gotcha 33). */
export function gameOfSixMaxKey(spotKey: string): string {
  const m = /^([a-z0-9]+)_(\d+)max_(cash|mtt)_(\d+)bb$/.exec(spotKey);
  return m ? m[1] : spotKey.split('_')[0];
}

// ───────────── family loaders ─────────────
function purifySpot(raw: unknown): RangeFile {
  const rf = raw as RangeFile;
  if (isLegacy(rf)) {
    for (const k of Object.keys(rf.ranges ?? {}) as (keyof RangeFile['ranges'])[]) purifyTableInPlace(rf.ranges[k]);
    purifyTableInPlace(rf.draws?.oop);
    purifyTableInPlace(rf.draws?.ip);
  }
  return rf;
}
function purifyTree(raw: unknown): FullHandFile {
  const f = raw as FullHandFile;
  if (isLegacy(f)) purifyNodesInPlace(f.nodes);
  return f;
}
function purifyTd(raw: unknown): TdSummaryFile {
  const f = raw as TdSummaryFile;
  if (isLegacy(f)) for (const s of f.streets ?? []) for (const k of Object.keys(s.rows)) s.rows[k] = purifyRow(s.rows[k]);
  return f;
}

export function loadSpot(game: GameSlug, fmt: Fmt, depth: number, opts?: LoadOpts): Promise<Loaded<RangeFile>> {
  return loadFile(fileNames.spot(game, fmt, depth), opts, purifySpot);
}
export function loadFullHand(game: GameSlug, fmt: Fmt, depth: number, opts?: LoadOpts): Promise<Loaded<FullHandFile>> {
  return loadFile(fileNames.fullHand(game, fmt, depth), opts, purifyTree);
}
export function loadTd(game: GameSlug, fmt: Fmt, depth: number, opts?: LoadOpts): Promise<Loaded<TdSummaryFile>> {
  return loadFile(fileNames.td(game, fmt, depth), opts, purifyTd);
}
export function loadTdWalk(game: GameSlug, fmt: Fmt, depth: number, opts?: LoadOpts): Promise<Loaded<FullHandFile>> {
  return loadFile(fileNames.tdWalk(game, fmt, depth), opts, purifyTree);
}
/** The game is derived from the spot key (gotcha 33). Flat tables of legacy files are purified; tree rows never (D9). */
export function loadSixMax(spotKey: string, opts?: LoadOpts): Promise<Loaded<SixMaxFile>> {
  return loadFile(fileNames.sixMax(spotKey), opts, (raw) => {
    const f = raw as SixMaxFile;
    if (!f.game) f.game = gameOfSixMaxKey(spotKey);
    if (isLegacy(f)) for (const group of [f.rfi, f.vs_open, f.vs_3bet]) if (group) for (const k of Object.keys(group)) purifyTableInPlace(group[k]);
    return f;
  });
}
/** Real-card files are never purified (§5.2). */
export function loadHumc(game: GameSlug, fmt: Fmt, depth: number, opts?: LoadOpts): Promise<Loaded<HumcFile>> {
  return loadFile(fileNames.humc(game, fmt, depth), opts);
}
export function loadGameManifest(game: GameSlug, opts?: LoadOpts): Promise<Loaded<HuManifest>> {
  return loadFile(fileNames.gameManifest(game), opts);
}
export function loadFamilyManifest(file: 'fullhand_manifest.json' | 'humc_manifest.json' | 'td_manifest.json' | 'sixmax_manifest.json', opts?: LoadOpts): Promise<Loaded<SpotManifest>> {
  return loadFile(file, opts);
}
export function loadEquityResearch(prefix: string, opts?: LoadOpts): Promise<Loaded<EquityResearch>> {
  return loadFile(fileNames.equityResearch(prefix), opts);
}
export function loadClassExamples(opts?: LoadOpts): Promise<Loaded<ClassExamples>> { return loadFile('class_examples.json', opts); }
export function loadClassExampleDraws(opts?: LoadOpts): Promise<Loaded<ClassExampleDraws>> { return loadFile('class_examples_draws.json', opts); }
/** Card model of a single-draw game (none ships for Badugi). */
export function loadCardModel(game: GameSlug, opts?: LoadOpts): Promise<Loaded<CardModel>> {
  if (game === 'badugi') return Promise.reject(new MissingFileError(fileNames.cardModel(game)));
  return loadFile(fileNames.cardModel(game), opts);
}
/** Deuce research panel only; never the solution's sizing (§0.3). */
export function loadOpenSizing(opts?: LoadOpts): Promise<Loaded<OpenSizing>> { return loadFile('open_sizing.json', opts); }
