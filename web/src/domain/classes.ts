// Class short codes, made/draw/trash split and a descriptive class catalogue (SPEC §2.3.3, §4.5.5). Pure module.
// Owner: WP0b. Row ORDER always comes from the loaded file (classes[] / pre_classes[]; D25); the tables below are keyed by
// slug and only describe classes (short codes, search, layouts). They never decide which rows exist.
import type { GameSlug } from '../contracts/ids.ts';
import { postIndex, postTierLabel, postTierShort } from './postLabels.ts';

export type ClassKind = 'made' | 'draw' | 'trash';

/** Descriptive catalogue (slug, label) per game, in the shipped files' class order (V 2026-12-06). */
export const CLASS_CATALOG: Record<GameSlug, readonly { slug: string; label: string }[]> = {
  deuce: [
    { slug: 'pat7', label: 'Pat 7' }, { slug: 'pat8', label: 'Pat 8' }, { slug: 'pat9', label: 'Pat 9' }, { slug: 'pat10', label: 'Pat 10' },
    { slug: 'draw1_7', label: '1-card draw to 7' }, { slug: 'draw1_8', label: '1-card draw to 8' }, { slug: 'draw1_9', label: '1-card draw to 9' },
    { slug: 'draw1_10', label: '1-card draw to 10' }, { slug: 'draw2_strong', label: '2-card draw (7/8)' }, { slug: 'draw2_weak', label: '2-card draw (9/10)' },
    { slug: 'draw3_plus', label: 'trash / 3+ draw' },
  ],
  a5: [
    { slug: 'pat6', label: 'Pat 6 or better' }, { slug: 'pat7', label: 'Pat 7' }, { slug: 'pat8', label: 'Pat 8' }, { slug: 'pat9', label: 'Pat 9' },
    { slug: 'pat10', label: 'Pat 10' }, { slug: 'draw1_6', label: '1-card draw to 6' }, { slug: 'draw1_7', label: '1-card draw to 7' },
    { slug: 'draw1_8', label: '1-card draw to 8' }, { slug: 'draw1_rough', label: '1-card draw to 9/10' }, { slug: 'draw2_strong', label: '2-card draw (≤7)' },
    { slug: 'draw2_weak', label: '2-card draw (8–10)' }, { slug: 'draw3_plus', label: 'trash / 3+ draw' },
  ],
  high: [
    { slug: 'quads_fh', label: 'quads / full house' }, { slug: 'pat_flush_straight', label: 'flush / straight (pat)' }, { slug: 'trips', label: 'trips' },
    { slug: 'two_pair', label: 'two pair' }, { slug: 'high_pair', label: 'high pair (JJ+)' }, { slug: 'low_pair', label: 'low pair' },
    { slug: 'flush_draw', label: 'flush draw' }, { slug: 'oesd', label: 'open-ender' }, { slug: 'gutshot', label: 'gutshot' },
    { slug: 'two_broadway', label: 'two broadway' }, { slug: 'trash', label: 'trash' },
  ],
  badeucy: [
    'strong low + badugi', 'strong low + 3-badugi', 'strong low + weak badugi', 'med low + badugi', 'med low + 3-badugi', 'med low + weak badugi',
    'low draw + badugi', 'low draw + 3-badugi', 'low draw + weak badugi', 'trash + badugi', 'trash + 3-badugi', 'trash',
  ].map((label, i) => ({ slug: `pre${i}`, label })),
  badacey: [
    'strong low + badugi', 'strong low + 3-badugi', 'strong low + weak badugi', 'med low + badugi', 'med low + 3-badugi', 'med low + weak badugi',
    'low draw + badugi', 'low draw + 3-badugi', 'low draw + weak badugi', 'trash + badugi', 'trash + 3-badugi', 'trash',
  ].map((label, i) => ({ slug: `pre${i}`, label })),
  archie: [
    'made 6-low + made high', 'made 6-low + pair', 'made 6-low + no pair', '1-card to 6-low + made high', '1-card to 6-low + pair',
    '1-card to 6-low + no pair', '2-card to 6-low + made high', '2-card to 6-low + pair', '2-card to 6-low + no pair', 'weak low + made high',
    'weak low + pair', 'weak low + no pair',
  ].map((label, i) => ({ slug: `pre${i}`, label })),
  badugi: [
    { slug: 'pat_smooth', label: 'pat badugi (≤7)' }, { slug: 'pat_rough', label: 'pat badugi (8+)' }, { slug: 'draw1_strong', label: '3-card ≤6 (draw 1)' },
    { slug: 'draw1_weak', label: '3-card 7+ (draw 1)' }, { slug: 'draw2_strong', label: '2-card low (draw 2)' }, { slug: 'draw2_weak', label: '2-card (draw 2)' },
    { slug: 'draw3', label: '1-card (draw 3)' },
  ],
};

