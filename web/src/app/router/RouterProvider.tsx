// React binding of RouterCore (SPEC §1.3.3–§1.3.5): popstate + hashchange → applyLocation, snapping toasts with Undo,
// unknown-link toast (D8), memory updates (§1.4), effective globals under freeze / webdriver (D17). Owner: WP0a.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { Family, Global, Memory, RouterApi, ToastApi } from '@contracts';
import { ensureFamily, getCatalog, resolveSolution } from '../../data/catalog.ts';
import { RouterCtx, useMemory, useToast } from '../api/context.tsx';
import { memoryAfterRoute } from '../store/memory.ts';
import { RouterCore, type HistoryEnv, type RouterState } from './history.ts';
import { parseLocation } from './parse.ts';
import { serialize } from './serialize.ts';

/**
 * Shell-internal: true while a cold-loaded Study route waits for its family catalog (nothing settled to show yet).
 * The outlet renders its loading frame instead of mounting the route with an unsnapped solution.
 */
const RouterColdPendingCtx = createContext(false);
export function useRouterColdPending(): boolean { return useContext(RouterColdPendingCtx); }

const browserEnv: HistoryEnv = {
  hash: () => window.location.hash,
  push: (h) => window.history.pushState(null, '', h),
  replace: (h) => window.history.replaceState(window.history.state, '', h),
};

interface Bindings {
  setState(s: RouterState): void;
  toast: ToastApi;
  memory(): Memory;
}

/** RouterCore plus the mutable bits it needs (ready families, latest React bindings), built once per provider. */
function createRouterRuntime() {
  const ready = new Set<Family>();
  let b: Bindings | null = null;
  const core: RouterCore = new RouterCore(
    browserEnv,
    { ready: (f) => ready.has(f), catalog: getCatalog, resolve: resolveSolution },
    {
      onState: (s) => b?.setState(s),
      onUnknown: (raw) => b?.toast.show({ kind: 'warn', title: `Unknown link ${raw} — opened Study` }),
      onSnap: (changes, undo) => {
        b?.toast.show({
          kind: 'info',
          title: `Snapped: ${changes.map((c) => c.reason).join('; ')}`,
          action: undo ? { label: 'Undo', run: () => core.navigate(undo) } : undefined,
        });
      },
      onNeedFamily: (f) => {
        ensureFamily(f).catch(() => {}).finally(() => { ready.add(f); core.resnap(); });
      },
    },
    () => ({ memory: b?.memory() }),
  );
  return { core, bind: (next: Bindings) => { b = next; } };
}

export function RouterProvider({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  const toast = useToast();
  const memoryApi = useMemory();
  const [raw, setRaw] = useState<RouterState>(() => {
    const p = parseLocation(window.location.hash);
    return { route: p.route, global: p.global, lastApplied: null, entry: { bare: p.bare != null }, pending: p.route.area === 'study' };
  });
  // the last settled state: consumers keep seeing it while a Study route waits for its catalog (§1.3.4)
  const [settled, setSettled] = useState<RouterState | null>(null);
  const setState = useMemo(() => (s: RouterState) => { setRaw(s); if (!s.pending) setSettled(s); }, []);
  const state = raw.pending && settled ? settled : raw;
  const coldPending = !!raw.pending && !settled;
  const [rt] = useState(createRouterRuntime);
  const core = rt.core;
  const mem = memoryApi.memory;
  useLayoutEffect(() => { rt.bind({ setState, toast, memory: () => mem }); }, [rt, setState, toast, mem]);

  useLayoutEffect(() => {
    core.start();
    const onLoc = () => { core.applyLocation(); };
    window.addEventListener('popstate', onLoc);
    window.addEventListener('hashchange', onLoc);
    return () => {
      window.removeEventListener('popstate', onLoc);
      window.removeEventListener('hashchange', onLoc);
    };
  }, [core]);

  // memory: last area, last Study line per family, game (§1.4). Globals are not stored.
  const { memory, set: setMemory } = memoryApi;
  useEffect(() => {
    if (coldPending) return;
    const next = memoryAfterRoute(memory, state.route, serialize(state.route, {}));
    if (next !== memory) setMemory(next);
  }, [state.route, coldPending]); // eslint-disable-line react-hooks/exhaustive-deps -- only route changes update memory

  const api = useMemo<RouterApi>(() => {
    const g: Global = { ...state.global };
    if (frozen) { g.freeze = true; if (g.seed == null) g.seed = 1; }
    return {
      route: state.route,
      global: g,
      lastApplied: state.lastApplied,
      entry: state.entry,
      navigate: (to, opts) => core.navigate(to, opts),
      href: (to) => core.href(to),
    };
  }, [state, core, frozen]);

  return (
    <RouterCtx.Provider value={api}>
      <RouterColdPendingCtx.Provider value={coldPending}>{children}</RouterColdPendingCtx.Provider>
    </RouterCtx.Provider>
  );
}
