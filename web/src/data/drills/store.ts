// Drills store (SPEC §1.4, §4.3): localStorage `mixwiz.drills.v1` (≤ 200 drills) CRUD, base64url import / export,
// validation and normalization, plus the built-in Mistakes deck (a `spots` drill kept in the same list under the id
// `mistakes`). Falls back to memory when localStorage is unavailable (node tests, private mode). Owner: WP5.
// Relative imports so `node --test` can run it without the bundler aliases.
import type { CatalogApi } from '../../contracts/data.ts';
import type { Family, GameSlug } from '../../contracts/ids.ts';
import type { Street } from '../../contracts/node.ts';
import type { Drill } from '../../contracts/practice.ts';
import { GAME_SLUGS } from '../../contracts/ids.ts';

export const DRILLS_KEY = 'mixwiz.drills.v1';
export const DRILLS_CAP = 200;
export const MISTAKES_DRILL_ID = 'mistakes';

// ───────────── defaults (§2.9.10) ─────────────
export const DRILL_HANDS_DEFAULT: Drill['hands'] = { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false };
export const DRILL_MODE_DEFAULT: Drill['mode'] = {
  game: 'spot', difficulty: 'standard', drawInput: 'cards', input: 'actions', rng: 'off', pauseAfter: 'mistake', learning: false,
  autoNext: 'off', timebank: 0, handsPerSession: 25,
};
export const DRILL_DISPLAY_DEFAULT: Drill['display'] = { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false };

// ───────────── storage ─────────────
let memory: Drill[] | null = null;
const listeners = new Set<() => void>();
let version = 0;

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const k = '__mixwiz_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch { return null; }
}

function readAll(): Drill[] {
  if (memory) return memory;
  const ls = storage();
  let list: Drill[] = [];
  if (ls) {
    try {
      const raw = JSON.parse(ls.getItem(DRILLS_KEY) ?? '[]') as unknown;
      if (Array.isArray(raw)) list = raw.map((d) => normalizeDrill(d)).filter((d): d is Drill => d != null);
    } catch { list = []; }
  }
  memory = list;
  return list;
}

function writeAll(list: Drill[]): void {
  const trimmed = list.length > DRILLS_CAP ? list.slice(list.length - DRILLS_CAP) : list;
  memory = trimmed;
  version++;
  const ls = storage();
  if (ls) { try { ls.setItem(DRILLS_KEY, JSON.stringify(trimmed)); } catch { /* quota: keep in memory */ } }
  listeners.forEach((cb) => cb());
}

/** Re-render hook support (`useSyncExternalStore`). */
export function subscribeDrills(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }
export function drillsVersion(): number { return version; }
/** Drops the in-memory copy (tests; storage events from other tabs). */
export function reloadDrills(): void { memory = null; version++; listeners.forEach((cb) => cb()); }

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === DRILLS_KEY) reloadDrills(); });
}

/** User drills (and the Mistakes deck once it exists), oldest first. */
export function listDrills(): Drill[] { return [...readAll()]; }
export function getDrill(id: string): Drill | null { return readAll().find((d) => d.id === id) ?? null; }

/** Inserts or replaces by id; stamps `updatedAt`. */
export function saveDrill(d: Drill): void {
  const list = readAll().filter((x) => x.id !== d.id);
  writeAll([...list, { ...d, updatedAt: Date.now() }]);
}

export function deleteDrill(id: string): void { writeAll(readAll().filter((d) => d.id !== id)); }

/** A fresh, collision-free id for a user drill. */
export function newDrillId(name = 'drill'): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'drill';
  const taken = new Set(readAll().map((d) => d.id));
  for (let i = 1; ; i++) {
    const id = `${base}-${i}`;
    if (!taken.has(id) && !id.startsWith('preset')) return id;
  }
}

// ───────────── Mistakes deck (§2.9.1) ─────────────
export type DeckSpot = Extract<Drill['start'], { kind: 'spots' }>['spots'][number];

/** The Mistakes deck drill (built-in, kind `spots`); created empty on first use. */
export function mistakesDeck(): Drill {
  const d = getDrill(MISTAKES_DRILL_ID);
  if (d) return d;
  const now = Date.now();
  return normalizeDrill({
    id: MISTAKES_DRILL_ID, version: 1, name: 'Mistakes deck', tags: ['mistakes'], builtIn: true, createdAt: now, updatedAt: now,
    description: 'Every decision graded Miss, Blunder or Off-strategy, until you answer it Best.',
    sol: { family: 'hu', game: 'deuce', fmt: 'cash', depths: [100], src: 'full' },
    start: { kind: 'spots', spots: [] }, hero: { seats: [], alternate: false }, mode: { ...DRILL_MODE_DEFAULT, game: 'spot' },
  }) as Drill;
}

