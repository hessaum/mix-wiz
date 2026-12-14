// Number formatting shared by the draw toolkit and the family panels (WP4). Pure.
import { fmtPct0 } from '../../../domain/units.ts';

/** 0.399 → "39.9%" (dp decimals). Null / NaN → "—". */
export function pct(x: number | null | undefined, dp = 1): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(dp)}%`;
}
/** 0.399 → "39.9" (no sign). */
export function pctNum(x: number | null | undefined, dp = 1): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return (x * 100).toFixed(dp);
}
/** Whole percent for heat cells: 0.4315 → "43". Values in (0, 0.5%) read "<1". */
export function pct0(x: number | null | undefined): string { return fmtPct0(x); }
/** Signed bb: +0.41 / −0.25 (true minus sign). */
export function signedBb(x: number | null | undefined, dp = 2): string {
  if (x == null || !Number.isFinite(x)) return '—';
  const v = Math.abs(x) < 0.5 * 10 ** -dp ? 0 : x;
  const s = Math.abs(v).toFixed(dp);
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
}
/** Thousands separators: 54924 → "54,924". */
export function int(x: number): string { return Math.round(x).toLocaleString('en-US'); }
/** mbb with no decimals: 604.36 → "604". */
export function mbb0(x: number): string { return int(x); }
