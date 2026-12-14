// The `cardMatrix` worker handler (SPEC §2.3 "Group by Top card | Top 2", Composition drawer). Owner: WP9.
// Float32Array of 13 × 13 × C (C = display pre classes): index ((hi · 13) + lo) · C + c, where hi / lo are the natural
// rank indexes (2 → 0 … A → 12) of the hand's highest and second-highest DISTINCT ranks in the game's rank order
// (ace low in a5 / badacey / archie), and the value is the share of class c's hands in that cell (each class sums to 1).
// Same layout as the reading kit's fixture worker (kit/read/__fixtures__/localWorker.ts).
import type { Handler } from '../../protocol.ts';
import { aceLow } from '../../../../domain/cards.ts';
import { eachHand5, rowOfByte, spaceSize, workerBin, workerMemo } from '../equity/tables.ts';

export const cardMatrixHandler: Handler<'cardMatrix'> = async (req) => {
  const game = req.game;
  const t = await workerBin(game, 'pre');
  if (!t) throw new Error(`${game}: no pre hand table (Badugi has no 4-card table)`);
  return workerMemo(`cardMatrix:${game}`, () => {
    const C = spaceSize(game, 'pre');
    // position of each natural rank in the game's low-first order
    const pos = new Int8Array(13);
    const order = aceLow(game) ? [12, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    order.forEach((r, i) => { pos[r] = i; });
    const out = new Float32Array(13 * 13 * C);
    const cnt = new Float64Array(13 * 13 * C);
    const tot = new Float64Array(C);
    eachHand5((idx, a, b, c, d, e) => {
      const k = rowOfByte(game, 'pre', t[idx]);
      if (k >= C) return;
      let p1 = -1;
      let p2 = -1;
      for (const x of [a, b, c, d, e]) {
        const p = pos[x >> 2];
        if (p > p1) { if (p1 >= 0) p2 = Math.max(p2, p1); p1 = p; } else if (p < p1 && p > p2) p2 = p;
      }
      if (p2 < 0) return;
      cnt[((order[p1] * 13) + order[p2]) * C + k]++;
      tot[k]++;
    });
    for (let i = 0; i < out.length; i++) { const k = i % C; out[i] = tot[k] > 0 ? cnt[i] / tot[k] : 0; }
    return out;
  }).slice();
};
