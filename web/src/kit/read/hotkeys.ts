// Strategy-reading hotkeys (SPEC §2.11, §2.3; WP3) as one hook the Study workspace (WP2) or a fixture mounts:
//   1 / Shift+1  cycle views (Strategy tab; from another tab `1` returns to Strategy when `onTab` is given)
//   2 / 3        Ranges / Composition (pressing again cycles Hero → Opp → Both / the selected action)
//   W            Matrix ↔ Table (Ranges: Graph ↔ Table)        L  pin / unpin the hovered (else pinned) class
//   E            expand the pinned (else hovered) class      S / Shift+S  cycle grouping All → Grouped → Simple → Graph
//   Space        size units bb ↔ % pot (FL: bb ↔ small bets)   Shift+Space  EV units bb ↔ % pot
//   F / P        focus / clear the filters
// Tile-focused keys (arrows, Enter, L, E, Esc inside the matrix / table) are handled by those widgets and
// preventDefault-ed, so the manager skips them.
import type { HotkeyBinding, StudyCtx, StudyTab } from '@contracts';
import { useHotkeys, usePrefs } from '@app';
import { nextGrouping } from './lib/model.ts';
import { getReadHover } from './lib/hover.ts';
import { focusFilters } from '../FilterPanel/index.tsx';
import { nextStudyView } from '../ViewMenu/index.tsx';
import { nextBreakdownAction } from '../BreakdownTab/index.tsx';

export interface ReadHotkeyOpts {
  tab: StudyTab;
  onTab?(t: StudyTab): void;
  /** Effective Matrix / Table mode (from `useMatrixMode`). */
  mode: 'm' | 't';
  onExpand?(rowKey: string): void;
  /** Ranges tab: `2` again cycles who; `W` toggles Graph ↔ Table. */
  onRangesWho?(): void;
  onRangesGraph?(): void;
  enabled?: boolean;
}

export function useReadHotkeys(ctx: StudyCtx, o: ReadHotkeyOpts): void {
  const { prefs, set } = usePrefs();
  const q = ctx.q;
  const fl = ctx.sol.family === 'td';
  const on = () => o.enabled !== false;
  const grouping = q.grouping ?? prefs.grouping;
  const unit = q.unit ?? (fl ? prefs.flUnit : prefs.sizeUnit);
  const target = () => getReadHover() ?? q.pinnedRow ?? null;
  const bindings: HotkeyBinding[] = [
    {
      id: 'study.view.next', keys: '1', label: 'Strategy tab · next view', group: 'Strategy', enabled: on,
      run: () => { if (o.tab !== 'strategy') o.onTab?.('strategy'); else ctx.setQuery({ view: nextStudyView(ctx, 1) }); },
    },
    { id: 'study.view.prev', keys: 'Shift+1', label: 'Previous view', group: 'Strategy', enabled: () => on() && o.tab === 'strategy', run: () => ctx.setQuery({ view: nextStudyView(ctx, -1) }) },
    {
      id: 'study.mode', keys: 'W', label: 'Matrix ↔ Table (Ranges: Graph ↔ Table)', group: 'Strategy', enabled: on,
      run: () => { if (o.tab === 'ranges' && o.onRangesGraph) o.onRangesGraph(); else ctx.setQuery({ mode: o.mode === 'm' ? 't' : 'm' }); },
    },
    {
      id: 'study.pin', keys: 'L', label: 'Pin / unpin the hovered class', group: 'Strategy', enabled: on,
      run: () => {
        const h = getReadHover();
        if (h && h !== q.pinnedRow) ctx.setQuery({ pinnedRow: h });
        else ctx.setQuery({ pinnedRow: q.pinnedRow ? undefined : h ?? undefined });
      },
    },
    { id: 'study.expand', keys: 'E', label: 'Expand the class (composition)', group: 'Strategy', enabled: () => on() && !!o.onExpand, run: () => { const k = q.pinnedRow ?? target(); if (k) o.onExpand?.(k); } },
    { id: 'study.grouping.next', keys: 'S', label: 'Actions: All → Grouped → Simple → Graph', group: 'Actions', enabled: on, run: () => ctx.setQuery({ grouping: nextGrouping(grouping, 1) }) },
    { id: 'study.grouping.prev', keys: 'Shift+S', label: 'Actions: previous grouping', group: 'Actions', enabled: on, run: () => ctx.setQuery({ grouping: nextGrouping(grouping, -1) }) },
    {
      id: 'study.units.size', keys: 'Space', label: fl ? 'Sizes: bb ↔ small bets' : 'Sizes: bb ↔ % pot', group: 'Actions', enabled: on,
      run: () => ctx.setQuery({ unit: fl ? (unit === 'sb' ? 'bb' : 'sb') : unit === 'pot' ? 'bb' : 'pot' }),
    },
    { id: 'study.units.ev', keys: 'Shift+Space', label: 'EV: bb ↔ % pot', group: 'Actions', enabled: on, run: () => set({ evUnit: prefs.evUnit === 'pot' ? 'bb' : 'pot' }) },
    {
      id: 'study.filters.focus', keys: 'F', label: 'Focus the filters', group: 'Filters', enabled: on,
      run: () => { ctx.setQuery({ detail: 'filters' }); requestAnimationFrame(() => requestAnimationFrame(() => focusFilters())); },
    },
    { id: 'study.filters.clear', keys: 'P', label: 'Clear the filters', group: 'Filters', enabled: () => on() && !!q.filter, run: () => ctx.setQuery({ filter: undefined }) },
  ];
  if (o.onTab) {
    bindings.push(
      { id: 'study.tab.ranges', keys: '2', label: 'Ranges (again: Hero → Opp → Both)', group: 'Tabs', enabled: on, run: () => { if (o.tab !== 'ranges') o.onTab?.('ranges'); else o.onRangesWho?.(); } },
      {
        id: 'study.tab.breakdown', keys: '3', label: 'Composition (again: next action)', group: 'Tabs', enabled: on,
        run: () => { if (o.tab !== 'breakdown') o.onTab?.('breakdown'); else { const k = nextBreakdownAction(ctx, 1); if (k) ctx.setQuery({ actionFilter: [k] }); } },
      },
    );
  }
  useHotkeys('study', bindings, [o.tab, o.mode, q.view, q.pinnedRow, grouping, unit, prefs.evUnit, q.filter]);
}
