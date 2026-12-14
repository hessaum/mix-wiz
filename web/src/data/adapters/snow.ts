// Snow / blocker report of a real-card HU solution (SPEC §4.4.4). Pure module (relative `.ts` imports). Owner: WP0b.
import type { GameSlug } from '../../contracts/ids.ts';
import type { RowInfo } from '../../contracts/node.ts';
import { blockerRegion } from '../../domain/cards.ts';
import type { HumcFile } from '../loaders.ts';
import { preRows } from './common.ts';

export interface SnowReportView {
  rows: RowInfo[];
  byVsDraw: number[][]; ipByBlocker: number[][]; oopByBlocker: number[][];
  bluffAfterPat: number[]; bluffAfterDraw: number[]; hasBluff: boolean; blkRegion: string;
}

const num = (xs: unknown, n: number): number[] => Array.from({ length: n }, (_, i) => (Array.isArray(xs) && typeof xs[i] === 'number' ? (xs[i] as number) : 0));

/** Rows ordered by `classes[]`; blocker columns are tiers 0..4 (4 = 4+); vs-draw columns are BB Pat, D1, D2, D3. */
export function makeSnowReport(file: HumcFile): SnowReportView {
  const game = file.game as GameSlug;
  const s = file.snow;
  const rows = preRows(game, file.classes);
  const bluffAfterPat = num(s?.ip_bluff_after_pat, 5);
  const bluffAfterDraw = num(s?.ip_bluff_after_draw, 5);
  return {
    rows,
    byVsDraw: file.classes.map((c) => num(s?.ip_pat_by_vs_draw?.[c.slug], 4)),
    ipByBlocker: file.classes.map((c) => num(s?.ip_pat_by_blocker?.[c.slug], 5)),
    oopByBlocker: file.classes.map((c) => num(s?.oop_pat_by_blocker?.[c.slug], 5)),
    bluffAfterPat, bluffAfterDraw,
    hasBluff: file.post_draw_betting !== false && [...bluffAfterPat, ...bluffAfterDraw].some((v) => v > 0),
    blkRegion: blockerRegion(game).label,
  };
}