export function mistakesSpots(): DeckSpot[] {
  const d = getDrill(MISTAKES_DRILL_ID);
  return d && d.start.kind === 'spots' ? d.start.spots : [];
}

export function setMistakesSpots(spots: DeckSpot[]): void {
  const d = mistakesDeck();
  saveDrill({ ...d, start: { kind: 'spots', spots } });
}

// ───────────── base64url ─────────────
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(s: string): string | null {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { return null; }
}

/** base64url(JSON) of a drill (the `d=` value and [Export]); `builtIn` is dropped so imports become user drills. */
export function encodeDrill(d: Drill): string {
  const copy: Partial<Drill> = { ...d };
  delete copy.builtIn;
  return toBase64Url(JSON.stringify(copy));
}

/** Parses a base64url drill (or raw JSON); null when the text is not a valid drill. */
export function decodeDrill(s: string): Drill | null {
  const t = s.trim();
  const json = t.startsWith('{') ? t : fromBase64Url(t);
  if (json == null) return null;
  try { return normalizeDrill(JSON.parse(json)); } catch { return null; }
}

// ───────────── validation ─────────────
const FAMILIES: readonly Family[] = ['hu', 'mw', 'rc', 'td'];
const STREETS: readonly Street[] = ['pre', 'draw1', 'bet1', 'draw2', 'bet2', 'draw3', 'bet3'];
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x != null && !Array.isArray(x);
const strArr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []);
const oneOf = <T extends string>(x: unknown, opts: readonly T[], dflt: T): T => (opts.includes(x as T) ? (x as T) : dflt);
const num = (x: unknown, dflt: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : dflt);
const bool = (x: unknown, dflt: boolean): boolean => (typeof x === 'boolean' ? x : dflt);
const drawCounts = (x: unknown): (0 | 1 | 2 | 3)[] => (Array.isArray(x) ? x.filter((v): v is 0 | 1 | 2 | 3 => v === 0 || v === 1 || v === 2 || v === 3) : []);

