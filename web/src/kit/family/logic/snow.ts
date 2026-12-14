// Snow report helpers (SPEC §2.14.3). Pure.
import type { GameSlug } from '../../../contracts/ids.ts';

/** Blocker region (§0.3, `BlkKind::of_slug`): a5 / badacey / archie → A, 2–5; high → T–A; others → 2–7. */
export function blockerRegion(game: GameSlug): { label: string; ranks: number[] } {
  if (game === 'a5' || game === 'badacey' || game === 'archie') return { label: 'A–5', ranks: [14, 2, 3, 4, 5] };
  if (game === 'high') return { label: 'T–A', ranks: [10, 11, 12, 13, 14] };
  return { label: '2–7', ranks: [2, 3, 4, 5, 6, 7] };
}

/** Blocker tier: the hand's cards in the region, capped at 4 (fallback for `domain/cards.ts#blockerTier`). */
export function blockerTierLocal(game: GameSlug, hand: readonly string[]): number {
  const region = blockerRegion(game).ranks;
  return Math.min(4, hand.filter((c) => region.includes('23456789TJQKA'.indexOf(c[0].toUpperCase()) + 2)).length);
}

export const BLK_COLS = ['0', '1', '2', '3', '4+'] as const;

/** Header definition line. */
export function blockerDefinition(game: GameSlug): string {
  return `Blocker tier = number of your 5 cards in ${blockerRegion(game).label} (0…4, where 4 means 4+)`;
}

/** Opponent-draw column labels; High uses hand-type labels because its draw count is not monotone in strength. */
export function vsDrawLabels(game: GameSlug): [string, string, string, string] {
  if (game === 'high') return ['vs made', 'vs 2-pair / draw', 'vs trips', 'vs pair / junk'];
  return ['vs Pat', 'vs D1', 'vs D2', 'vs D3'];
}

/** Long tooltip of an opponent-draw column. */
export function vsDrawTooltip(game: GameSlug, k: number): string {
  if (game === 'high') {
    return ['BB stood pat (straight or better)', 'BB drew 1 (two pair or a draw)', 'BB drew 2 (trips)', 'BB drew 3 (a pair or junk)'][k] ?? '';
  }
  return k === 0 ? 'BB stood pat' : `BB drew ${k}`;
}

/** "IP stands pat 43% with your blockers" (vs every BB draw count: the blocker table is averaged over BB's draw). */
export function myHandSentence(classLabel: string, tier: number, ipPat: number | null, oopPat: number | null): string {
  const t = tier >= 4 ? '4+' : String(tier);
  if (ipPat == null) return `${classLabel} · blocker tier ${t}: not in this table.`;
  const ip = `IP stands pat ${Math.round(ipPat * 100)}% with your blockers`;
  const oop = oopPat == null ? '' : ` (OOP ${Math.round(oopPat * 100)}%)`;
  return `${classLabel} · blocker tier ${t}: ${ip}${oop}.`;
}

/** Ranks of the hand that lie in the blocker region (for the explanation chip), in hand order. */
export function blockerRanksOf(game: GameSlug, hand: readonly string[]): string[] {
  const region = blockerRegion(game).ranks;
  const ranks = '23456789TJQKA';
  return hand.filter((c) => region.includes(ranks.indexOf(c[0].toUpperCase()) + 2)).map((c) => c[0].toUpperCase());
}

/** Max of a matrix (for the heat scale), at least `floor`. */
export function maxOf(rows: readonly (readonly number[])[], floor = 0.05): number {
  let m = floor;
  for (const r of rows) for (const v of r) if (Number.isFinite(v) && v > m) m = v;
  return m;
}

/**
 * Visible rows of the Snow report (SPEC §2.3.2 row status, §2.12): classes with prior 0 or without any hand (feasibility
 * mask 0) are impossible, hidden and counted ("1 impossible class hidden"). Returns the original row indices kept.
 */
export function snowVisibleRows(
  slugs: readonly string[],
  weights: Readonly<Record<string, number>> | null | undefined,
  impossible: (classIdx: number) => boolean,
): { keep: number[]; hidden: number } {
  const keep: number[] = [];
  slugs.forEach((slug, i) => {
    const w = weights?.[slug];
    if (impossible(i) || (typeof w === 'number' && !(w > 0))) return;
    keep.push(i);
  });
  return { keep, hidden: slugs.length - keep.length };
}

/** Footer line for hidden impossible classes ("" when none). */
export function impossibleFooter(n: number): string {
  return n <= 0 ? '' : `${n} impossible class${n === 1 ? '' : 'es'} hidden (weight 0)`;
}
