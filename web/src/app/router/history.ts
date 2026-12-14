// History policy (SPEC §1.3.3, D5) + snapping hook-up (§1.3.4, D6). Pure and DOM-free: the React provider
// (app/router/RouterProvider.tsx) supplies an env over `window.history` / `location.hash`. Owner: WP0a.
//
// - navigate(): serialize → if it equals location.hash or lastWritten, do nothing; else set lastWritten and push or
//   replace. Push when the area, solution or line changes, or the Practice / Review (/ Lab / Library / Reports) page
//   changes; replace otherwise, and always for canonicalization, snapping and seed write-back.
// - applyLocation(): parse location.hash; if serialize(parsed) === lastWritten return; else dispatch and set lastWritten.
//   pushState / replaceState fire no events, so there is no loop.
// - lastApplied: the last valid route applied (resolved with no changes, or after a snap was applied). A snap's Undo
//   target is lastApplied when it belongs to the same area, else null (cold load, other area). lastApplied is updated
//   BEFORE onState fires, so RouterState.lastApplied is the route being shown once it is settled.
// - Every dispatch / navigate emits exactly one onState. A Study route whose family catalog is not ready yet is
//   emitted with `pending: true` (the provider keeps showing the previous settled route, or a loading frame on a cold
//   load, so no consumer mounts or fetches an unsnapped solution); resnap() emits the settled route afterwards.
// - Parser repairs and catalog snapping of one location are reported in ONE onSnap call (one toast).
// - Push policy extension (deliberate, beyond D5): besides D5's Practice / Review page changes, a change of the Lab
//   page, Library page, Reports kind / compared solutions (a, b) or Hand report (game, cards, sol) also pushes. The
//   Library › Quality row (`?file=`) is a highlight, like a pinned class: changing only it replaces.
// - entry: every dispatch / navigate sets a fresh RouteEntry ({ bare } from the parser's bare-area flag, or { bare: true,
//   from: 'nav' } for the nav-bar Study item; { bare: false, from: 'start-here' } for the Home card). A re-emit of the
//   same entry (resnap) keeps the object, so consumers can act once per entry by identity.
// - `from=practice` (Study › "← back to session", §2.9.4) is carried only within Study: navigate() drops it when the
//   solution changes, together with its session ref (`ps`).
import type { Family } from '../../contracts/ids.ts';
import type { EntryFrom, Global, Route, RouteEntry } from '../../contracts/route.ts';
import type { CatalogApi, SnapChange } from '../../contracts/data.ts';
import { sameSolution } from '../../domain/games.ts';
import { joinLine } from '../../domain/units.ts';
import { parseLocation, type ParseContext, type ParsedLocationEx } from './parse.ts';
import { serialize } from './serialize.ts';

export interface HistoryEnv {
  /** Current `location.hash` ('' when none). */
  hash(): string;
  push(hash: string): void;
  replace(hash: string): void;
}

export interface SnapDeps {
  /** True once the family's manifests have been requested and settled (loaded or failed). */
  ready(f: Family): boolean;
  catalog(): CatalogApi;
  resolve(cat: CatalogApi, sol: Extract<Route, { area: 'study' }>['sol']): { sol: Extract<Route, { area: 'study' }>['sol']; changes: SnapChange[] };
}

export interface RouterState {
  route: Route; global: Global; lastApplied: Route | null;
  /** How the current route was entered (fresh object per dispatch / navigate). */
  entry: RouteEntry;
  /** True while a Study route waits for its family catalog (not yet snapped). */
  pending?: boolean;
}

export interface RouterEvents {
  /** The visible route changed (from navigate, a location change, or a snap). */
  onState(s: RouterState): void;
  /** D8: unknown link opened Study. */
  onUnknown?(raw: string): void;
  /** D6: a route was snapped (parse fixes or catalog snapping). `undo` is null when no valid same-area route exists. */
  onSnap?(changes: SnapChange[], undo: Route | null): void;
  /** A study route needs its family's catalog (the provider calls ensureFamily, then resnap()). */
  onNeedFamily?(f: Family): void;
}

/** Globals carried by in-app navigation (determinism + fixtures); `seed`, `gallery`, `kit` are not. */
export function carriedGlobals(g: Global): Global {
  const out: Global = {};
  if (g.freeze) out.freeze = true;
  if (g.fixture) out.fixture = g.fixture;
  return out;
}

function pageKey(r: Route): string {
  switch (r.area) {
    case 'practice': return `${r.page}:${r.drillId ?? ''}:${r.drill ?? ''}`;
    case 'review': return `${r.page}:${r.handId ?? ''}`;
    case 'lab': return r.page;
    case 'library': return r.page;
    case 'reports': return `${r.kind}:${r.params.a ?? ''}:${r.params.b ?? ''}`;
    case 'hand': return `${r.game}:${r.cards}:${r.sol ?? ''}`;
    default: return '';
  }
}

/** D5: push when area, solution or line (or page) changes; replace otherwise. */
export function shouldPush(from: Route | null, to: Route): boolean {
  if (!from) return true;
  if (from.area !== to.area) return true;
  if (from.area === 'study' && to.area === 'study') {
    return !sameSolution(from.sol, to.sol) || joinLine(from.q.line) !== joinLine(to.q.line);
  }
  return pageKey(from) !== pageKey(to);
}

export class RouterCore {
  route: Route = { area: 'home' };
  /** Globals as written in the URL. */
  urlGlobal: Global = {};
  lastApplied: Route | null = null;
  lastWritten: string | null = null;
  entry: RouteEntry = { bare: false };
  private pendingSnap: { family: Family; undo: Route | null; fixes: SnapChange[] } | null = null;
  private env: HistoryEnv;
  private deps: SnapDeps;
  private events: RouterEvents;
  private ctx: () => ParseContext;

