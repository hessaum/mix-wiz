// Snow / Break shares at a draw node (SPEC §4.5.5). Pure module (relative `.ts` imports). Owner: WP0b.
import type { GameSlug } from '../../contracts/ids.ts';
import type { NodeView } from '../../contracts/node.ts';
import { classKind, hasMadeDrawSplit } from '../../domain/classes.ts';

/** Snow / Break shares at a draw node (§4.5.5); null when the game has no made/draw split. */
export function snowBreakAt(node: NodeView, reach: Float64Array | null, game: GameSlug): { snow: number; brk: number } | null {
  if (!hasMadeDrawSplit(game) || node.kind !== 'draw' || node.rows[0]?.space !== 'pre') return null;
  const pat = node.actions.findIndex((a) => a.key === 'pat');
  if (pat < 0) return null;
  const kinds = node.rows.map((r) => classKind(game, r.key));
  if (!kinds.some((k) => k === 'made') || !kinds.some((k) => k === 'draw' || k === 'trash')) return null;
  let snow = 0; let brk = 0; let tot = 0;
  node.strategy.forEach((row, c) => {
    if (node.rowStatus[c] !== 'on') return;
    const r = reach ? reach[c] ?? 0 : 1;
    tot += r;
    const p = row[pat] ?? 0;
    if (kinds[c] === 'made') brk += r * (1 - p);
    else if (kinds[c] === 'draw' || kinds[c] === 'trash') snow += r * p;
  });
  return tot > 0 ? { snow: snow / tot, brk: brk / tot } : { snow: 0, brk: 0 };
}
