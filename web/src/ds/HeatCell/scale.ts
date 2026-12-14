// Heat-scale styling shared by HeatCell and the charts (SPEC §3.1.4 data scales). Pure; relative imports only. Owner: WP1.
// Fills are CSS custom properties (so `html.theme-cvd` swaps them). The ink of a step is the one of the two allowed
// inks (`#0b0f16` / `#ffffff`) whose WORST contrast over the step's fill in both themes is higher, so one ink is right
// whatever theme is active. `heatInkPairs()` lists every step × theme pair for `contrast.ts` / verify-contrast.
import { evColor, INK_DARK, INK_LIGHT, relativeLuminance, SEQ_SCALE, type ThemeName } from '../actionColors.ts';

export interface HeatStyle { background: string; color: string; step: number }

const THEMES: readonly ThemeName[] = ['dark', 'dark-cvd'];

function ratio(a: string, b: string): number {
  const x = relativeLuminance(a);
  const y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The allowed ink with the higher worst-case contrast over `fills`. */
function robustInk(fills: readonly string[]): string {
  const light = Math.min(...fills.map((f) => ratio(f, INK_LIGHT)));
  const dark = Math.min(...fills.map((f) => ratio(f, INK_DARK)));
  return light >= dark ? INK_LIGHT : INK_DARK;
}

/** Diverging steps −4 … +4 (index = step + 4). */
export const DIV_STEPS: readonly number[] = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

/** Hex fill of diverging step `step` (−4 … +4) in `theme` (same mix as the `color-mix` divStyle renders). */
export function divStepFill(step: number, theme: ThemeName): string {
  return evColor(step / 4, 1, theme);
}

const DIV_INK: readonly string[] = DIV_STEPS.map((st) => robustInk(THEMES.map((th) => divStepFill(st, th))));
// The sequential scale is the same in both themes (theme-cvd overrides no --seq-* token).
const SEQ_INK: readonly string[] = SEQ_SCALE.map((hex) => robustInk([hex]));

/** Ink on diverging step `step` (−4 … +4). */
export function divInk(step: number): string {
  return DIV_INK[Math.max(-4, Math.min(4, Math.round(step))) + 4];
}

/** Ink on sequential step `step` (0 … 8). */
export function seqInk(step: number): string {
  return SEQ_INK[Math.max(0, Math.min(SEQ_SCALE.length - 1, Math.round(step)))];
}

/** Sequential: t = (v − lo) / (hi − lo) mapped to the 9 `--seq-*` steps. `step` is 0..8. */
export function seqStyle(v: number, domain: [number, number] = [0, 1]): HeatStyle {
  const [lo, hi] = domain;
  const t = hi === lo ? 1 : (v - lo) / (hi - lo);
  const step = Math.round(Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (SEQ_SCALE.length - 1));
  return { background: `var(--seq-${step + 1})`, color: seqInk(step), step };
}

/**
 * Diverging (EV): 9 steps, −4…+4 (`step`), zero in the middle. `maxAbs` defaults to the larger |end| of the domain.
 * Uses `color-mix` of `--ev-neg` / `--ev-pos` with `--ev-zero` at 25 % steps.
 */
export function divStyle(v: number, domain: [number, number] = [-1, 1]): HeatStyle {
  const maxAbs = Math.max(Math.abs(domain[0]), Math.abs(domain[1]));
  if (!(maxAbs > 0) || !Number.isFinite(v)) return { background: 'var(--ev-zero)', color: divInk(0), step: 0 };
  const t = Math.max(-1, Math.min(1, v / maxAbs));
  const mag = Math.round(Math.abs(t) * 4);
  const step = t < 0 ? -mag : mag;
  const color = divInk(step);
  if (mag === 0) return { background: 'var(--ev-zero)', color, step: 0 };
  const end = t < 0 ? 'var(--ev-neg)' : 'var(--ev-pos)';
  return { background: mag === 4 ? end : `color-mix(in srgb, ${end} ${mag * 25}%, var(--ev-zero))`, color, step };
}

/** Every heat-scale fill / ink pair HeatCell draws: 9 EV steps and 9 sequential steps, both themes. */
export function heatInkPairs(): { theme: ThemeName; name: string; fill: string; ink: string }[] {
  const out: { theme: ThemeName; name: string; fill: string; ink: string }[] = [];
  for (const theme of THEMES) {
    for (const st of DIV_STEPS) out.push({ theme, name: `--ev step ${st > 0 ? '+' : ''}${st}`, fill: divStepFill(st, theme), ink: divInk(st) });
    SEQ_SCALE.forEach((hex, i) => out.push({ theme, name: `--seq-${i + 1}`, fill: hex, ink: seqInk(i) }));
  }
  return out;
}
