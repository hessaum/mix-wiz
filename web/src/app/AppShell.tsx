// AppShell (SPEC §2.1, §4.1, §8.2 build 6): context providers for every `@app` hook, the chrome (TopNav with
// GameChip, BottomNav at xs, toasts, omnibox, `?` overlay), the lazy route outlet with an error boundary, the
// gallery (`?gallery=1`), and the global hotkeys. Owner: WP0a.
import { Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SCREEN_HOTKEYS, type HotkeyBinding, type Memory, type MemoryApi, type OmniboxProvider, type Prefs, type PrefsApi, type Route } from '@contracts';
import { HotkeysCtx, MemoryCtx, OmniboxCtx, PrefsCtx, useHotkeys, useMemory, usePrefs, useRouter, useToast, type OmniboxRegistry } from './api/context.tsx';
import { loadHistoryModule } from './api/history.ts';
import { createStore, readJson, safeStorage, writeJson } from './store/store.ts';
import { loadPrefs, savePrefs } from './store/prefs.ts';
import { applyRootClasses } from './rootClasses.ts';
import { loadMemory, saveMemory } from './store/memory.ts';
import { HOTKEYS_KEY, HotkeyManager, domHotkeyEnv } from './hotkeys.ts';
import { ToastProvider } from './Toasts.tsx';
import { RouterProvider, useRouterColdPending } from './router/RouterProvider.tsx';
import { hopGame } from './router/game.ts';
import { useSetGame } from './useSetGame.ts';
import { ShellUiCtx, familyEntry, useShellUi, type ShellUi } from './shellUi.ts';
import { TopNav } from './TopNav.tsx';
import { BottomNav } from './BottomNav.tsx';
import { Omnibox } from './Omnibox.tsx';
import { ShortcutOverlay } from './ShortcutOverlay.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { Gallery } from './gallery.tsx';
import { ROUTE_COMPONENTS } from './routes.tsx';
import { bootFrozen } from './env.ts';
import { installTestHooks, useHistoryFixtureReady } from './testHooks.ts';
import s from './AppShell.module.css';

const kv = safeStorage();

function PrefsProvider({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  const [store] = useState(() => createStore<Prefs>(loadPrefs(kv), (next, prev) => savePrefs(kv, next, prev)));
  const prefs = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => { applyRootClasses(prefs, frozen); }, [prefs, frozen]);
  // other tabs (legacy deckColors key included)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === 'mixwiz.prefs.v1' || e.key === 'deckColors') store.set(loadPrefs(kv)); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [store]);
  const api = useMemo<PrefsApi>(() => ({ prefs, set: (p) => store.set((prev) => ({ ...prev, ...p })) }), [prefs, store]);
  return <PrefsCtx.Provider value={api}>{children}</PrefsCtx.Provider>;
}

function MemoryProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createStore<Memory>(loadMemory(kv), (next) => saveMemory(kv, next)));
  const memory = useSyncExternalStore(store.subscribe, store.get);
  const api = useMemo<MemoryApi>(() => ({ memory, set: (m) => store.set((prev) => ({ ...prev, ...m })) }), [memory, store]);
  return <MemoryCtx.Provider value={api}>{children}</MemoryCtx.Provider>;
}

function HotkeysProvider({ children }: { children: ReactNode }) {
  const [mgr] = useState(() => {
    const m = new HotkeyManager(domHotkeyEnv);
    // Study, Review and Lab register their handlers only while mounted: declare their bindings now, so Settings ›
    // Keyboard lists them (and the JSON import checks them) before those screens are opened (§2.11)
    for (const t of SCREEN_HOTKEYS) m.declare(t.scope, t.bindings);
    const o = readJson(kv, HOTKEYS_KEY);
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      m.overrides = Object.fromEntries(Object.entries(o as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
    }
    return m;
  });
  const { prefs } = usePrefs();
  useLayoutEffect(() => { mgr.setPreset(prefs.hotkeyPreset); }, [mgr, prefs.hotkeyPreset]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { mgr.handle(e); };
    window.addEventListener('keydown', onKey);
    const unsub = mgr.subscribeRegistry(() => writeJson(kv, HOTKEYS_KEY, mgr.overrides));
    return () => { window.removeEventListener('keydown', onKey); unsub(); };
  }, [mgr]);
  return <HotkeysCtx.Provider value={mgr}>{children}</HotkeysCtx.Provider>;
}

function OmniboxRegistryProvider({ children }: { children: ReactNode }) {
  const [reg] = useState<OmniboxRegistry>(() => {
    const list: OmniboxProvider[] = [];
    return {
      register(p) { list.push(p); return () => { const i = list.indexOf(p); if (i >= 0) list.splice(i, 1); }; },
      providers: () => [...list],
    };
  });
  return <OmniboxCtx.Provider value={reg}>{children}</OmniboxCtx.Provider>;
}