/** Short codes in class order per game (§2.3.3). */
export const SHORT: Partial<Record<GameSlug, readonly string[]>> = {
  deuce: ['P7', 'P8', 'P9', 'PT', '1→7', '1→8', '1→9', '1→T', '2s', '2w', '3+'],
  a5: ['P6', 'P7', 'P8', 'P9', 'PT', '1→6', '1→7', '1→8', '1→9T', '2≤7', '2·8T', '3+'],
  high: ['QFH', 'FL/ST', 'TRP', '2PR', 'JJ+', 'PR', 'FD', 'OE', 'GUT', 'BW', 'TR'],
  badeucy: ['SL·B', 'SL·3', 'SL·w', 'ML·B', 'ML·3', 'ML·w', 'LD·B', 'LD·3', 'LD·w', 'T·B', 'T·3', 'TR'],
  badacey: ['SL·B', 'SL·3', 'SL·w', 'ML·B', 'ML·3', 'ML·w', 'LD·B', 'LD·3', 'LD·w', 'T·B', 'T·3', 'TR'],
  archie: ['6L·H', '6L·P', '6L·–', '1→6·H', '1→6·P', '1→6·–', '2→6·H', '2→6·P', '2→6·–', 'WL·H', 'WL·P', 'WL·–'],
  badugi: ['PS', 'PR', '1s', '1w', '2s', '2w', '3'],
};

/** Made / draw / trash split for snow/break (§4.5.5); null when the game has no such split. */
export function classKind(game: GameSlug, slug: string): ClassKind | null {
  if (game === 'deuce' || game === 'a5') {
    if (slug.startsWith('pat')) return 'made';
    if (slug === 'draw3_plus') return 'trash';
    if (slug.startsWith('draw1_') || slug.startsWith('draw2_')) return 'draw';
    return null;
  }
  if (game === 'badugi') {
    if (slug.startsWith('pat_')) return 'made';
    if (slug.startsWith('draw')) return 'draw';
    return null;
  }
  return null;
}

/** True when the game's classes have a made/draw split (Snow/Break defined). */
export function hasMadeDrawSplit(game: GameSlug): boolean { return game === 'deuce' || game === 'a5' || game === 'badugi'; }

/** Short code (≤ 6 chars) of a class or post-tier row key. */
export function classShort(game: GameSlug, rowKey: string): string {
  const m = postIndex(rowKey);
  if (m != null) return postTierShort(game, m);
  const i = CLASS_CATALOG[game]?.findIndex((c) => c.slug === rowKey) ?? -1;
  const s = i >= 0 ? SHORT[game]?.[i] : undefined;
  return s ?? rowKey.slice(0, 6);
}

/** Display label of a class slug or post row key (descriptive catalogue; files carry their own labels). */
export function classLabel(game: GameSlug, rowKey: string): string {
  const m = postIndex(rowKey);
  if (m != null) return postTierLabel(game, m);
  return CLASS_CATALOG[game]?.find((c) => c.slug === rowKey)?.label ?? rowKey;
}

/** The draw count a class name suggests (deuce/a5/badugi: pat → 0, draw1 → 1, …); null elsewhere. */
export function nominalDraw(game: GameSlug, slug: string): 0 | 1 | 2 | 3 | null {
  if (!hasMadeDrawSplit(game)) return null;
  if (slug.startsWith('pat')) return 0;
  const m = /^draw(\d)/.exec(slug);
  return m ? (Math.min(3, Number(m[1])) as 1 | 2 | 3) : null;
}
