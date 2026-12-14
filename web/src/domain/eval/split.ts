// Split-pot awards: Archie 66 (`deuce_eval::archie_award` with its qualifiers) and Badeucy / Badacey
// (`SplitDraw::award`: half to the best 2-7 / A-5 low, half to the best badugi, ties split within each half).
import { a5LowStrength, deuceLowStrength } from './lowball.ts';
import { highStrength } from './high.ts';
import { badugiStrength5 } from './badugi.ts';

/** Archie low qualifier: a made A-5 six-or-better (five distinct ace-low ranks, all ≤ 6). */
export function archieLowQualifies(h: ArrayLike<number>, o = 0): boolean {
  let seen = 0;
  for (let i = 0; i < 5; i++) {
    const r = (h[o + i] >> 2) + 2;
    const v = r === 14 ? 1 : r;
    if (v > 6 || seen & (1 << v)) return false;
    seen |= 1 << v;
  }
  return true;
}

/** Archie high qualifier: a pair of sixes or better (two pair or better always qualifies). */
export function archieHighQualifies(h: ArrayLike<number>, o = 0): boolean {
  const s = highStrength(h, o);
  const cat = s >>> 20;
  if (cat >= 2) return true;
  if (cat === 1) return ((s >>> 16) & 15) >= 6;
  return false;
}

/** Per-player pot shares split into halves: `total[i] = low[i] + high[i]` (the "high" half is the badugi half in Badeucy / Badacey). */
export interface HalfShares { total: number[]; low: number[]; high: number[] }

function awardTo(out: number[], n: number, eligible: (i: number) => boolean, key: number[], amt: number): void {
  let best = -1;
  for (let i = 0; i < n; i++) if (eligible(i) && (best < 0 || key[i] > key[best])) best = i;
  if (best < 0) return;
  let w = 0;
  for (let i = 0; i < n; i++) if (eligible(i) && key[i] === key[best]) w++;
  for (let i = 0; i < n; i++) if (eligible(i) && key[i] === key[best]) out[i] += amt / w;
}

/** Archie 66 award over final hands (`archie_award`); also reports which half each share came from. */
export function archieAwardHalves(finals: readonly ArrayLike<number>[]): HalfShares {
  const n = finals.length;
  const low = new Array<number>(n).fill(0);
  const high = new Array<number>(n).fill(0);
  if (n === 0) return { total: [], low, high };
  const lowQ = finals.map((h) => archieLowQualifies(h));
  const lowS = finals.map((h) => a5LowStrength(h));
  const highQ = finals.map((h) => archieHighQualifies(h));
  const highS = finals.map((h) => highStrength(h));
  const hasLow = lowQ.some(Boolean);
  const hasHigh = highQ.some(Boolean);
  if (hasLow && hasHigh) {
    awardTo(low, n, (i) => lowQ[i], lowS, 0.5);
    awardTo(high, n, (i) => highQ[i], highS, 0.5);
  } else if (hasLow) awardTo(low, n, (i) => lowQ[i], lowS, 1);
  else if (hasHigh) awardTo(high, n, (i) => highQ[i], highS, 1);
  else awardTo(high, n, () => true, highS, 1);
  return { total: low.map((x, i) => x + high[i]), low, high };
}

export function archieAward(finals: readonly ArrayLike<number>[]): number[] { return archieAwardHalves(finals).total; }

/** Badeucy (`lowKind = 'deuce'`) / Badacey (`'a5'`) award: half to the best low, half to the best badugi. */
export function splitAwardHalves(lowKind: 'deuce' | 'a5', finals: readonly ArrayLike<number>[]): HalfShares {
  const n = finals.length;
  const lows = finals.map((h) => (lowKind === 'deuce' ? deuceLowStrength(h) : a5LowStrength(h)));
  const bads = finals.map((h) => badugiStrength5(h));
  let bl = -Infinity;
  let bb = -Infinity;
  for (let i = 0; i < n; i++) { if (lows[i] > bl) bl = lows[i]; if (bads[i] > bb) bb = bads[i]; }
  const nl = lows.filter((x) => x === bl).length;
  const nb = bads.filter((x) => x === bb).length;
  const low = lows.map((x) => (x === bl ? 0.5 / nl : 0));
  const high = bads.map((x) => (x === bb ? 0.5 / nb : 0));
  return { total: low.map((x, i) => x + high[i]), low, high };
}

export function splitAward(lowKind: 'deuce' | 'a5', finals: readonly ArrayLike<number>[]): number[] { return splitAwardHalves(lowKind, finals).total; }