function ShellUiProvider({ children }: { children: ReactNode }) {
  const [omniboxOpen, setOmniboxOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [gameChipSignal, setSignal] = useState(0);
  const ui = useMemo<ShellUi>(() => ({
    omniboxOpen, setOmniboxOpen, shortcutsOpen, setShortcutsOpen, gameChipSignal, openGameChip: () => setSignal((n) => n + 1),
  }), [omniboxOpen, shortcutsOpen, gameChipSignal]);
  return <ShellUiCtx.Provider value={ui}>{children}</ShellUiCtx.Provider>;
}

function useGlobalHotkeys(ui: ShellUi) {
  const { route, navigate } = useRouter();
  const { memory } = useMemory();
  const setGame = useSetGame();
  const game = route.area === 'study' ? route.sol.game : route.area === 'hand' ? route.game : memory.game;
  const go = (to: Route) => () => navigate(to);
  const bindings: HotkeyBinding[] = [
    { id: 'omnibox.open', keys: '/', label: 'Search (omnibox)', group: 'General', run: () => ui.setOmniboxOpen(true) },
    { id: 'omnibox.open.mod', keys: 'Mod+K', label: 'Search (omnibox)', group: 'General', run: () => ui.setOmniboxOpen(true) },
    { id: 'shortcuts.open', keys: '?', label: 'Keyboard shortcuts', group: 'General', run: () => ui.setShortcutsOpen(true) },
    { id: 'game.chip', keys: 'Alt+G', label: 'Choose the game', group: 'Game', run: () => ui.openGameChip() },
    {
      id: 'game.next', keys: 'Alt+ArrowDown', label: 'Next game', group: 'Game',
      run: () => setGame(hopGame(game, 1, route.area === 'study' ? route.sol.family : undefined)),
    },
    {
      id: 'game.prev', keys: 'Alt+ArrowUp', label: 'Previous game', group: 'Game',
      run: () => setGame(hopGame(game, -1, route.area === 'study' ? route.sol.family : undefined)),
    },
    { id: 'go.study', keys: 'g s', label: 'Go to Study', group: 'Go to', run: go(familyEntry('hu', memory.game, memory.lastByFamily.hu)) },
    { id: 'go.practice', keys: 'g p', label: 'Go to Practice', group: 'Go to', run: go({ area: 'practice', page: 'home' }) },
    { id: 'go.review', keys: 'g r', label: 'Go to Review', group: 'Go to', run: go({ area: 'review', page: 'hands', params: {} }) },
    { id: 'go.lab', keys: 'g l', label: 'Go to Lab', group: 'Go to', run: go({ area: 'lab', page: 'equity', params: { g: memory.game } }) },
  ];
  useHotkeys('global', bindings);
}

/**
 * History cap toasts (§2.9.8) for every area: a Review import or the fixture can prune too, not only Practice. The
 * store module loads lazily (§7.4); listeners attach as soon as it is in, before any write can reach the cap.
 */
function useHistoryCapToasts() {
  const toast = useToast();
  const { navigate } = useRouter();
  const nav = useRef(navigate);   // `navigate` changes identity per route; the subscription should not
  useLayoutEffect(() => { nav.current = navigate; });
  useEffect(() => {
    let off: (() => void) | null = null;
    let alive = true;
    const review = { label: 'Review hands', run: () => nav.current({ area: 'review', page: 'hands', params: {} }) };
    loadHistoryModule().then((m) => {
      if (!alive) return;
      const offPrune = m.onHistoryPrune(({ pruned, cap }) => toast.show({
        kind: 'warn', title: `History is full: removed the ${pruned === 1 ? 'oldest unstarred hand' : `${pruned.toLocaleString('en')} oldest unstarred hands`}`,
        body: `Practice keeps the latest ${cap.toLocaleString('en')} hands. Star hands in Review to keep them.`, action: review, ttlMs: 10000,
      }));
      const offNear = m.onHistoryNearCap(({ count, cap }) => toast.show({
        kind: 'warn', title: `History holds ${count.toLocaleString('en')} of ${cap.toLocaleString('en')} hands`,
        body: 'Past the cap the oldest unstarred hands are removed. Star hands in Review to keep them.', action: review, ttlMs: 10000,
      }));
      off = () => { offPrune(); offNear(); };
    }, () => {});
    return () => { alive = false; off?.(); };
  }, [toast]);
}

function useChord(): boolean {
  const mgr = useContext(HotkeysCtx);
  return useSyncExternalStore((cb) => mgr?.subscribeChord(cb) ?? (() => {}), () => mgr?.chordActive() ?? false);
}

function Outlet() {
  const { route, global } = useRouter();
  const coldPending = useRouterColdPending();
  const fixtureReady = useHistoryFixtureReady(!!global.freeze && global.fixture === 'history');
  if (global.gallery) return <Gallery kit={global.kit} />;
  if (coldPending || !fixtureReady) return <div className={s.loading} aria-busy="true" />;
  const Page = ROUTE_COMPONENTS[route.area];
  return (
    <ErrorBoundary key={route.area}>
      <Suspense fallback={<div className={s.loading} aria-busy="true" />}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  );
}

function Frame() {
  const ui = useShellUi();
  const chord = useChord();
  useGlobalHotkeys(ui);
  useHistoryCapToasts();
  return (
    <div className={s.shell}>
      <a className={s.skip} href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <TopNav />
      <main id="main" className={s.main} tabIndex={-1}>
        <Outlet />
      </main>
      <BottomNav />
      {chord && <div className={s.chord} role="status">g…</div>}
      <Omnibox open={ui.omniboxOpen} onClose={() => ui.setOmniboxOpen(false)} />
      <ShortcutOverlay open={ui.shortcutsOpen} onClose={() => ui.setShortcutsOpen(false)} />
    </div>
  );
}

export function AppShell() {
  const [frozen] = useState(bootFrozen);
  useEffect(() => { installTestHooks(frozen); }, [frozen]);
  return (
    <PrefsProvider frozen={frozen}>
      <MemoryProvider>
        <ToastProvider frozen={frozen}>
          <HotkeysProvider>
            <OmniboxRegistryProvider>
              <RouterProvider frozen={frozen}>
                <ShellUiProvider>
                  <Frame />
                </ShellUiProvider>
              </RouterProvider>
            </OmniboxRegistryProvider>
          </HotkeysProvider>
        </ToastProvider>
      </MemoryProvider>
    </PrefsProvider>
  );
}
