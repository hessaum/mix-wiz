// Contrast helpers (SPEC §3.1.4 ink rule, §7.2 verify-contrast). Owner: WP1.
// Pure: relative imports only, so `node --test` and `node scripts/verify-contrast.ts` run it without a bundler.
import { ACTION_HEX, GRADE_META, inkFor, relativeLuminance, type ThemeName } from './actionColors.ts';
import { heatInkPairs } from './HeatCell/scale.ts';

export interface InkPair { theme: 'dark' | 'dark-cvd'; name: string; fill: string; ink: string }

const THEMES: readonly ThemeName[] = ['dark', 'dark-cvd'];

/** Normalises `#rgb` / `#rrggbb` (any case) to `#rrggbb`; null when it is not a hex colour. */
export function normalizeHex(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

/**
 * Every fill/ink pair of both themes: the betting and draw action fills (tokens `--act-*`, `--draw-*`), the grade
 * fills (`--grade-*`, used as chip backgrounds by GradeChip) and the data-scale steps HeatCell draws text on (9 EV
 * diverging steps `--ev step ±n`, 9 sequential steps `--seq-n`). The ink is the one the components use: `inkFor()` for
 * action / draw / grade fills, `divInk()` / `seqInk()` for the heat scales.
 */
export function allInkPairs(): InkPair[] {
  const out: InkPair[] = [];
  for (const theme of THEMES) {
    for (const [token, fill] of Object.entries(ACTION_HEX[theme])) {
      out.push({ theme, name: token, fill, ink: inkFor(fill) });
    }
    for (const g of Object.values(GRADE_META)) {
      out.push({ theme, name: g.token, fill: g.hex, ink: inkFor(g.hex) });
    }
  }
  out.push(...heatInkPairs());
  return out;
}

/** WCAG 2.x contrast ratio of two `#rrggbb` (or `#rgb`) colours, in [1, 21]. Throws on malformed input. */
export function contrastRatio(a: string, b: string): number {
  const x = normalizeHex(a);
  const y = normalizeHex(b);
  if (!x || !y) throw new Error(`contrastRatio: not a hex colour (${a}, ${b})`);
  const la = relativeLuminance(x);
  const lb = relativeLuminance(y);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Pairs below `min` (default 4.5:1), with their ratio; empty when everything passes. */
export function lowContrastPairs(min = 4.5): (InkPair & { ratio: number })[] {
  return allInkPairs().map((p) => ({ ...p, ratio: contrastRatio(p.fill, p.ink) })).filter((p) => p.ratio < min);
}
