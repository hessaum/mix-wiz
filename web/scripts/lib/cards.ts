// Independent card / colex helpers for the verify scripts (deliberately not imported from src/domain, so the scripts
// can cross-check the app modules against a second implementation). Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3).
const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';

export const BIN_BYTES = 2_598_960;

const C: number[][] = [];
for (let n = 0; n <= 52; n++) {
  C.push([]);
  for (let k = 0; k <= 5; k++) C[n].push(k === 0 ? 1 : n === 0 ? 0 : C[n - 1][k] + C[n - 1][k - 1]);
}
export function binom(n: number, k: number): number { return n < 0 || k < 0 || k > 5 || n > 52 ? 0 : C[n][k]; }

export function colex(ids: readonly number[]): number {
  const s = [...ids].sort((a, b) => a - b);
  let idx = 0;
  for (let i = 0; i < s.length; i++) idx += binom(s[i], i + 1);
  return idx;
}

export function unrank(idx: number, k = 5): number[] {
  const out: number[] = [];
  for (let i = k; i >= 1; i--) {
    let a = i - 1;
    while (binom(a + 1, i) <= idx) a++;
    out.push(a);
    idx -= binom(a, i);
  }
  return out.reverse();
}

export function parseHandText(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 2) {
    const r = RANKS.indexOf(s[i].toUpperCase());
    const u = SUITS.indexOf(s[i + 1].toLowerCase());
    if (r < 0 || u < 0) throw new Error(`bad card in ${s}`);
    out.push(r * 4 + u);
  }
  return out;
}

export function handText(ids: readonly number[]): string { return ids.map((id) => RANKS[id >> 2] + SUITS[id & 3]).join(''); }
export function rankChar(id: number): string { return RANKS[id >> 2]; }

/** Deterministic PRNG for the scripts (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomHand(rand: () => number, n = 5): number[] {
  const out: number[] = [];
  while (out.length < n) {
    const c = Math.floor(rand() * 52);
    if (!out.includes(c)) out.push(c);
  }
  return out;
}
