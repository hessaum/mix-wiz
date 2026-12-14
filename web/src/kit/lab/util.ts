// Small shared helpers for the Lab kit (WP8).
import type { GameSlug } from '@contracts';
import { classKind } from '@domain';

/** Player colours (tokens only; no hex outside tokens.css). */
const PLAYER_COLORS = ['var(--brand)', 'var(--info)', 'var(--warn)', 'var(--draw-1)', 'var(--act-agg-2)', 'var(--suit-c)'];
export const playerColor = (i: number): string => PLAYER_COLORS[i % PLAYER_COLORS.length];

export function fmtPct(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(digits)}%`;
}
/** "≈81k" style combo counts (exact under 10k). */
export function fmtCombos(n: number | null | undefined, approx = true): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const r = Math.round(n);
  const pre = approx && Math.abs(n - r) > 1e-9 ? '≈' : '';
  if (r < 10000) return `${pre}${r.toLocaleString('en-US')}`;
  if (r < 1e6) return `≈${(r / 1000).toFixed(r < 100000 ? 1 : 0)}k`;
  return `≈${(r / 1e6).toFixed(2)}M`;
}
export const fmtInt = (n: number): string => Math.round(n).toLocaleString('en-US');

/** Swatch for a pre class: draw colour of its nominal draw (low games), else a kind colour. */
export function classSwatch(game: GameSlug, slug: string, index: number, n: number): string {
  const m = /^(pat|draw1|draw2|draw3)/.exec(slug);
  if (m && (game === 'deuce' || game === 'a5' || game === 'badugi')) {
    return { pat: 'var(--draw-0)', draw1: 'var(--draw-1)', draw2: 'var(--draw-2)', draw3: 'var(--draw-3)' }[m[1] as 'pat'];
  }
  const kind = safeKind(game, slug);
  if (kind === 'made') return 'var(--draw-0)';
  if (kind === 'draw') return 'var(--draw-2)';
  if (kind === 'trash') return 'var(--text-faint)';
  // sequential by ladder position (strong → weak)
  return seqAt(index, n);
}
function safeKind(game: GameSlug, slug: string): string | null {
  try { return classKind(game, slug); } catch { return null; }
}
/** Lowest ramp step used: --seq-1 is too close to the bar track (--surface-3) to read as a filled segment. */
const SEQ_LO = 2;
const seqPos = (i: number, n: number): number => 9 - (Math.max(0, Math.min(1, i / Math.max(1, n - 1)))) * (9 - SEQ_LO);
/** A distinct colour per position: neighbouring steps of the ramp are interpolated, so 10 tiers get 10 colours. */
function seqAt(i: number, n: number): string {
  const v = seqPos(i, n);
  const lo = Math.floor(v);
  const hi = Math.ceil(v);
  if (lo === hi) return `var(--seq-${lo})`;
  const w = Math.round((hi - v) * 100);
  return `color-mix(in oklab, var(--seq-${lo}) ${w}%, var(--seq-${hi}))`;
}
/** Swatch for post tier i of n (strong → weak on the sequential scale, weakest still distinct from the track). */
export function tierSwatch(i: number, n: number): string { return seqAt(i, n); }
/** Ink for a label printed on `tierSwatch(i, n)`. */
export function tierInk(i: number, n: number): string { return seqPos(i, n) >= 5.5 ? 'var(--ink-dark)' : 'var(--ink-light)'; }

/** Classes that cannot be dealt (prior 0; .bin bucket count 0): hidden everywhere rather than shown as 0% (gotchas:
 *  archie pre1 "made 6-low + pair"). Verified against every shipped card model's `pre_prior`. */
const ZERO_WEIGHT: Partial<Record<GameSlug, readonly string[]>> = { archie: ['pre1'] };
export function isZeroWeightClass(game: GameSlug, slug: string): boolean { return ZERO_WEIGHT[game]?.includes(slug) ?? false; }

export function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
  } catch { /* fall through */ }
  return Promise.resolve(false);
}
