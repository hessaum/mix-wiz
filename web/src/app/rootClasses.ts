// Applies the prefs-driven root classes to <html> (`deck-2color`, `theme-cvd`, density, motion, hint visibility).
// Called before the first render by main.tsx (no flash) and on every prefs change by AppShell. Owner: WP0a.
import type { Prefs } from '@contracts';
import { rootClasses } from './store/prefs.ts';

export function applyRootClasses(p: Prefs, frozen: boolean): void {
  const systemReduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cls = rootClasses(p, { frozen, systemReduce });
  const el = document.documentElement;
  for (const [name, on] of Object.entries(cls)) el.classList.toggle(name, on);
}
