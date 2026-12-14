// "What this draw makes" (SPEC §2.5.5). Pure.
// Model: for display class c and k ∈ {0..3}, the post-tier histogram is card_model.transition.t[bucket][k][·]. For deuce
// the class aggregates its refined buckets (13 → 11) weighted by `pre_prior`; other games map class index = bucket.
// Exact: an enumeration of the C(47, k) replacements for one kept core (worker `drawOutcomes`), normalized here.
import type { CardModel } from '../../../contracts/data.ts';
import type { GameSlug } from '../../../contracts/ids.ts';

/** Deuce `.bin` pre byte / card-model refined bucket → display class index (§0.3, gotcha 112). */
export const DEUCE_BUCKET_TO_CLASS: readonly number[] = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Refined buckets of a display class with their weights (sums to 1). */
export function bucketsOfClass(game: GameSlug, classIdx: number, model: Pick<CardModel, 'pre_prior'>): { bucket: number; w: number }[] {
  const n = model.pre_prior.length;
  if (game === 'deuce' && n === DEUCE_BUCKET_TO_CLASS.length) {
    const bs = DEUCE_BUCKET_TO_CLASS.map((c, b) => (c === classIdx ? b : -1)).filter((b) => b >= 0);
    const tot = bs.reduce((s, b) => s + (model.pre_prior[b] ?? 0), 0);
    return bs.map((b) => ({ bucket: b, w: tot > 0 ? model.pre_prior[b] / tot : 1 / bs.length }));
  }
  return classIdx >= 0 && classIdx < n ? [{ bucket: classIdx, w: 1 }] : [];
}

/** Post-tier distribution for class `classIdx` drawing k (model). Null when the class has no bucket. */
export function modelHistogram(game: GameSlug, classIdx: number, k: number, model: Pick<CardModel, 'pre_prior' | 'transition'>): number[] | null {
  const parts = bucketsOfClass(game, classIdx, model);
  if (!parts.length) return null;
  const nPost = model.transition.t[parts[0].bucket]?.[k]?.length ?? 0;
  if (!nPost) return null;
  const out = new Array<number>(nPost).fill(0);
  for (const { bucket, w } of parts) {
    const row = model.transition.t[bucket]?.[k];
    if (!row) continue;
    for (let t = 0; t < nPost; t++) out[t] += w * (row[t] ?? 0);
  }
  return normalize(out);
}

/** Scales to sum 1 (all-zero stays zero). */
export function normalize(v: ArrayLike<number>): number[] {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  const out = new Array<number>(v.length);
  for (let i = 0; i < v.length; i++) out[i] = s > 0 ? v[i] / s : 0;
  return out;
}

/** Running sum: P(final tier ≤ t) (tiers are ordered best first). */
export function cumulative(p: readonly number[]): number[] {
  let s = 0;
  return p.map((x) => (s += x));
}

/** P(final tier ≤ target). */
export function atMost(p: readonly number[], target: number): number {
  let s = 0;
  for (let t = 0; t <= target && t < p.length; t++) s += p[t];
  return s;
}

/** Expected tier index (lower = better); used to pick a default kept core per k. */
export function expectedTier(p: readonly number[]): number {
  return p.reduce((s, x, t) => s + x * t, 0);
}

/** Default "target" tier for the cumulative sentence (index into the game's post tiers). */
export function defaultTarget(game: GameSlug, nTiers: number): number {
  switch (game) {
    case 'deuce': return Math.min(3, nTiers - 1);      // rough 8 (8-7) → "8-low or better"
    case 'a5': return Math.min(3, nTiers - 1);         // 8-low
    case 'high': return Math.min(4, nTiers - 1);       // straight
    case 'badugi': return Math.min(3, nTiers - 1);     // badugi 8
    default: return Math.max(0, Math.floor(nTiers / 3) - 1);
  }
}

/** "8-low or better" style phrase for a tier label. */
export function orBetter(label: string): string {
  const m = /^rough (\d+)/i.exec(label);
  if (m) return `${m[1]}-low or better`;
  return `${label} or better`;
}

/** Normalizes one worker outcome (counts or probabilities) to a distribution over `nTiers`. */
export function outcomeHistogram(tiers: ArrayLike<number>, nTiers: number): number[] {
  const v = new Array<number>(nTiers).fill(0);
  for (let i = 0; i < Math.min(nTiers, tiers.length); i++) v[i] = tiers[i];
  return normalize(v);
}

/** Natural draw count of a class slug (pat* → 0, draw1_* → 1, draw2_* → 2, draw3* → 3), or null. */
export function naturalCount(slug: string): number | null {
  if (/^pat/.test(slug)) return 0;
  const m = /^draw(\d)/.exec(slug);
  return m ? Math.min(3, Number(m[1])) : null;
}
