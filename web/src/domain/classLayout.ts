// Per-game 2-D class layouts (SPEC §2.3.2, D14). Pure module. Owner: WP0b.
// Layouts are keyed by row key and validated against the solution's actual rows; any mismatch falls back to the ladder
// (one column, rows in data order) with a console.warn. `verify-layouts` fails CI when a shipped file would fall back.
import type { GameSlug } from '../contracts/ids.ts';
import type { ClassLayout } from '../contracts/data.ts';
import { POST_AXES } from './postLabels.ts';

interface LayoutDef { rows: number; cols: number; cells: (string | null)[]; rowLabels?: string[]; colLabels?: string[] }

const pre = (n: number) => Array.from({ length: n }, (_, i) => `pre${i}`);
const post = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);

const PRE_LAYOUTS: Partial<Record<GameSlug, LayoutDef>> = {
  deuce: {
    rows: 3, cols: 4,
    cells: ['pat7', 'pat8', 'pat9', 'pat10', 'draw1_7', 'draw1_8', 'draw1_9', 'draw1_10', 'draw2_strong', 'draw2_weak', 'draw3_plus', null],
    rowLabels: ['Pat', '1-card', '2-card / 3+'], colLabels: ['7', '8', '9', '10'],
  },
  a5: {
    rows: 3, cols: 5,
    cells: ['pat6', 'pat7', 'pat8', 'pat9', 'pat10', 'draw1_6', 'draw1_7', 'draw1_8', 'draw1_rough', null, 'draw2_strong', 'draw2_weak', 'draw3_plus', null, null],
    rowLabels: ['Pat', '1-card', '2-card / 3+'], colLabels: ['6', '7', '8', '9', '10'],
  },
  high: {
    rows: 2, cols: 6,
    cells: ['quads_fh', 'pat_flush_straight', 'trips', 'two_pair', 'high_pair', 'low_pair', 'flush_draw', 'oesd', 'gutshot', 'two_broadway', 'trash', null],
    rowLabels: ['Made', 'Draws'],
  },
  badeucy: { rows: 4, cols: 3, cells: pre(12), rowLabels: ['Strong low', 'Medium low', 'Low draw', 'Trash'], colLabels: ['Badugi', '3-badugi', 'Weak'] },
  badacey: { rows: 4, cols: 3, cells: pre(12), rowLabels: ['Strong low', 'Medium low', 'Low draw', 'Trash'], colLabels: ['Badugi', '3-badugi', 'Weak'] },
  archie: { rows: 4, cols: 3, cells: pre(12), rowLabels: ['Made 6-low', '1-card to 6', '2-card to 6', 'Weak low'], colLabels: ['Made high', 'Pair', 'No pair'] },
};

function postLayout(game: GameSlug): LayoutDef | null {
  if (game === 'deuce' || game === 'a5' || game === 'high') return { rows: 2, cols: 5, cells: post(10), rowLabels: ['Best', 'Weaker'] };
  const ax = POST_AXES[game];
  if (ax) return { rows: ax.rows.length, cols: ax.cols.length, cells: post(ax.rows.length * ax.cols.length), rowLabels: [...ax.rows], colLabels: [...ax.cols] };
  return null; // badugi: ladder
}

function ladder(rowKeys: readonly string[], hide: ReadonlySet<string>): ClassLayout {
  return { rows: rowKeys.length, cols: 1, cells: rowKeys.map((k) => (hide.has(k) ? null : k)), kind: 'ladder' };
}

/** Why a layout does not fit the rows (unknown or missing keys), or null when it fits. */
export function layoutMismatch(def: { cells: (string | null)[] }, rowKeys: readonly string[]): string | null {
  const cells = def.cells.filter((c): c is string => c != null);
  const keys = new Set(rowKeys);
  const unknown = cells.filter((c) => !keys.has(c));
  const missing = rowKeys.filter((k) => !cells.includes(k));
  if (!unknown.length && !missing.length && new Set(cells).size === cells.length) return null;
  return [unknown.length ? `unknown ${unknown.join(',')}` : '', missing.length ? `missing ${missing.join(',')}` : ''].filter(Boolean).join('; ') || 'duplicate keys';
}

/** True when the game has a declared 2-D layout in this space (no-2-D games use the ladder by design). */
export function hasGridLayout(game: GameSlug, space: 'pre' | 'post'): boolean {
  return space === 'pre' ? PRE_LAYOUTS[game] != null : postLayout(game) != null;
}

/**
 * Per-game 2-D class layout validated against the row keys; ladder fallback otherwise (D14).
 * `opts.hide` (e.g. impossible rows) turns those keys into empty cells (`null`), so hidden classes never render.
 */
export function classLayoutFor(game: GameSlug, space: 'pre' | 'post', rowKeys: readonly string[], opts?: { hide?: readonly string[]; warn?: boolean }): ClassLayout {
  const hide = new Set(opts?.hide ?? []);
  const def = space === 'pre' ? PRE_LAYOUTS[game] : postLayout(game);
  if (!def) return ladder(rowKeys, hide);
  const bad = layoutMismatch(def, rowKeys);
  if (bad) {
    if (opts?.warn !== false && typeof console !== 'undefined') console.warn(`[classLayout] ${game} ${space} layout does not match the rows (${bad}); using the ladder`);
    return ladder(rowKeys, hide);
  }
  return {
    rows: def.rows, cols: def.cols, kind: 'grid',
    cells: def.cells.map((c) => (c != null && hide.has(c) ? null : c)),
    rowLabels: def.rowLabels, colLabels: def.colLabels,
  };
}

/** Caption for ladder layouts of games without 2-D structure (§2.3.2 D14). */
export const LADDER_CAPTION = "this game's classes have no 2-D structure";
