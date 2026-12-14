// Worker-side hand tables (SPEC §4.6): loaded by `loadBin`, shared with WP9's handlers through `getTable` / `classLists`.
// Owner: WP0b.
import type { GameSlug } from '../../../../contracts/ids.ts';
import { preByteToClass } from '../../../../domain/lookup.ts';

const tables = new Map<string, Uint8Array>();
const lists = new Map<string, Uint32Array[]>();

export function setTable(game: GameSlug, kind: 'pre' | 'post', t: Uint8Array): void {
  tables.set(`${game}:${kind}`, t);
  lists.delete(`${game}:${kind}`);
}

/** The raw table (deuce pre bytes are refined buckets; map with `preByteToClass`), or null when not loaded. */
export function getTable(game: GameSlug, kind: 'pre' | 'post'): Uint8Array | null { return tables.get(`${game}:${kind}`) ?? null; }

/** Display class (pre) or tier (post) of a colex index. */
export function classOf(game: GameSlug, kind: 'pre' | 'post', idx: number): number {
  const t = getTable(game, kind);
  if (!t) throw new Error(`Hand table ${game}/${kind} is not loaded`);
  const b = t[idx];
  return kind === 'pre' ? preByteToClass(game, b) : b;
}

/** Per display class (pre) / tier (post) lists of colex indices, built once per table. */
export function classLists(game: GameSlug, kind: 'pre' | 'post'): Uint32Array[] {
  const key = `${game}:${kind}`;
  const hit = lists.get(key);
  if (hit) return hit;
  const t = getTable(game, kind);
  if (!t) throw new Error(`Hand table ${game}/${kind} is not loaded`);
  const map = (b: number) => (kind === 'pre' ? preByteToClass(game, b) : b);
  const counts: number[] = [];
  for (let i = 0; i < t.length; i++) { const c = map(t[i]); counts[c] = (counts[c] ?? 0) + 1; }
  const out = counts.map((n) => new Uint32Array(n ?? 0));
  const fill = new Array<number>(out.length).fill(0);
  for (let i = 0; i < t.length; i++) { const c = map(t[i]); out[c][fill[c]++] = i; }
  lists.set(key, out);
  return out;
}
