// Deterministic RNG (SPEC D17, §2.9.6, §2.9.9): sfc32 and hashSeed. Pure module. Owner: WP0a.

/** sfc32 (Small Fast Counting, PractRand). Returns a generator of uint32 values. */
export function sfc32u(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
}

/** sfc32 seeded from one uint32 (splitmix32 expansion, 12 warm-up rounds). Returns floats in [0, 1). */
export function sfc32(seed: number): () => number {
  const next = sfc32u(...seedState(seed));
  for (let i = 0; i < 12; i++) next();
  return () => next() / 4294967296;
}

/** Integer generator in [0, n) from a float generator. */
export function randInt(rand: () => number, n: number): number { return Math.floor(rand() * n); }

function splitmix32(x: number): number {
  x = (x + 0x9e3779b9) | 0;
  let z = x;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}

function seedState(seed: number): [number, number, number, number] {
  const s0 = seed >>> 0;
  const a = splitmix32(s0);
  const b = splitmix32(a);
  const c = splitmix32(b);
  const d = splitmix32(c);
  return [a, b, c, d];
}

/**
 * Stable uint32 hash of any sequence of numbers / strings (FNV-1a over a canonical encoding, then a splitmix finalizer).
 * `hashSeed(seed, handIdx)` derives per-hand seeds (§2.9.9).
 */
export function hashSeed(...parts: (number | string)[]): number {
  let h = 0x811c9dc5;
  const feed = (byte: number) => { h ^= byte & 0xff; h = Math.imul(h, 0x01000193); };
  for (const p of parts) {
    const s = typeof p === 'number' ? `n${p}` : `s${p}`;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); feed(c); feed(c >>> 8); }
    feed(0x1f);
  }
  return splitmix32(h >>> 0);
}

/** Parses a `seed=` value: uint32 or null. */
export function parseSeed(s: string | null | undefined): number | null {
  if (s == null || !/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n <= 0xffffffff ? n : null;
}
