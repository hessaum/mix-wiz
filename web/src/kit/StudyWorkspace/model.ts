// Pure Study-shell model (SPEC §2.3.1, §2.3.4, §2.11, §2.13): tabs per family, default reports, layouts, panel presets,
// view cycling and breakpoints. Relative imports only (node --test). Owner: WP2.
import type { Family } from '../../contracts/ids.ts';
import type { Capabilities } from '../../contracts/node.ts';
import type { ReportKind, StudyTab, ViewMode } from '../../contracts/route.ts';
import type { Prefs } from '../../contracts/prefs.ts';
import type { SolutionId } from '../../contracts/ids.ts';

export interface TabDef { value: StudyTab; label: string; kbd: string; disabled?: string }

/** Family tab (5): rc → snow, td → summary; disabled elsewhere. */
export function familyTab(f: Family): StudyTab | null { return f === 'rc' ? 'snow' : f === 'td' ? 'summary' : null; }

export function tabsFor(f: Family, caps: Capabilities | null): TabDef[] {
  const has = (t: StudyTab) => !caps || caps.tabs.includes(t);
  const ft = familyTab(f);
  const out: TabDef[] = [
    { value: 'strategy', label: 'Strategy', kbd: '1' },
    { value: 'ranges', label: 'Ranges', kbd: '2', disabled: has('ranges') ? undefined : 'No ranges for this solution' },
    { value: 'breakdown', label: 'Composition', kbd: '3', disabled: has('breakdown') ? undefined : 'No composition for this solution' },
    { value: 'reports', label: 'Reports', kbd: '4' },
  ];
  if (ft) out.push({ value: ft, label: ft === 'snow' ? 'Snow' : 'Summary', kbd: '5', disabled: has(ft) || !caps ? undefined : 'Not in this file' });
  return out;
}

/** Tab for a digit key (1–5); null when not available for the family. */
export function tabForDigit(f: Family, d: number): StudyTab | null {
  switch (d) {
    case 1: return 'strategy';
    case 2: return 'ranges';
    case 3: return 'breakdown';
    case 4: return 'reports';
    case 5: return familyTab(f);
    default: return null;
  }
}

/** Default report of tab 4 (§1.1): hu full pots, hu pre / rc depth, mw positions, td streets. */
export function defaultReport(sol: SolutionId): ReportKind {
  if (sol.family === 'hu') return sol.src === 'full' ? 'pots' : 'depth';
  if (sol.family === 'mw') return 'positions';
  if (sol.family === 'td') return 'streets';
  return 'depth';
}

/** Order of `v=` views in the §2.3.4 table (pressing `1` cycles the enabled ones). */
export const VIEW_ORDER: ViewMode[] = ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'all', 'eq', 'eqr', 'imp', 'rng', 'diff'];

/** Next enabled view after `cur` (dir +1) or before it (−1); `cur` when none is enabled. */
export function cycleView(cur: ViewMode, enabled: (v: ViewMode) => boolean, dir: 1 | -1 = 1): ViewMode {
  const list = VIEW_ORDER.filter(enabled);
  if (!list.length) return cur;
  const i = list.indexOf(cur);
  if (i < 0) return list[0];
  return list[(i + dir + list.length) % list.length];
}

/** Views a family / capabilities pair supports at all (node-specific checks happen in the ViewMenu). */
export function viewEnabled(v: ViewMode, caps: Capabilities | null, hasBase: boolean): boolean {
  if (v === 's') return true;
  if (v === 'diff') return hasBase;
  return !!caps && caps.views.includes(v);
}

export const LAYOUTS: Prefs['layout'][] = ['split', 'split-m', 'focus', 'wide', 'wide-m'];
export const LAYOUT_LABEL: Record<Prefs['layout'], string> = {
  split: 'Split', 'split-m': 'Split (mirrored)', focus: 'Focus', wide: 'Wide', 'wide-m': 'Wide (mirrored)',
};
export function nextLayout(cur: Prefs['layout']): Prefs['layout'] {
  return LAYOUTS[(LAYOUTS.indexOf(cur) + 1) % LAYOUTS.length];
}
export const PANEL_PX: Record<Prefs['panelSize'], number> = { S: 280, M: 340, L: 420 };

export type Bp = 'xl' | 'lg' | 'md' | 'sm' | 'xs';
export function bpOf(w: number): Bp {
  if (w >= 1440) return 'xl';
  if (w >= 1180) return 'lg';
  if (w >= 900) return 'md';
  if (w >= 600) return 'sm';
  return 'xs';
}

/** Matrix or table: `w=` wins (`w=c`, the Card Matrix, renders in the matrix slot), else prefs (auto → table below
 *  600 px, §2.3.2). */
export function matrixOrTable(mode: 'm' | 't' | 'c' | null, pref: Prefs['matrixMode'], bp: Bp): 'm' | 't' {
  if (mode === 'c') return 'm';
  if (mode) return mode;
  if (pref !== 'auto') return pref;
  return bp === 'xs' ? 't' : 'm';
}

/**
 * Next `memory.panels` after a Split reports pane fractions `v` for `key` (§2.3.1). The Split gets the layout preset
 * as `defaultSizes`, so its reset (double-click / Enter) reports the preset: a report equal to the normalised preset
 * forgets the key (the S / M / L preset applies again, and follows later preset changes). Anything else, a drag or a
 * keyboard step, is stored (rounded to 1e-4). A keyboard step clamped at a limit is not reported by the Split at all,
 * so it never touches the stored width.
 */
export function panelSizesUpdate(panels: Readonly<Record<string, number[]>>, key: string, preset: readonly number[], v: readonly number[]): Record<string, number[]> {
  const next = { ...panels };
  const n = preset.length;
  if (v.length !== n || !v.every((x) => Number.isFinite(x) && x > 0)) return next;
  const sum = preset.reduce((a, b) => a + b, 0);
  const isPreset = sum > 0 && preset.every((x, i) => Math.abs(x / sum - v[i]) < 1e-4);
  if (isPreset) delete next[key];
  else next[key] = v.map((x) => Math.round(x * 10000) / 10000);
  return next;
}
