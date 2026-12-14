// Solution catalog from the manifests (SPEC §4.3, §1.2), snapping (§1.3.4, D6) and TD equivalence groups. Owner: WP0b.
// Pure module (relative `.ts` imports, `import type` for contracts). Families load lazily (`ensureFamily`); a deep link never
// waits for another family's manifests, and a failed manifest leaves `loaded(f)` false with `catalogError(f)` set.
import type { Family, Fmt, GameSlug, SolutionId, SolutionKey } from '../contracts/ids.ts';
import type { CatalogApi, CatalogEntry, SnapChange } from '../contracts/data.ts';
import { FAMILY_LABEL, FMT_LABEL, GAME_ORDER, defaultHuSrc, familyGames, familySupports, gameLabel, solutionKey } from '../domain/games.ts';
import type { Certificate } from '../contracts/cert.ts';
import { certificatesFor } from './certificates.ts';
import { flagsToCaps, type FileCaps } from './fileCaps.ts';
import { bytesHint, ensureSizes, fileNames, isAbortError, loadFamilyManifest, loadGameManifest, loadTd, type HuManifest, type LoadOpts, type TdSummaryFile } from './loaders.ts';

// ───────────── files ─────────────

/** Primary file name of a solution (§1.2). */
export function fileFor(sol: SolutionId): string {
  switch (sol.family) {
    case 'hu': return (sol.src ?? defaultHuSrc(sol.game, sol.fmt, sol.depth)) === 'full' ? fileNames.fullHand(sol.game, sol.fmt, sol.depth) : fileNames.spot(sol.game, sol.fmt, sol.depth);
    case 'mw': return fileNames.sixMax(`${sol.game}_${sol.seats ?? 6}max_${sol.fmt}_${sol.depth}bb`);
    case 'rc': return fileNames.humc(sol.game, sol.fmt, sol.depth);
    case 'td': return fileNames.td(sol.game, sol.fmt, sol.depth);
  }
}

// ───────────── certificate index (Solution Picker, §2.2.1) ─────────────

let CERTS: Record<string, Record<string, number>> | null = null;
let certsPromise: Promise<void> | null = null;
/** Loads `generated/certs.json` once (dynamic import; never rejects: without it the picker shows "open to load"). */
export function ensureCertIndex(): Promise<void> {
  certsPromise ??= import('./adapters/certIndex.ts').then(
    (m) => { CERTS = m.CERT_INDEX; },
    () => { certsPromise = null; },
  );
  return certsPromise;
}
/** True once `generated/certs.json` is loaded. */
export function certIndexLoaded(): boolean { return CERTS != null; }
/**
 * Certificates of a solution from the generated index (top-level fields of its primary file), before the file itself has
 * loaded; null when the index is not loaded or does not list the file. Seat- and node-scope certificates need the file.
 */
export function indexedCertificates(sol: SolutionId): Certificate[] | null {
  const fields = CERTS?.[fileFor(sol)];
  return fields ? certificatesFor(sol, fields) : null;
}

// ───────────── capabilities index (limp / post-draw / open-jam, from the files) ─────────────

let CAPS: Record<string, string> | null = null;
let capsPromise: Promise<void> | null = null;
/** Loads `generated/caps.json` once (dynamic import; never rejects: without it the builders use the legacy depth rule). */
export function ensureCapsIndex(): Promise<void> {
  capsPromise ??= import('./adapters/capsIndex.ts').then(
    (m) => { CAPS = m.CAPS_INDEX; },
    () => { capsPromise = null; },
  );
  return capsPromise;
}
/** Replaces the capabilities index (tests / scripts); null = legacy rule everywhere. */
export function setCapsIndex(idx: Record<string, string> | null): void { CAPS = idx; }
/** Data-driven capabilities of a solution file from the index, or null (not indexed / index not loaded). */
export function fileCapsOf(file: string): FileCaps | null {
  const f = CAPS?.[file];
  return f == null ? null : flagsToCaps(f);
}

/** Companion files (§1.2): hu/full → same-key RangeFile (priors, preview); td → the walk tree. */
export function companionsFor(sol: SolutionId): string[] {
  if (sol.family === 'hu' && sol.src === 'full') return [fileNames.spot(sol.game, sol.fmt, sol.depth)];
  if (sol.family === 'td') return [fileNames.tdWalk(sol.game, sol.fmt, sol.depth)];
  return [];
}

