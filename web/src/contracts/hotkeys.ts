// Hotkey declarations of the screens whose bindings exist only while they are mounted (Study, Review, Lab; SPEC §2.11).
// The shell declares every table to the hotkey registry at app start (`HotkeyRegistryApi.declare`), so Settings ›
// Keyboard and the JSON import conflict check know every binding before those screens are opened. Ids, keys and labels
// must match the `useHotkeys` calls of `source` (checked by routes/settings/bindings.test.ts). Bindings of different
// pages of one scope may share keys (Escape on Review › Hands and › Leaks): the registry rejects only conflicts that an
// override or the preset introduces. Data only.
import type { HotkeyDeclaration, HotkeyScope } from './app.ts';

export interface ScreenHotkeyTable {
  scope: HotkeyScope;
  /** Source file (relative to src/) that registers these bindings with `useHotkeys`. */
  source: string;
  bindings: HotkeyDeclaration[];
}

const studyTabs: HotkeyDeclaration[] = [1, 2, 3, 4, 5].flatMap((d) => [
  { id: `study.tab${d}`, keys: String(d), label: `Tab ${d} (again: cycle)`, group: 'Study' },
  { id: `study.tab${d}.rev`, keys: `Shift+${d}`, label: `Tab ${d}: cycle back`, group: 'Study' },
]);

