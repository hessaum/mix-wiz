// Shell-internal UI state (omnibox, shortcut overlay, GameChip open requests). Not exported through `@app`. Owner: WP0a.
import { createContext, useContext } from 'react';
import type { Family, GameSlug, Route, SolutionId } from '@contracts';
import { defaultHuSrc, familySupports, parseLocation } from './shellDeps.ts';

export interface ShellUi {
  omniboxOpen: boolean;
  setOmniboxOpen(v: boolean): void;
  shortcutsOpen: boolean;
  setShortcutsOpen(v: boolean): void;
  /** Incremented to ask the GameChip to open (Alt+G, `>game`). */
  gameChipSignal: number;
  openGameChip(): void;
}

export const ShellUiCtx = createContext<ShellUi | null>(null);
export function useShellUi(): ShellUi {
  const v = useContext(ShellUiCtx);
  if (!v) throw new Error('useShellUi outside AppShell');
  return v;
}

/** Default Study entry for a family and the global game (unsupported games fall back to 2-7; snapping refines). */
export function familyDefault(f: Family, game: GameSlug): SolutionId {
  const g: GameSlug = familySupports(f, game) ? game : 'deuce';
  const base: SolutionId = { family: f, game: g, fmt: 'cash', depth: 100 };
  if (f === 'hu') base.src = defaultHuSrc(g, 'cash', 100);
  if (f === 'mw') base.seats = 6;
  return base;
}

/** The family's last Study route from memory (when it parses cleanly), else the family default. */
export function familyEntry(f: Family, game: GameSlug, lastHash: string | undefined): Route {
  if (lastHash) {
    const p = parseLocation(lastHash);
    if (p.route.area === 'study' && p.route.sol.family === f && p.fixes.length === 0) return p.route;
  }
  return { area: 'study', sol: familyDefault(f, game), q: { line: [], tab: 'strategy', view: 's', mode: null, scale: null } };
}
