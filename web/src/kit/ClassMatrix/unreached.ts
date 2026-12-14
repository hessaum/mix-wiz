// Class Matrix helper (pure; WP3): one "not in range" tile state for every solution source.
import type { TileModel } from '../read/lib/tiles.ts';

/** Reach below one dealt combo (fraction of the 2,598,960 five-card hands) counts as not reaching the node. */
const UNREACHED = 1 / 2_598_960;

/**
 * One "not in range" tile state for every source. Full-hand trees mark unreached classes with all-zero rows (status
 * 'off'); synthetic solves (hu/pre, rc, mw) keep a strategy for every class, so a class the line never reaches arrived
 * here as an 'on' tile reading "0%". With the hero's reach known, those tiles become 'off' as well (rendered "—").
 */
export function unreachedAsOff(tiles: TileModel[], reach: ArrayLike<number> | null | undefined, rows: number): TileModel[] {
  if (!reach || reach.length !== rows) return tiles;
  return tiles.map((t) => {
    const r = Number(reach[t.idx]);
    return t.status === 'on' && Number.isFinite(r) && r < UNREACHED
      ? { ...t, status: 'off', h: 1, reachText: null, metric: null, heat: null, all: null, indifferent: false }
      : t;
  });
}