/** Spot-key parsers (§4.3 regexes). */
export function parseMpSpot(key: string): { game: string; seats: number; fmt: Fmt; depth: number } | null {
  const m = /^([a-z0-9]+)_(\d+)max_(cash|mtt)_(\d+)bb$/.exec(key);
  return m ? { game: m[1], seats: Number(m[2]), fmt: m[3] as Fmt, depth: Number(m[4]) } : null;
}
export function parseHumcSpot(key: string): { game: string; fmt: Fmt; depth: number } | null {
  const m = /^humc_([a-z0-9]+)_(cash|mtt)_(\d+)bb$/.exec(key);
  return m ? { game: m[1], fmt: m[2] as Fmt, depth: Number(m[3]) } : null;
}
export function parseTdSpot(key: string): { game: string; fmt: Fmt; depth: number } | null {
  const m = /^td_([a-z0-9]+)_(cash|mtt)_(\d+)bb$/.exec(key);
  return m ? { game: m[1], fmt: m[2] as Fmt, depth: Number(m[3]) } : null;
}
export function parseFullSpot(key: string): { game: string; fmt: Fmt; depth: number } | null {
  const m = /^fullhand_([a-z0-9]+)_(cash|mtt)_(\d+)bb$/.exec(key);
  return m ? { game: m[1], fmt: m[2] as Fmt, depth: Number(m[3]) } : null;
}

const isGame = (g: string): g is GameSlug => (GAME_ORDER as readonly string[]).includes(g);

function entry(sol: SolutionId, caps: CatalogEntry['caps']): CatalogEntry {
  const file = fileFor(sol);
  const companions = companionsFor(sol);
  const own = bytesHint(file);
  // primary + companions: for td the walk tree is what the default Strategy tab downloads
  return { sol, key: solutionKey(sol), file, companions, bytesHint: own == null ? null : own + companions.reduce((s, c) => s + (bytesHint(c) ?? 0), 0), caps };
}

// ───────────── family builders (pure: manifests in → entries out) ─────────────

/** HU entries from the per-game manifests and the full-hand manifest. */
export function buildHuEntries(manifests: Partial<Record<GameSlug, HuManifest>>, fullSpots: readonly string[]): CatalogEntry[] {
  const full = new Set<string>();
  for (const s of fullSpots) {
    const p = parseFullSpot(s);
    if (p && isGame(p.game)) full.add(`${p.game}:${p.fmt}:${p.depth}`);
  }
  const out: CatalogEntry[] = [];
  for (const game of GAME_ORDER) {
    const m = manifests[game];
    if (!m) continue;
    for (const fmt of ['cash', 'mtt'] as const) {
      const depths = [...(fmt === 'cash' ? m.cash_depths : m.mtt_depths)].sort((a, b) => a - b);
      for (const depth of depths) {
        const hasFull = full.has(`${game}:${fmt}:${depth}`);
        // from the files (generated/caps.json); legacy rule when not indexed: limp + post-draw at >= 50bb (ADR-0019)
        const deep = depth >= 50;
        const pre = fileCapsOf(fileNames.spot(game, fmt, depth));
        out.push(entry({ family: 'hu', game, fmt, depth, src: 'pre' }, {
          full: hasFull, limp: pre?.limp ?? deep, postDraw: pre?.postDraw ?? deep, ...(pre?.openJam ? { openJam: true } : {}), ...(pre?.sizes ? { sizes: pre.sizes } : {}),
        }));
        if (hasFull) {
          const fc = fileCapsOf(fileNames.fullHand(game, fmt, depth));
          const sizes = fc?.sizes ?? pre?.sizes;
          out.push(entry({ family: 'hu', game, fmt, depth, src: 'full' }, {
            full: true, limp: fc?.limp ?? pre?.limp ?? true, postDraw: true, ...(fc?.openJam ?? pre?.openJam ? { openJam: true } : {}), ...(sizes ? { sizes } : {}),
          }));
        }
      }
    }
  }
  return out;
}

export function buildMwEntries(spots: readonly string[]): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  for (const s of spots) {
    const p = parseMpSpot(s);
    if (!p || !isGame(p.game)) continue;
    const fc = fileCapsOf(fileNames.sixMax(s));
    out.push(entry({ family: 'mw', game: p.game, fmt: p.fmt, depth: p.depth, seats: p.seats }, {
      postDraw: fc?.postDraw ?? false, ...(fc?.limp ? { limp: true } : {}), ...(fc?.postDrawBvb ? { postDrawBvb: true } : {}),
      ...(fc?.openJam ? { openJam: true } : {}), ...(fc?.openSizesBySeat ? { openSizesBySeat: fc.openSizesBySeat } : {}),
    }));
  }
  return sortEntries(out);
}

