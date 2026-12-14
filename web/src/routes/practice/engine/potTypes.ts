// Pot types from the adapter scan (SPEC §2.9.10): HU / rc `srp`, `limp`, `limp-iso`, `3bet`, `limp-3bet`, `4bet`,
// `allin`; mw `unopened`, `vs-limp`, `limp-iso`, `vs-open`, `vs-3bet`, `squeeze`, `cold-4bet` (pre-draw) and
// `bvb-limp` / `bvb-raised` (blind-vs-blind post-draw nodes); TD `c-x`, `c-r-c`, `r-c`, `r-r-c`, `capped`.
// Pure (relative imports); computed from the line tokens / action families of a path.
import type { Family } from '../../../contracts/ids.ts';

export const POT_TYPES: Record<Family, readonly { id: string; label: string }[]> = {
  hu: [
    { id: 'srp', label: 'Single-raised' }, { id: 'limp', label: 'Limped' }, { id: 'limp-iso', label: 'Limp-iso' },
    { id: '3bet', label: '3-bet' }, { id: 'limp-3bet', label: 'Limp, iso, 3-bet' }, { id: '4bet', label: '4-bet' }, { id: 'allin', label: 'All-in' },
  ],
  rc: [
    { id: 'srp', label: 'Single-raised' }, { id: 'limp', label: 'Limped' }, { id: 'limp-iso', label: 'Limp-iso' },
    { id: '3bet', label: '3-bet' }, { id: 'limp-3bet', label: 'Limp, iso, 3-bet' }, { id: '4bet', label: '4-bet' }, { id: 'allin', label: 'All-in' },
  ],
  mw: [
    { id: 'unopened', label: 'Unopened' }, { id: 'vs-limp', label: 'vs limp' }, { id: 'limp-iso', label: 'Limped, facing a raise' },
    { id: 'vs-open', label: 'vs open' }, { id: 'vs-3bet', label: 'vs 3-bet' },
    { id: 'squeeze', label: 'Squeeze' }, { id: 'cold-4bet', label: 'Cold 4-bet' },
    { id: 'bvb-limp', label: 'Limped blinds, after the draw' }, { id: 'bvb-raised', label: 'Raised blinds, after the draw' },
  ],
  td: [
    { id: 'c-x', label: 'Complete, check' }, { id: 'c-r-c', label: 'Complete, raise, call' }, { id: 'r-c', label: 'Raise, call' },
    { id: 'r-r-c', label: '3-bet, call' }, { id: 'capped', label: 'Capped' },
  ],
};

export function potTypeLabel(f: Family, id: string): string { return POT_TYPES[f].find((p) => p.id === id)?.label ?? id; }

const isRaise = (t: string) => /^r/.test(t) || t === 'a';

/**
 * HU / RC pot type from the preflop tokens of a line that has reached the draw (or later). Returns null while
 * preflop betting is still open.
 */
export function huPotType(preTokens: readonly string[]): string | null {
  if (preTokens.length === 0) return null;
  if (preTokens.includes('a')) return 'allin';
  const raises = preTokens.filter(isRaise).length;
  if (preTokens[0] === 'l') return raises === 0 ? 'limp' : raises === 1 ? 'limp-iso' : raises === 2 ? 'limp-3bet' : '4bet';
  return raises <= 1 ? 'srp' : raises === 2 ? '3bet' : '4bet';
}

/** TD pot type from the pre-draw tokens (root `c` = complete, `r` = raise; 4 bets = capped). */
export function tdPotType(preTokens: readonly string[]): string | null {
  if (preTokens.length === 0) return null;
  const raises = preTokens.filter((t) => t === 'r' || /^r\d/.test(t)).length;
  const completes = preTokens[0] === 'c';
  if (raises >= 3 || (completes && raises >= 3)) return 'capped';
  if (completes) return raises === 0 ? 'c-x' : raises === 1 ? 'c-r-c' : raises === 2 ? 'r-r-c' : 'capped';
  return raises === 1 ? 'r-c' : raises === 2 ? 'r-r-c' : 'capped';
}

/**
 * Multiway situation of the hero's decision from the pre-draw actions before it:
 * nothing but folds → unopened; no raise but a limp → vs-limp; the hero limped and faces one raise → limp-iso;
 * one raise, no caller → vs-open (or vs-3bet when the hero made the first raise); one raise with callers → squeeze;
 * two raises not involving the hero → cold-4bet; hero raised and faces a re-raise → vs-3bet.
 */
export function mwPotType(prior: readonly { seat: number; family: string }[], heroSeat: number): string {
  let raises = 0;
  let callersAfterRaise = 0;
  let heroRaised = false;
  let limpers = 0;
  let heroLimped = false;
  for (const a of prior) {
    if (a.family === 'aggressive' || a.family === 'allin') {
      raises++;
      callersAfterRaise = 0;
      if (a.seat === heroSeat) heroRaised = true;
    } else if (a.family === 'passive') {
      if (raises > 0) callersAfterRaise++;
      else { limpers++; if (a.seat === heroSeat) heroLimped = true; }
    }
  }
  if (raises === 0) return limpers > 0 ? 'vs-limp' : 'unopened';
  if (heroLimped && !heroRaised && raises === 1) return 'limp-iso';
  if (heroRaised && raises >= 2) return 'vs-3bet';
  if (raises === 1) return callersAfterRaise > 0 ? 'squeeze' : 'vs-open';
  return heroRaised ? 'vs-3bet' : 'cold-4bet';
}