  constructor(env: HistoryEnv, deps: SnapDeps, events: RouterEvents, ctx: () => ParseContext = () => ({})) {
    this.env = env;
    this.deps = deps;
    this.events = events;
    this.ctx = ctx;
  }

  href(to: Route): string { return serialize(to, carriedGlobals(this.urlGlobal)); }

  private write(hash: string, replace: boolean): 'push' | 'replace' | 'none' {
    if (hash === this.env.hash() || hash === this.lastWritten) return 'none';
    this.lastWritten = hash;
    if (replace) { this.env.replace(hash); return 'replace'; }
    this.env.push(hash);
    return 'push';
  }

  private emit(pending = false): void {
    this.events.onState({ route: this.route, global: this.urlGlobal, lastApplied: this.lastApplied, entry: this.entry, ...(pending ? { pending: true } : {}) });
  }

  private undoFor(to: Route, explicit: Route | null | undefined): Route | null {
    if (explicit !== undefined) return explicit;
    const la = this.lastApplied;
    return la && la.area === to.area ? la : null;
  }

  /**
   * Runs catalog snapping for the current route when possible, reports parser `fixes` and catalog changes in one
   * onSnap call, updates lastApplied, then emits exactly once. A study route whose family catalog is not ready is
   * emitted as pending and finished by resnap().
   */
  private settle(undo: Route | null, fixes: SnapChange[] = []): void {
    const r = this.route;
    if (r.area !== 'study') {
      this.pendingSnap = null;
      this.lastApplied = r;
      if (fixes.length) this.events.onSnap?.(fixes, undo);
      this.emit();
      return;
    }
    const f = r.sol.family;
    if (!this.deps.ready(f)) {
      this.pendingSnap = { family: f, undo, fixes };
      this.emit(true);
      this.events.onNeedFamily?.(f);
      return;
    }
    this.pendingSnap = null;
    const cat = this.deps.catalog();
    const res = cat.loaded(f) ? this.deps.resolve(cat, r.sol) : { sol: r.sol, changes: [] as SnapChange[] };
    if (res.changes.length) {
      const resolved: Route = { ...r, sol: res.sol };
      this.route = resolved;
      this.write(serialize(resolved, this.urlGlobal), true);
    }
    this.lastApplied = this.route;
    const all = [...fixes, ...res.changes];
    if (all.length) this.events.onSnap?.(all, undo);
    this.emit();
  }

  /** Re-runs a pending snap after a family's catalog became ready. */
  resnap(): void {
    const p = this.pendingSnap;
    if (!p || this.route.area !== 'study' || this.route.sol.family !== p.family) return;
    if (!this.deps.ready(p.family)) return;
    this.settle(p.undo, p.fixes);
  }

  /** Applies a parsed location (initial load, popstate, hashchange). */
  private dispatch(loc: ParsedLocationEx): void {
    const canonical = serialize(loc.route, loc.global);
    const undo = this.undoFor(loc.route, undefined);
    this.route = loc.route;
    this.urlGlobal = loc.global;
    this.entry = { bare: loc.bare != null };
    if (this.env.hash() !== canonical) {
      // legacy, bare area, non-canonical order, or repaired params: canonicalize in place
      this.lastWritten = canonical;
      this.env.replace(canonical);
    } else {
      this.lastWritten = canonical;
    }
    if (loc.unknown != null) this.events.onUnknown?.(loc.unknown);
    this.settle(undo, loc.fixes);
  }

  /** Reads location.hash. Returns true when the route was dispatched (false when guarded by lastWritten). */
  applyLocation(): boolean {
    const raw = this.env.hash();
    const parsed = parseLocation(raw, this.ctx());
    const s = serialize(parsed.route, parsed.global);
    if (s === this.lastWritten && raw === s) return false;
    this.dispatch(parsed);
    return true;
  }

  start(): void { this.applyLocation(); }

  /**
   * `opts.entry` marks where the navigation came from (nav-bar item, Home "Start here" card). A marked navigation to
   * the route already shown still emits (with the new entry), so e.g. a nav click on Study while in Study counts.
   */
  navigate(toIn: Route, opts: { replace?: boolean; snapUndo?: Route | null; entry?: EntryFrom } = {}): void {
    const to = dropFromPractice(this.route, toIn);
    const global = carriedGlobals(this.urlGlobal);
    const s = serialize(to, global);
    const undo = this.undoFor(to, opts.snapUndo);
    const push = !opts.replace && shouldPush(this.route, to);
    const wrote = this.write(s, !push);
    const entry: RouteEntry = opts.entry ? { bare: opts.entry === 'nav' && to.area === 'study', from: opts.entry } : { bare: false };
    if (wrote === 'none' && s === serialize(this.route, this.urlGlobal)) {
      if (!opts.entry) return;
      this.entry = entry;
      this.emit(!!this.pendingSnap);
      return;
    }
    this.route = to;
    this.urlGlobal = global;
    this.entry = entry;
    this.settle(undo);
  }
}

/** `from=practice` (+ `ps`) lives only within Study on the same solution (§2.9.4): drop it when the solution changes. */
export function dropFromPractice(from: Route, to: Route): Route {
  if (to.area !== 'study' || !(to.q.from || to.q.session) || from.area !== 'study' || sameSolution(from.sol, to.sol)) return to;
  const q = { ...to.q };
  delete q.from;
  delete q.session;
  return { ...to, q };
}
