// Query-string helpers shared by parse.ts and serialize.ts (SPEC §1.3.1). Pure module (relative imports). Owner: WP0a.
// Values keep the grammar's punctuation readable (`:` `,` `;` `@` `/` `~` `|` `+` `=` `(` `)` `[` `]` `!` `$` `*` `'`),
// so `cmp=raise:7.5~call`, `p2=c:pat8,pat9~pat;hist=2.1` and `req=drew(2,1,2)+classAt(…)` round-trip byte for byte.
// `&`, `#`, `%`, `?`, spaces and non-ASCII are percent-encoded. `+` is never decoded as a space.

const KEEP = /%(3A|2C|3B|40|2F|7E|7C|2B|3D|28|29|5B|5D|21|24|2A|27)/gi;

export function encodeValue(v: string): string {
  return encodeURIComponent(v).replace(KEEP, (m) => decodeURIComponent(m));
}

export function decodeValue(v: string): string {
  try { return decodeURIComponent(v); } catch { return v; }
}

/** Splits `a=1&b=x=y` into ordered pairs (the first `=` separates key and value; later `=` belong to the value). */
export function parseQuery(q: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decodeValue(i < 0 ? part : part.slice(0, i));
    const v = i < 0 ? '' : decodeValue(part.slice(i + 1));
    if (k) out.push([k, v]);
  }
  return out;
}

/** Joins pairs; the caller prefixes `?` (the hash never has a query before this point, §1.3.1). */
export function formatQuery(pairs: readonly (readonly [string, string])[]): string {
  return pairs.map(([k, v]) => `${encodeValue(k)}=${encodeValue(v)}`).join('&');
}

/** Appends a query to a hash: `?` when the hash has none, `&` otherwise (§1.3.1 rule, also used by shot.mjs). */
export function appendQuery(hash: string, query: string): string {
  if (!query) return hash;
  return hash + (hash.includes('?') ? '&' : '?') + query;
}

/** Global keys (§1.3.1 `global query`), in canonical write order. `freeze` is last because harnesses append it. */
export const GLOBAL_KEYS = ['seed', 'fixture', 'gallery', 'kit', 'freeze'] as const;
export type GlobalKey = (typeof GLOBAL_KEYS)[number];
export function isGlobalKey(k: string): k is GlobalKey { return (GLOBAL_KEYS as readonly string[]).includes(k); }
