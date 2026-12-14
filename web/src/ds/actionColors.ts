// Action, draw, grade and data-scale colours (SPEC §3.1.4, §3.1.5). This file and tokens.css are the ONLY places
// hex literals may appear (D20). `levelOf()` / `orderActions()` live in domain/units.ts; this module only maps a level
// to a token / hex and computes the ink. Owner: WP0a.
import type { ActionFamily, Grade } from '@contracts';

export type ThemeName = 'dark' | 'dark-cvd';

/** Hex values per token, per theme (must match tokens.css). */
export const ACTION_HEX: Record<ThemeName, Record<string, string>> = {
  dark: {
    '--act-fold': '#5b8fd9', '--act-check': '#4fae68', '--act-call': '#5fc27a', '--act-limp': '#8fd49c',
    '--act-agg-1': '#f6b2a6', '--act-agg-2': '#f2907f', '--act-agg-3': '#ef6a5e', '--act-agg-4': '#d9503f',
    '--act-agg-5': '#b83c2f', '--act-agg-6': '#922c22', '--act-allin': '#6e1d18',
    '--draw-0': '#e9b949', '--draw-1': '#c3a6f7', '--draw-2': '#9a74ea', '--draw-3': '#6a45c8',
  },
  'dark-cvd': {
    '--act-fold': '#7aa6e8', '--act-check': '#46c1d6', '--act-call': '#46c1d6', '--act-limp': '#46c1d6',
    '--act-agg-1': '#ffd1a1', '--act-agg-2': '#ffb26b', '--act-agg-3': '#ff9233', '--act-agg-4': '#e9741a',
    '--act-agg-5': '#bd560b', '--act-agg-6': '#93430a', '--act-allin': '#5e2a06',
    '--draw-0': '#f5e17a', '--draw-1': '#e3a5e0', '--draw-2': '#c06fc0', '--draw-3': '#8b3f8f',
  },
};

export const INK_DARK = '#0b0f16';
export const INK_LIGHT = '#ffffff';

/** Token of an action by family / level / key (§3.1.4). Level 7 = all-in. */
export function actionToken(a: { family: ActionFamily; level: number; key?: string }): string {
  switch (a.family) {
    case 'fold': return '--act-fold';
    case 'allin': return '--act-allin';
    case 'draw': return `--draw-${Math.max(0, Math.min(3, Math.round(a.level)))}`;
    case 'passive': {
      const k = (a.key ?? '').toLowerCase();
      if (k === 'check') return '--act-check';
      if (k === 'limp') return '--act-limp';
      return '--act-call';
    }
    case 'aggressive': {
      if (a.level >= 7) return '--act-allin';
      return `--act-agg-${Math.max(1, Math.min(6, Math.round(a.level || 3)))}`;
    }
  }
}

/** sRGB relative luminance (WCAG 2.x) of `#rrggbb`. */
export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 0;
  const ch = (h: string) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(m[1]) + 0.7152 * ch(m[2]) + 0.0722 * ch(m[3]);
}

/** Ink on a fill: dark `#0b0f16` when the fill's relative luminance > 0.2, else white (§3.1.4; supersedes the fixed ink). */
export function inkFor(hex: string): string {
  return relativeLuminance(hex) > 0.2 ? INK_DARK : INK_LIGHT;
}

export interface ActionFill { token: string; color: string; hex: string; ink: string }

/** Fill colour (`var(--token)`), its hex for the theme, and the ink to use on it. */
export function actionFill(a: { family: ActionFamily; level: number; key?: string }, theme: ThemeName = 'dark'): ActionFill {
  const token = actionToken(a);
  const hex = ACTION_HEX[theme][token] ?? ACTION_HEX.dark[token];
  return { token, color: `var(${token})`, hex, ink: inkFor(hex) };
}

/** Every fill/ink pair (for verify-contrast and the gallery). */
export function allActionFills(theme: ThemeName = 'dark'): ActionFill[] {
  return Object.entries(ACTION_HEX[theme]).map(([token, hex]) => ({ token, color: `var(${token})`, hex, ink: inkFor(hex) }));
}

// ───────────── grades (§3.1.5) ─────────────
export const GRADE_META: Record<Grade, { label: string; glyph: string; token: string; hex: string; outlined?: boolean }> = {
  best: { label: 'Best', glyph: '◆', token: '--grade-best', hex: '#3fd29b' },
  good: { label: 'Good', glyph: '✓', token: '--grade-good', hex: '#9ad9ae' },
  slip: { label: 'Slip', glyph: '≈', token: '--grade-slip', hex: '#e8c55a' },
  miss: { label: 'Miss', glyph: '✕', token: '--grade-miss', hex: '#f09a4a' },
  blunder: { label: 'Blunder', glyph: '⊘', token: '--grade-blunder', hex: '#ef5a5a' },
  off: { label: 'Off-strategy', glyph: '✕', token: '--grade-off', hex: '#d98a5a', outlined: true },
};

// ───────────── data scales ─────────────
const EV_STOPS: Record<ThemeName, [string, string, string]> = {
  dark: ['#e87660', '#2a3142', '#3fbf8a'],
  'dark-cvd': ['#ff9233', '#2a3142', '#5c9dff'],
};
export const NEAR_EQUAL_HEX = '#1c2331';
export const SEQ_SCALE: readonly string[] = ['#1b2238', '#213a63', '#245a86', '#277b96', '#2f9a95', '#4db68a', '#86cd7a', '#c6dd6c', '#f0e56a'];
export const LEAK_HEX: Record<ThemeName, { high: string; low: string }> = {
  dark: { high: '#ef6a5e', low: '#5c9dff' },
  'dark-cvd': { high: '#ff9233', low: '#5c9dff' },
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
}
function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/**
 * EV diverging colour, 9 steps (4 negative, zero, 4 positive). `nearBand` (same unit as x) renders the
 * near-equal band as `--surface-3`.
 */
export function evColor(x: number, maxAbs: number, theme: ThemeName = 'dark', nearBand = 0): string {
  if (!Number.isFinite(x) || !(maxAbs > 0)) return EV_STOPS[theme][1];
  if (Math.abs(x) < nearBand) return NEAR_EQUAL_HEX;
  const t = Math.max(-1, Math.min(1, x / maxAbs));
  const step = Math.round(Math.abs(t) * 4) / 4;
  const [neg, zero, pos] = EV_STOPS[theme];
  return t < 0 ? mix(zero, neg, step) : mix(zero, pos, step);
}

/** Sequential colour for t ∈ [0, 1] (9 steps). */
export function seqColor(t: number): string {
  if (!Number.isFinite(t)) return SEQ_SCALE[0];
  const i = Math.round(Math.max(0, Math.min(1, t)) * (SEQ_SCALE.length - 1));
  return SEQ_SCALE[i];
}