export function buildRcEntries(spots: readonly string[]): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  for (const s of spots) {
    const p = parseHumcSpot(s);
    if (!p || !isGame(p.game)) continue;
    const fc = fileCapsOf(fileNames.humc(p.game, p.fmt, p.depth));
    out.push(entry({ family: 'rc', game: p.game, fmt: p.fmt, depth: p.depth }, {
      postDraw: fc?.postDraw ?? p.depth >= 50, ...(fc?.limp ? { limp: true } : {}), ...(fc?.openJam ? { openJam: true } : {}), ...(fc?.sizes ? { sizes: fc.sizes } : {}),
    }));
  }
  return sortEntries(out);
}

export function buildTdEntries(spots: readonly string[]): CatalogEntry[] {
  const parsed = spots.map(parseTdSpot).filter((p): p is NonNullable<typeof p> => p != null && isGame(p.game));
  const out = parsed.map((p) => {
    const sol: SolutionId = { family: 'td', game: p.game as GameSlug, fmt: p.fmt, depth: p.depth };
    const group = staticTdGroup(sol, parsed.filter((q) => q.game === p.game && q.fmt === p.fmt).map((q) => q.depth));
    // `equivalentTo` is the EXPECTED group (static rule, checked in CI by verify-td); a runtime "verified by hash" claim comes
    // only from `tdEquivalentKeys` after `ensureTdEquivalence`
    return entry(sol, { postDraw: true, equivalentTo: group.filter((d) => d !== p.depth).map((d) => solutionKey({ ...sol, depth: d })) });
  });
  return sortEntries(out);
}

function sortEntries(es: CatalogEntry[]): CatalogEntry[] {
  const gi = (g: GameSlug) => GAME_ORDER.indexOf(g);
  return es.sort((a, b) => gi(a.sol.game) - gi(b.sol.game) || (a.sol.seats ?? 0) - (b.sol.seats ?? 0) || a.sol.fmt.localeCompare(b.sol.fmt) || a.sol.depth - b.sol.depth);
}

// ───────────── CatalogApi over entries ─────────────

function matches(e: CatalogEntry, f: Partial<SolutionId> | undefined): boolean {
  if (!f) return true;
  for (const k of Object.keys(f) as (keyof SolutionId)[]) if (f[k] !== undefined && e.sol[k] !== f[k]) return false;
  return true;
}
const uniqSorted = <T extends string | number>(xs: T[], cmp: (a: T, b: T) => number) => [...new Set(xs)].sort(cmp);

/** Normalizes the optional fields per family (hu src default per D3; mw seats default 6; others stripped). */
export function normalizeSol(sol: SolutionId): SolutionId {
  const base: SolutionId = { family: sol.family, game: sol.game, fmt: sol.fmt, depth: sol.depth };
  if (sol.family === 'hu') base.src = sol.src ?? defaultHuSrc(sol.game, sol.fmt, sol.depth);
  if (sol.family === 'mw') base.seats = sol.seats ?? 6;
  return base;
}

/** A CatalogApi over fixed per-family entry lists (families absent from the record are "not loaded"). */
export function catalogFrom(byFamily: Partial<Record<Family, CatalogEntry[]>>): CatalogApi {
  const byKey = new Map<string, CatalogEntry>();
  for (const es of Object.values(byFamily)) for (const e of es ?? []) byKey.set(e.key, e);
  const list = (f: Family, filter?: Partial<SolutionId>) => (byFamily[f] ?? []).filter((e) => matches(e, filter));
  return {
    loaded: (f) => byFamily[f] != null,
    list,
    has: (sol) => byKey.has(solutionKey(normalizeSol(sol))),
    games: (f) => GAME_ORDER.filter((g) => list(f, { game: g }).length > 0),
    fmts: (f, game, seats) => uniqSorted(list(f, f === 'mw' && seats != null ? { game, seats } : { game }).map((e) => e.sol.fmt), (a, b) => (a === b ? 0 : a === 'cash' ? -1 : 1)),
    depths: (f, game, fmt, seats) => uniqSorted(list(f, f === 'mw' && seats != null ? { game, fmt, seats } : { game, fmt }).map((e) => e.sol.depth), (a, b) => a - b),
    seats: (game) => uniqSorted(list('mw', { game }).map((e) => e.sol.seats ?? 6), (a, b) => a - b),
  };
}

export function emptyCatalog(): CatalogApi { return catalogFrom({}); }

