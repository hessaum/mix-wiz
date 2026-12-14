// React contexts behind the `@app` hooks (SPEC §4.1). Provided by AppShell; types in contracts/app.ts. Owner: WP0a.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type {
  CatalogApi, Family, HotkeyBinding, HotkeyRegistryApi, HotkeyScope, MemoryApi, OmniboxProvider, PrefsApi, RouterApi, ToastApi,
} from '@contracts';
import { ensureFamily, getCatalog, subscribeCatalog } from '../../data/catalog.ts';
import type { HistoryStore } from '../../contracts/practice.ts';
import type { HotkeyManager } from '../hotkeys.ts';
import { historyStore } from './history.ts';

export const RouterCtx = createContext<RouterApi | null>(null);
export const PrefsCtx = createContext<PrefsApi | null>(null);
export const MemoryCtx = createContext<MemoryApi | null>(null);
export const ToastCtx = createContext<ToastApi | null>(null);
export const HotkeysCtx = createContext<HotkeyManager | null>(null);

/** The page's HistoryStore; the default is the shared lazy facade (a gallery / test may provide another). */
export const HistoryCtx = createContext<HistoryStore>(historyStore);

export interface OmniboxRegistry { register(p: OmniboxProvider): () => void; providers(): OmniboxProvider[] }
export const OmniboxCtx = createContext<OmniboxRegistry | null>(null);

function need<T>(v: T | null, name: string): T {
  if (v == null) throw new Error(`${name} must be used inside <AppShell>`);
  return v;
}

/** Route, globals, navigate, href, lastApplied (§1.3). */
export function useRouter(): RouterApi { return need(useContext(RouterCtx), 'useRouter'); }
/** `{ prefs, set(partial) }` (§1.4). */
export function usePrefs(): PrefsApi { return need(useContext(PrefsCtx), 'usePrefs'); }
/** `{ memory, set(partial) }` (§1.4). */
export function useMemory(): MemoryApi { return need(useContext(MemoryCtx), 'useMemory'); }
/** Toasts (`show` returns an id; `dismiss(id)`). */
export function useToast(): ToastApi { return need(useContext(ToastCtx), 'useToast'); }
/** The page-wide HistoryStore (§1.4): one instance shared by Practice, Review, Home and Settings. */
export function useHistoryStore(): HistoryStore { return useContext(HistoryCtx); }

/**
 * Registers bindings in a scope while mounted (§2.11). The latest `bindings` array is always used, so handlers may
 * close over fresh state; `deps` is accepted for API compatibility and only refreshes the `?` overlay listing.
 * The route's scope ('study', 'practice', …) is active while the route is mounted; 'modal' bindings are the only
 * ones that fire while an overlay is open.
 */
export function useHotkeys(scope: HotkeyScope, bindings: HotkeyBinding[], deps?: unknown[]): void {
  const mgr = useContext(HotkeysCtx);
  const ref = useRef(bindings);
  useLayoutEffect(() => { ref.current = bindings; });
  const depKey = deps ? deps.map((d) => (typeof d === 'object' ? '' : String(d))).join('|') : '';
  useEffect(() => {
    if (!mgr) return;
    return mgr.register(scope, () => ref.current);
  }, [mgr, scope, depKey]);
}

/** Settings › Keyboard: the registry listing and JSON import / export of overrides. */
export function useHotkeyRegistry(): HotkeyRegistryApi {
  const mgr = need(useContext(HotkeysCtx), 'useHotkeyRegistry');
  const version = useSyncExternalStore(
    (cb) => mgr.subscribeRegistry(cb),
    () => `${mgr.preset}|${mgr.declared().map((l) => `${l.id}=${l.keys}`).join(',')}`,
  );
  return useMemo<HotkeyRegistryApi>(() => ({
    list: () => mgr.list(),
    declared: () => mgr.declared(),
    declare: (scope, bindings) => mgr.declare(scope, bindings),
    effectiveKeys: (id, defaultKeys) => mgr.effectiveKeys({ id, keys: defaultKeys }),
    overrides: { ...mgr.overrides },
    exportJson: () => mgr.exportJson(),
    importJson: (json: string) => mgr.importJson(json),
  }), [mgr, version]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ───────────── catalog ─────────────
let catalogVersion = 0;
const catalogSubs = new Set<() => void>();
let catalogHooked = false;
function hookCatalog(): void {
  if (catalogHooked) return;
  catalogHooked = true;
  subscribeCatalog(() => { catalogVersion++; catalogSubs.forEach((cb) => cb()); });
}
function subscribeVersion(cb: () => void): () => void {
  hookCatalog();
  catalogSubs.add(cb);
  return () => { catalogSubs.delete(cb); };
}
const getVersion = () => catalogVersion;

/** A fresh delegating view per catalog version, so `useMemo` deps on the catalog update when manifests load. */
function catalogView(): CatalogApi {
  const c = getCatalog();
  return {
    loaded: (f) => c.loaded(f),
    list: (f, filter) => c.list(f, filter),
    has: (sol) => c.has(sol),
    games: (f) => c.games(f),
    fmts: (f, g, seats) => c.fmts(f, g, seats),
    depths: (f, g, fmt, seats) => c.depths(f, g, fmt, seats),
    seats: (g) => c.seats(g),
  };
}

/** Triggers the family manifests (once) and returns the live catalog, re-rendering when any family loads (§4.1). */
export function useCatalog(f: Family | Family[]): CatalogApi {
  const key = Array.isArray(f) ? f.join(',') : f;
  useEffect(() => {
    for (const fam of key.split(',')) if (fam) ensureFamily(fam as Family).catch(() => {});
  }, [key]);
  const version = useSyncExternalStore(subscribeVersion, getVersion);
  return useMemo(() => { void version; return catalogView(); }, [version]);
}

/** Registers an omnibox result provider while mounted (§2.1). */
export function useOmniboxProvider(p: OmniboxProvider): void {
  const reg = useContext(OmniboxCtx);
  const ref = useRef(p);
  useLayoutEffect(() => { ref.current = p; });
  useEffect(() => {
    if (!reg) return;
    return reg.register({ id: p.id, search: (q, ctx) => ref.current.search(q, ctx) });
  }, [reg, p.id]);
}