export const SCREEN_HOTKEYS: readonly ScreenHotkeyTable[] = [
  {
    scope: 'study', source: 'kit/StudyWorkspace/StudyPage.tsx', bindings: [
      ...studyTabs,
      { id: 'study.picker', keys: 'o', label: 'Solution picker', group: 'Study' },
      { id: 'study.depthUp', keys: 'ArrowUp', label: 'Deeper stack (line kept)', group: 'Study' },
      { id: 'study.depthDown', keys: 'ArrowDown', label: 'Shallower stack (line kept)', group: 'Study' },
      { id: 'study.seatsNext', keys: 'Alt+ArrowRight', label: 'More seats (multiway)', group: 'Study' },
      { id: 'study.seatsPrev', keys: 'Alt+ArrowLeft', label: 'Fewer seats (multiway)', group: 'Study' },
      { id: 'study.fmt', keys: 'Shift+F', label: 'Toggle format', group: 'Study' },
      { id: 'study.src', keys: 'Shift+S', label: 'Toggle source (heads-up)', group: 'Study' },
      { id: 'study.spots', keys: 'j', label: 'Spot finder', group: 'Study' },
      { id: 'study.grouping', keys: 's', label: 'Action grouping', group: 'Study' },
      { id: 'study.units', keys: 'Space', label: 'Size units', group: 'Study' },
      { id: 'study.evUnits', keys: 'Shift+Space', label: 'EV units', group: 'Study' },
      { id: 'study.max', keys: 'q', label: 'Maximize matrix', group: 'Study' },
      { id: 'study.layout', keys: 'Shift+Q', label: 'Cycle layout', group: 'Study' },
      { id: 'study.mode', keys: 'w', label: 'Matrix / table', group: 'Study' },
      { id: 'study.panel', keys: 'i', label: 'Toggle right panel', group: 'Study' },
      { id: 'study.train', keys: 't', label: 'Train this spot', group: 'Study' },
      { id: 'study.link', keys: 'y', label: 'Copy link', group: 'Study' },
      { id: 'study.cmp', keys: 'c', label: 'Compare EV', group: 'Study' },
      { id: 'study.diff', keys: 'Shift+C', label: 'Diff vs this node', group: 'Study' },
      { id: 'study.pin', keys: 'l', label: 'Pin class', group: 'Study' },
      { id: 'study.expand', keys: 'e', label: 'Expand pinned class', group: 'Study' },
      { id: 'study.drawlab', keys: 'd', label: 'Draw Lab', group: 'Study' },
      { id: 'study.hand', keys: 'h', label: 'Pick exact hand', group: 'Study' },
      { id: 'study.filters', keys: 'f', label: 'Focus filters', group: 'Study' },
      { id: 'study.clearFilters', keys: 'p', label: 'Clear filters', group: 'Study' },
      { id: 'study.random', keys: 'r', label: 'Random line', group: 'Study' },
      { id: 'study.back', keys: 'Backspace', label: 'Back one action', group: 'Study' },
      { id: 'study.back2', keys: '[', label: 'Back one action', group: 'Study' },
      { id: 'study.forward', keys: ']', label: 'Forward', group: 'Study' },
      { id: 'study.root', keys: 'Home', label: 'Root', group: 'Study' },
      { id: 'study.esc', keys: 'Escape', label: 'Restore / unpin / clear filter', group: 'Study' },
    ],
  },
  {
    scope: 'study', source: 'kit/draw/OppDrawSelector.tsx', bindings: [
      { id: 'study.oppdraw.next', keys: 'Shift+ArrowDown', label: 'Opponent draw count: next', group: 'Draw' },
      { id: 'study.oppdraw.prev', keys: 'Shift+ArrowUp', label: 'Opponent draw count: previous', group: 'Draw' },
      { id: 'study.owndraw.next', keys: 'Shift+ArrowRight', label: 'Other player’s draw count: next', group: 'Draw' },
      { id: 'study.owndraw.prev', keys: 'Shift+ArrowLeft', label: 'Other player’s draw count: previous', group: 'Draw' },
    ],
  },
  {
    scope: 'study', source: 'kit/family/TdSummary.tsx', bindings: [
      { id: 'td.summary.next', keys: 'ArrowRight', label: 'Next street (TD streets)', group: 'Triple Draw' },
      { id: 'td.summary.prev', keys: 'ArrowLeft', label: 'Previous street (TD streets)', group: 'Triple Draw' },
    ],
  },
  {
    scope: 'review', source: 'routes/review/HandsPage.tsx', bindings: [
      { id: 'review.next', keys: 'j', label: 'Next hand', group: 'Review' },
      { id: 'review.prev', keys: 'k', label: 'Previous hand', group: 'Review' },
      { id: 'review.expand', keys: 'l', label: 'Expand the hand sidebar', group: 'Review' },
      { id: 'review.copyLink', keys: 'y', label: 'Copy the hand link', group: 'Review' },
      { id: 'review.close', keys: 'Escape', label: 'Close the hand', group: 'Review' },
      { id: 'review.star', keys: 'Shift+8', label: 'Star / unstar the hand (*)', group: 'Review' },
      { id: 'review.stepNext', keys: 'ArrowRight', label: 'Next decision of the hand', group: 'Review' },
      { id: 'review.stepPrev', keys: 'ArrowLeft', label: 'Previous decision of the hand', group: 'Review' },
      { id: 'review.study', keys: 's', label: 'Study this spot', group: 'Review' },
    ],
  },
  {
    scope: 'review', source: 'routes/review/LeaksPage.tsx', bindings: [
      { id: 'review.leaks.close', keys: 'Escape', label: 'Close the drill-down', group: 'Review' },
      { id: 'review.leaks.mode', keys: 'r', label: 'Relative / Absolute', group: 'Review' },
    ],
  },
  {
    scope: 'lab', source: 'routes/lab/EquityPage.tsx', bindings: [
      { id: 'lab.run', keys: 'Enter', label: 'Run', group: 'Lab' },
      { id: 'lab.stop', keys: 'Escape', label: 'Stop the run', group: 'Lab' },
      ...[1, 2, 3, 4, 5, 6].map((k) => ({ id: `lab.focus${k}`, keys: String(k), label: `Focus player ${k}`, group: 'Lab' })),
      { id: 'lab.picker', keys: 'H', label: 'Card picker for the focused player', group: 'Lab' },
      { id: 'lab.library', keys: 'L', label: 'Range library', group: 'Lab' },
      { id: 'lab.view', keys: 'W', label: 'Graph / table', group: 'Lab' },
      { id: 'lab.link', keys: 'Y', label: 'Copy link', group: 'Lab' },
    ],
  },
  {
    scope: 'lab', source: 'routes/hand/index.tsx', bindings: [
      { id: 'hand.link', keys: 'Y', label: 'Copy link to this hand', group: 'Hand report' },
    ],
  },
];