/** The catalog entry of a solution, or null when it does not exist (or its family is not loaded). */
export function entryOf(cat: CatalogApi, sol: SolutionId): CatalogEntry | null {
  const n = normalizeSol(sol);
  const key = solutionKey(n);
  return cat.list(n.family, { game: n.game, fmt: n.fmt, depth: n.depth }).find((e) => e.key === key) ?? null;
}

// ───────────── live catalog (lazy per family) ─────────────

interface FamState { entries: CatalogEntry[] | null; error: string | null; promise: Promise<void> | null }
const fams: Record<Family, FamState> = {
  hu: { entries: null, error: null, promise: null }, mw: { entries: null, error: null, promise: null },
  rc: { entries: null, error: null, promise: null }, td: { entries: null, error: null, promise: null },
};
const listeners = new Set<() => void>();
let liveSnapshot: CatalogApi = emptyCatalog();

function rebuild() {
  const by: Partial<Record<Family, CatalogEntry[]>> = {};
  for (const f of Object.keys(fams) as Family[]) if (fams[f].entries) by[f] = fams[f].entries as CatalogEntry[];
  liveSnapshot = catalogFrom(by);
  for (const cb of [...listeners]) cb();
}

/** The live catalog (families fill in as their manifests load). Stable object; methods read the latest data. */
const live: CatalogApi = {
  loaded: (f) => liveSnapshot.loaded(f),
  list: (f, filter) => liveSnapshot.list(f, filter),
  has: (sol) => liveSnapshot.has(sol),
  games: (f) => liveSnapshot.games(f),
  fmts: (f, g, s) => liveSnapshot.fmts(f, g, s),
  depths: (f, g, fmt, s) => liveSnapshot.depths(f, g, fmt, s),
  seats: (g) => liveSnapshot.seats(g),
};
export function getCatalog(): CatalogApi { return live; }

async function loadFamily(f: Family): Promise<CatalogEntry[]> {
  // entries carry byte hints: sizes.json (lazy, outside the shell chunk) loads beside the manifests
  // and the capabilities index (lazy too) before the builders read it
  const [entries] = await Promise.all([loadFamilyEntries(f), ensureSizes(), ensureCapsIndex()]);
  return entries();
}

async function loadFamilyEntries(f: Family): Promise<() => CatalogEntry[]> {
  if (f === 'hu') {
    const games = familyGames('hu');
    const [mans, fullMan] = await Promise.all([
      Promise.allSettled(games.map((g) => loadGameManifest(g))),
      loadFamilyManifest('fullhand_manifest.json').then((r) => r.data.spots, () => [] as string[]),
    ]);
    const byGame: Partial<Record<GameSlug, HuManifest>> = {};
    mans.forEach((r, i) => { if (r.status === 'fulfilled') byGame[games[i]] = r.value.data; });
    if (!Object.keys(byGame).length) {
      const first = mans.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      throw first?.reason instanceof Error ? first.reason : new Error('No heads-up manifest could be loaded');
    }
    return () => buildHuEntries(byGame, fullMan);
  }
  const file = f === 'mw' ? 'sixmax_manifest.json' : f === 'rc' ? 'humc_manifest.json' : 'td_manifest.json';
  const spots = (await loadFamilyManifest(file)).data.spots ?? [];
  return () => (f === 'mw' ? buildMwEntries(spots) : f === 'rc' ? buildRcEntries(spots) : buildTdEntries(spots));
}

/** Loads the manifests of a family once. Resolves even when a manifest is missing (`loaded(f)` stays false, `catalogError(f)` set). */
export function ensureFamily(f: Family): Promise<void> {
  const st = fams[f];
  if (st.entries) return Promise.resolve();
  if (st.promise) return st.promise;
  st.error = null;
  st.promise = loadFamily(f).then(
    (es) => { st.entries = es; st.error = null; st.promise = null; rebuild(); },
    (e: unknown) => { st.error = e instanceof Error ? e.message : String(e); st.promise = null; rebuild(); },
  );
  return st.promise;
}

