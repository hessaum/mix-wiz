// The `blockers` worker handler (SPEC §2.3.7 Blockers). Owner: WP9.
// For each card x the hero might hold (13 ranks, or 52 cards when `bySuit`), the opponent's class reach after removing
// the hands that contain x: r′(c) = r_opp(c) · |hands of class c without x| / |hands of class c| (a rank row uses one
// card of that rank, averaged over the four suits). With `heroCards`, one extra LAST row removes all of them at once
// ("Your hand"). Float64Array of (rows + extra) × C, row-major. Post space uses the post `.bin`. Same layout as the
// reading kit's fixture worker.
import type { Handler } from '../../protocol.ts';
import { eachHand5, rowCardCounts, rowOfByte, workerBin } from '../equity/tables.ts';

export const blockersHandler: Handler<'blockers'> = async (req) => {
  const { C, total, card } = await rowCardCounts(req.game, req.space);
  const R = req.oppReach;
  const rows = req.bySuit ? 52 : 13;
  const hero = [...new Set(req.heroCards ?? [])].filter((c) => c >= 0 && c < 52);
  const extra = hero.length ? 1 : 0;
  const out = new Float64Array((rows + extra) * C);
  for (let x = 0; x < rows; x++) {
    for (let c = 0; c < C; c++) {
      const o = c * 52;
      const with_ = req.bySuit ? card[o + x] : (card[o + 4 * x] + card[o + 4 * x + 1] + card[o + 4 * x + 2] + card[o + 4 * x + 3]) / 4;
      out[x * C + c] = total[c] > 0 ? (R[c] ?? 0) * (1 - with_ / total[c]) : 0;
    }
  }
  if (extra) {
    const t = await workerBin(req.game, req.space);
    if (!t) throw new Error(`${req.game}: no ${req.space} hand table`);
    const mask = new Uint8Array(52);
    for (const h of hero) mask[h] = 1;
    const free = new Float64Array(C);
    eachHand5((idx, a, b, c, d, e) => {
      if (mask[a] | mask[b] | mask[c] | mask[d] | mask[e]) return;
      const k = rowOfByte(req.game, req.space, t[idx]);
      if (k < C) free[k]++;
    });
    for (let c = 0; c < C; c++) out[rows * C + c] = total[c] > 0 ? (R[c] ?? 0) * (free[c] / total[c]) : 0;
  }
  return out;
};
