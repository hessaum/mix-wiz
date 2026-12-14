// Shared primitives of the card-exact evaluators (WP9, SPEC §4.1, D12).
// Card id = (rank − 2)·4 + suit (c,d,h,s = 0..3), the encoding of `deuce_eval::Card` and of the `.bin` index.
// Hot paths read 5 (or 4) ids from an array-like at an offset, so Monte Carlo loops never allocate.
// Pure module: relative `.ts` imports only.

/** Rank value 2..14 (ace high) of a card id. */
export function rankValue(id: number): number { return (id >> 2) + 2; }
/** Suit 0..3 of a card id. */
export function suitValue(id: number): number { return id & 3; }
/** Ace-low value (ace → 1, others unchanged). */
export function aceLowValue(id: number): number { const r = (id >> 2) + 2; return r === 14 ? 1 : r; }

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
const SUIT_GLYPH: Record<string, string> = { '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

/** Parses one card ("7s", "Td", "10h", "7♠"); −1 when invalid. Private to the evaluator (cards.ts owns the UI parser). */
export function cardIndexOf(text: string): number {
  let s = text.trim();
  if (s.length < 2) return -1;
  if (s.startsWith('10')) s = 'T' + s.slice(2);
  if (s.length !== 2) return -1;
  const r = RANKS.indexOf(s[0].toUpperCase());
  const su = SUIT_GLYPH[s[1]] ?? s[1].toLowerCase();
  const u = SUITS.indexOf(su);
  if (r < 0 || u < 0) return -1;
  return r * 4 + u;
}

/** Card id → "7s". */
export function cardTextOf(id: number): string { return RANKS[id >> 2] + SUITS[id & 3]; }

/** Parses a list of card strings into ids; throws on an invalid or duplicate card. */
export function cardIdsOf(cards: readonly string[]): number[] {
  const out: number[] = [];
  for (const c of cards) {
    const id = cardIndexOf(c);
    if (id < 0) throw new Error(`Invalid card "${c}"`);
    if (out.includes(id)) throw new Error(`Duplicate card "${c}"`);
    out.push(id);
  }
  return out;
}

const counts = new Uint8Array(16);

/**
 * Packs up to five values (each 1..14) into the "high-poker priority order" used by every Rust evaluator:
 * groups ordered by multiplicity desc, then value desc, one nibble each, left aligned in 20 bits.
 * Returns `ng | maxCount << 4 | tb << 8` (tb = the 20-bit tiebreak field).
 */
export function groupPack(v0: number, v1: number, v2: number, v3: number, v4: number): number {
  counts.fill(0);
  counts[v0]++; counts[v1]++; counts[v2]++; counts[v3]++; counts[v4]++;
  let tb = 0;
  let ng = 0;
  let top = 0;
  for (let c = 4; c >= 1; c--) {
    for (let v = 14; v >= 1; v--) {
      if (counts[v] === c) { tb = (tb << 4) | v; ng++; if (c > top) top = c; }
    }
  }
  tb <<= 4 * (5 - ng);
  return ng | (top << 4) | (tb << 8);
}

/** Sorts five numbers descending into `out` (insertion sort; no allocation). */
export function sortDesc5(out: Int32Array | number[], a: number, b: number, c: number, d: number, e: number): void {
  out[0] = a; out[1] = b; out[2] = c; out[3] = d; out[4] = e;
  for (let i = 1; i < 5; i++) {
    const x = out[i];
    let j = i;
    while (j > 0 && out[j - 1] < x) { out[j] = out[j - 1]; j--; }
    out[j] = x;
  }
}