/** Notifies after any family finishes loading. Returns the unsubscribe function. */
export function subscribeCatalog(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Error text of a family whose manifest failed (for disabled nav items), or null. */
export function catalogError(f: Family): string | null { return fams[f].error; }

/** Tests only: forget every loaded family. */
export function resetCatalogForTests(): void {
  for (const f of Object.keys(fams) as Family[]) fams[f] = { entries: null, error: null, promise: null };
  tdHashes.clear();
  rebuild();
}

// ───────────── snapping (§1.3.4, D6) ─────────────

function nearestDepth(avail: readonly number[], wanted: number): number {
  let best = avail[0];
  let bestD = Infinity;
  const lw = Math.log(wanted > 0 && Number.isFinite(wanted) ? wanted : 100);
  for (const d of avail) {
    const dist = Math.abs(Math.log(d) - lw);
    if (dist < bestD - 1e-12 || (Math.abs(dist - bestD) <= 1e-12 && d > best)) { best = d; bestD = dist; }
  }
  return best;
}

function nearestSeat(avail: readonly number[], wanted: number): number {
  let best = avail[0];
  for (const s of avail) {
    const d = Math.abs(s - wanted);
    const bd = Math.abs(best - wanted);
    if (d < bd || (d === bd && s > best)) best = s;
  }
  return best;
}

function rangeText(ds: readonly number[]): string {
  if (!ds.length) return '';
  return ds.length === 1 ? `${ds[0]}` : `${ds[0]}–${ds[ds.length - 1]}`;
}

function solName(sol: SolutionId): string {
  const g = gameLabel(sol.game);
  if (sol.family === 'mw') return `${g} ${sol.seats ?? 6}-max`;
  if (sol.family === 'hu') return g;
  return `${g} ${FAMILY_LABEL[sol.family]}`;
}

/**
 * Snapping (§1.3.4): game → seats → format → depth → source, each change with a human reason. Families whose catalog is
 * not loaded snap only by the static game support (the router waits for `ensureFamily` before applying a Study route).
 */
export function resolveSolution(cat: CatalogApi, wanted: SolutionId): { sol: SolutionId; changes: SnapChange[] } {
  const changes: SnapChange[] = [];
  const f = wanted.family;
  const sol = normalizeSol(wanted);
  if (!(sol.depth > 0 && Number.isFinite(sol.depth))) sol.depth = 100;
  const loaded = cat.loaded(f);

  // 1. game unsupported in the family → deuce
  const gameOk = familySupports(f, sol.game) && (!loaded || cat.games(f).includes(sol.game));
  if (!gameOk) {
    const reason = sol.game === 'badugi' ? 'Badugi is solved only for Triple Draw'
      : f === 'td' ? `${gameLabel(sol.game)} has no Triple Draw solution (Triple Draw: 2-7, A-5, Badugi)`
      : `${gameLabel(sol.game)} has no ${FAMILY_LABEL[f]} solutions`;
    changes.push({ field: 'game', from: sol.game, to: 'deuce', reason });
    sol.game = 'deuce';
  }
  if (!loaded) {
    if (f === 'hu' && wanted.src == null) sol.src = defaultHuSrc(sol.game, sol.fmt, sol.depth);
    return { sol, changes };
  }

  // 2. multiway seats unavailable for the game → nearest seat count (ties → larger)
  if (f === 'mw') {
    const avail = cat.seats(sol.game);
    const s = sol.seats ?? 6;
    if (avail.length && !avail.includes(s)) {
      const to = nearestSeat(avail, s);
      changes.push({ field: 'seats', from: s, to, reason: `${gameLabel(sol.game)} ${s}-max is not solved; nearest is ${to}-max` });
      sol.seats = to;
    }
  }

  // 3. format unavailable → the other format
  const fmts = cat.fmts(f, sol.game, sol.seats);
  if (fmts.length && !fmts.includes(sol.fmt)) {
    const to = fmts[0];
    changes.push({ field: 'fmt', from: sol.fmt, to, reason: `${solName(sol)} exists only for ${FMT_LABEL[to]}` });
    sol.fmt = to;
  }

  // 4. depth → nearest by |ln d − ln wanted| (ties → deeper)
  const depths = cat.depths(f, sol.game, sol.fmt, sol.seats);
  if (depths.length && !depths.includes(sol.depth)) {
    const to = nearestDepth(depths, sol.depth);
    changes.push({ field: 'depth', from: sol.depth, to, reason: `No ${solName(sol)} ${FMT_LABEL[sol.fmt]} ${sol.depth}bb; nearest is ${to}bb` });
    sol.depth = to;
  }

  // 5. hu src=full unavailable → pre (a missing src takes the D3 default without a change)
  if (f === 'hu') {
    const fullHere = cat.has({ ...sol, src: 'full' });
    if (wanted.src == null) sol.src = fullHere ? 'full' : 'pre';
    else if (sol.src === 'full' && !fullHere) {
      const fullCash = cat.list('hu', { game: sol.game, fmt: 'cash', src: 'full' }).map((e) => e.sol.depth);
      const fullMtt = cat.list('hu', { game: sol.game, fmt: 'mtt', src: 'full' }).map((e) => e.sol.depth);
      const where = [fullCash.length ? `Cash ${rangeText(fullCash)}` : '', fullMtt.length ? `MTT ${rangeText(fullMtt)}` : ''].filter(Boolean).join(', ');
      changes.push({ field: 'src', from: 'full', to: 'pre', reason: where ? `Full-hand tree exists only at ${where}` : `No full-hand tree for ${gameLabel(sol.game)}` });
      sol.src = 'pre';
    }
  }
  return { sol, changes };
}

// ───────────── TD equivalence (§4.3, §2.14.4) ─────────────

export const TD_EQUIVALENCE_NOTE = 'Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.';

/** FNV-1a (32-bit) over the canonical JSON of the `streets` array in file order (depth_bb is top-level, never hashed). */
export function tdStreetsHash(file: Pick<TdSummaryFile, 'streets'>): string {
  const s = JSON.stringify(file.streets);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Static equivalence group (depths) of a TD solution: every cash depth; MTT ≥ 20; MTT 10 alone. */
export function staticTdGroup(sol: SolutionId, depths: readonly number[]): number[] {
  if (sol.fmt === 'cash') return [...depths].sort((a, b) => a - b);
  if (sol.depth < 20) return [sol.depth];
  return depths.filter((d) => d >= 20).sort((a, b) => a - b);
}

const tdHashes = new Map<SolutionKey, string>();
/** Records the streets hash of a loaded TD summary (memoized on load). */
export function registerTdSummary(sol: SolutionId, file: Pick<TdSummaryFile, 'streets'>): string {
  const key = solutionKey(sol);
  const h = tdStreetsHash(file);
  tdHashes.set(key, h);
  for (const cb of [...listeners]) cb();
  return h;
}

/** Static group (keys incl. itself) of a TD solution key, or null (not td, unknown depth, or a group of one). */
function tdGroupOf(key: SolutionKey, cat: CatalogApi): { sol: SolutionId; group: SolutionKey[] } | null {
  const parts = key.split(':');
  if (parts[0] !== 'td' || parts.length !== 4) return null;
  const sol: SolutionId = { family: 'td', game: parts[1] as GameSlug, fmt: parts[2] as Fmt, depth: Number(parts[3]) };
  const depths = cat.loaded('td') ? cat.depths('td', sol.game, sol.fmt) : [];
  if (!depths.includes(sol.depth)) return null;
  const group = staticTdGroup(sol, depths).map((d) => solutionKey({ ...sol, depth: d }));
  return group.length < 2 ? null : { sol, group };
}

/**
 * VERIFIED TD equivalence group of a solution (keys incl. itself): the members whose loaded summaries hash equal to this
 * one's, when at least two do. Null when this summary's hash is not known yet, when no other member is verified, when the
 * group has one member, or when a loaded member disagrees (the note is then dropped). Call `ensureTdEquivalence` first to
 * load the group's summaries (8 KB each).
 */
export function tdEquivalentKeys(key: SolutionKey, cat: CatalogApi = live): SolutionKey[] | null {
  const g = tdGroupOf(key, cat);
  if (!g) return null;
  const self = tdHashes.get(key);
  if (self == null) return null;
  const known = g.group.map((k) => tdHashes.get(k)).filter((h): h is string => h != null);
  if (known.some((h) => h !== self)) return null;
  const same = g.group.filter((k) => tdHashes.get(k) === self);
  return same.length >= 2 ? same : null;
}

/** Loads (soft) and hashes every summary of the solution's static group, then returns `tdEquivalentKeys`. */
export async function ensureTdEquivalence(sol: SolutionId, opts?: Pick<LoadOpts, 'signal'>, cat: CatalogApi = live): Promise<SolutionKey[] | null> {
  const key = solutionKey(normalizeSol(sol));
  const g = tdGroupOf(key, cat);
  if (!g) return null;
  await Promise.all(g.group.filter((k) => !tdHashes.has(k)).map((k) => {
    const depth = Number(k.split(':')[3]);
    return loadTd(g.sol.game, g.sol.fmt, depth, opts).then(
      (r) => { registerTdSummary({ ...g.sol, depth }, r.data); },
      (e: unknown) => { if (isAbortError(e)) throw e; },
    );
  }));
  return tdEquivalentKeys(key, cat);
}