/** Fills defaults and drops unknown fields; null when the core shape (id, sol, start, hero) is invalid. */
export function normalizeDrill(x: unknown): Drill | null {
  if (!isObj(x) || typeof x.id !== 'string' || !x.id || !isObj(x.sol) || !isObj(x.start) || !isObj(x.hero)) return null;
  const sol = x.sol;
  if (!FAMILIES.includes(sol.family as Family) || !GAME_SLUGS.includes(sol.game as GameSlug)) return null;
  const depths = Array.isArray(sol.depths) ? sol.depths.filter((v): v is number => typeof v === 'number' && v > 0) : [];
  if (depths.length === 0) return null;
  const fmt = sol.fmt === 'mtt' ? 'mtt' : 'cash';
  const outSol: Drill['sol'] = { family: sol.family as Family, game: sol.game as GameSlug, fmt, depths };
  if (outSol.family === 'mw') outSol.seats = Math.max(3, Math.min(8, Math.round(num(sol.seats, 6))));
  if (outSol.family === 'hu') outSol.src = sol.src === 'pre' ? 'pre' : 'full';

  const st = x.start;
  let start: Drill['start'];
  if (st.kind === 'root') start = { kind: 'root' };
  else if (st.kind === 'line') start = { kind: 'line', tokens: strArr(st.tokens) };
  else if (st.kind === 'street' && STREETS.includes(st.street as Street)) {
    start = { kind: 'street', street: st.street as Street };
    const pt = strArr(st.potTypes);
    if (pt.length) start.potTypes = pt;
    const od = drawCounts(st.oppDraw);
    if (od.length) start.oppDraw = od;
  } else if (st.kind === 'spots') {
    const spots = Array.isArray(st.spots) ? st.spots.filter(isObj).filter((s) => typeof s.solKey === 'string').map((s) => {
      const o: DeckSpot = { solKey: s.solKey as string, tokens: strArr(s.tokens) };
      if (typeof s.rowKey === 'string') o.rowKey = s.rowKey;
      if (typeof s.hand === 'string') o.hand = s.hand;
      if (typeof s.seed === 'number') o.seed = s.seed;
      return o;
    }) : [];
    start = { kind: 'spots', spots };
  } else return null;

  const h = isObj(x.hands) ? x.hands : {};
  const m = isObj(x.mode) ? x.mode : {};
  const ds = isObj(x.display) ? x.display : {};
  const now = Date.now();
  const drill: Drill = {
    id: x.id, version: 1, name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 80) : 'Untitled drill',
    tags: strArr(x.tags).slice(0, 12), createdAt: num(x.createdAt, now), updatedAt: num(x.updatedAt, now),
    sol: outSol, start,
    hero: { seats: strArr(x.hero.seats), alternate: bool(x.hero.alternate, false) },
    hands: {
      classes: strArr(h.classes), closeOnly: bool(h.closeOnly, false), closeBb: num(h.closeBb, 0.05), mixedOnly: bool(h.mixedOnly, false),
      trimTop: Math.max(0, Math.round(num(h.trimTop, 0))), trimBottom: Math.max(0, Math.round(num(h.trimBottom, 0))), showClassLabel: bool(h.showClassLabel, false),
    },
    mode: {
      game: oneOf(m.game, ['spot', 'street', 'full'] as const, DRILL_MODE_DEFAULT.game),
      difficulty: oneOf(m.difficulty, ['simple', 'grouped', 'standard'] as const, DRILL_MODE_DEFAULT.difficulty),
      drawInput: oneOf(m.drawInput, ['count', 'cards'] as const, m.difficulty === 'standard' || m.difficulty == null ? 'cards' : 'count'),
      input: oneOf(m.input, ['actions', 'frequency'] as const, 'actions'),
      rng: oneOf(m.rng, ['off', 'high', 'low'] as const, 'off'),
      pauseAfter: oneOf(m.pauseAfter, ['each', 'mistake', 'never'] as const, 'mistake'),
      learning: bool(m.learning, false),
      autoNext: oneOf(m.autoNext, ['off', 'instant', '1s', '3s'] as const, 'off'),
      timebank: m.timebank === 15 || m.timebank === 30 ? m.timebank : 0,
      handsPerSession: m.handsPerSession === null ? null : Math.max(1, Math.min(1000, Math.round(num(m.handsPerSession, 25)))),
    },
    display: {
      hints: bool(ds.hints, false), resultsImmediately: bool(ds.resultsImmediately, false), showRng: bool(ds.showRng, false),
      showStreak: bool(ds.showStreak, true), showVillainRange: bool(ds.showVillainRange, false), showDrawOdds: bool(ds.showDrawOdds, false),
    },
  };
  if (typeof x.description === 'string' && x.description) drill.description = x.description.slice(0, 400);
  if (x.builtIn === true) drill.builtIn = true;
  if (isObj(x.villainFilter)) {
    const dc = drawCounts(x.villainFilter.drawCounts);
    if (dc.length) drill.villainFilter = { drawCounts: dc };
  }
  if (typeof h.range === 'string' && h.range.trim()) drill.hands.range = h.range.trim();
  const hidden = strArr(ds.hiddenInfo).filter((v): v is 'strategy' | 'ranges' | 'hand' | 'history' => ['strategy', 'ranges', 'hand', 'history'].includes(v));
  if (hidden.length) drill.display.hiddenInfo = hidden;
  return drill;
}

/** Catalog validation: reasons why a drill cannot be played as written (empty = playable). */
export function validateDrill(d: Drill, cat: CatalogApi | null): string[] {
  const reasons: string[] = [];
  const f = d.sol.family;
  if (d.start.kind === 'spots' && d.start.spots.length === 0) reasons.push('The spot list is empty');
  if (!cat || !cat.loaded(f)) return reasons;
  if (!cat.games(f).includes(d.sol.game)) reasons.push(`${d.sol.game} is not solved for this family`);
  else {
    const have = cat.depths(f, d.sol.game, d.sol.fmt, d.sol.seats);
    const miss = d.sol.depths.filter((x) => !have.includes(x));
    if (have.length === 0) reasons.push(`No ${d.sol.fmt} solutions for ${d.sol.game}`);
    else if (miss.length) reasons.push(`Depth ${miss.join(', ')}bb not solved (nearest are snapped)`);
  }
  return reasons;
}
