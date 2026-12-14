// FROZEN CONTRACT (SPEC §4.2) — hook contracts for `@app` (§4.1). Written verbatim by WP0a.
import type { Family, GameSlug } from './ids.ts';
import type { Route, RouterApi } from './route.ts';
import type { Prefs, Memory } from './prefs.ts';
import type { CatalogApi } from './data.ts';
import type { ToastApi } from './ui.ts';
import type { ComponentType } from 'react';

export interface PrefsApi { prefs: Prefs; set(p: Partial<Prefs>): void }
export interface MemoryApi { memory: Memory; set(m: Partial<Memory>): void }
export type HotkeyScope = 'global' | 'study' | 'practice' | 'review' | 'lab' | 'reports' | 'modal';
export interface HotkeyBinding { id: string; keys: string /* e.g. 'Shift+ArrowUp', 'g s' */; label: string; group: string; run(e: KeyboardEvent): void; enabled?(): boolean }
export interface OmniboxResult { id: string; group: 'hand' | 'class' | 'spot' | 'solution' | 'command'; title: string; subtitle?: string; to?: Route; run?(): void }
export interface OmniboxProvider { id: string; search(q: string, ctx: { route: Route; game: GameSlug }): OmniboxResult[] | Promise<OmniboxResult[]> }
export interface AppHooks { useRouter(): RouterApi; usePrefs(): PrefsApi; useMemory(): MemoryApi; useToast(): ToastApi;
  useHotkeys(scope: HotkeyScope, bindings: HotkeyBinding[], deps?: unknown[]): void; useCatalog(f: Family | Family[]): CatalogApi; useOmniboxProvider(p: OmniboxProvider): void }

// ── WP0a additions (not part of the §4.2 text; extension points used by the shell) ──
/** Module shape of every lazily loaded route (`src/routes/<area>/index.tsx`). */
export interface RouteModule { default: ComponentType }
/** Module shape of every gallery fixture set (`src/ds/__gallery/index.tsx`, `src/kit/<pkg>/__fixtures__/index.tsx`). */
export interface FixtureModule { default: ComponentType }
/** One entry of the hotkey registry as listed by `?` and Settings › Keyboard. */
export interface HotkeyListing { id: string; scope: HotkeyScope; keys: string; defaultKeys: string; label: string; group: string }
/** A binding's metadata without its handler (a static table, or a scope that is not mounted). */
export type HotkeyDeclaration = Pick<HotkeyBinding, 'id' | 'keys' | 'label' | 'group'>;
export interface HotkeyRegistryApi {
  /** Bindings registered (mounted, or seen earlier this session), with effective keys. */
  list(): HotkeyListing[];
  /** `list()` plus every binding declared with `declare` (Settings › Keyboard), with effective keys. */
  declared(): HotkeyListing[];
  /** Declares bindings of a scope without handlers, so they are listed (and checked for conflicts) while not mounted. */
  declare(scope: HotkeyScope, bindings: HotkeyDeclaration[]): void;
  /** Keys of a binding id after the JSON overrides and the active preset (default / legacy). */
  effectiveKeys(id: string, defaultKeys: string): string;
  overrides: Record<string, string>;
  exportJson(): string;
  importJson(json: string): { ok: true; count: number } | { ok: false; reason: string };
}

/**
 * Practice hotkey binding ids (§2.9.8). WP5 registers its table-step bindings under exactly these ids (scope
 * 'practice') with the default keys below, so the Legacy preset (Settings › Practice) and user overrides can remap them.
 */
export const PRACTICE_HOTKEYS = {
  fold: { id: 'practice.fold', keys: 'F' },
  call: { id: 'practice.call', keys: 'C' },        // check / call
  raise: { id: 'practice.raise', keys: 'R' },      // bet / raise (opens sizes; legacy: smallest size)
  allin: { id: 'practice.allin', keys: 'A' },
  pat: { id: 'practice.pat', keys: 'P' },
  next: { id: 'practice.next', keys: 'Space' },
  nextN: { id: 'practice.next.n', keys: 'N' },
  rewind: { id: 'practice.rewind', keys: 'Z' },
  study: { id: 'practice.study', keys: 'S' },      // Study this spot
  reveal: { id: 'practice.reveal', keys: 'H' },
  info: { id: 'practice.info', keys: 'I' },
  close: { id: 'practice.close', keys: 'Escape' },
} as const;
