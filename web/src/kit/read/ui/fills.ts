// Theme-aware action fills for the reading kit (colour via CSS var, ink via inkFor of the theme's hex; §3.1.4).
import { useMemo } from 'react';
import type { ActionView } from '@contracts';
import { usePrefs } from '@app';
import { actionFill, evColor, seqColor, type ActionFill, type ThemeName } from '@ds';

export function useTheme(): ThemeName {
  const { prefs } = usePrefs();
  return prefs.theme === 'dark-cvd' ? 'dark-cvd' : 'dark';
}

export function fillOf(a: Pick<ActionView, 'family' | 'level' | 'key'>, theme: ThemeName): ActionFill {
  return actionFill({ family: a.family, level: a.level, key: a.key.split(':')[0] }, theme);
}

export function useFills(actions: readonly ActionView[]): ActionFill[] {
  const theme = useTheme();
  return useMemo(() => actions.map((a) => fillOf(a, theme)), [actions, theme]);
}

/** Heat colours (data scales of §3.1.4); return hex values (inline style only, never a literal in CSS). */
export function heatSeq(t: number | null): string | null { return t == null || !Number.isFinite(t) ? null : seqColor(t); }
export function heatDiv(x: number | null, maxAbs: number, theme: ThemeName, nearBand = 0): string | null {
  return x == null || !Number.isFinite(x) ? null : evColor(x, maxAbs, theme, nearBand);
}
