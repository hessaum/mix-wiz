// The `keyRanks` worker handler (SPEC §2.3.7 Filters › Key cards). Owner: WP9.
// Per display pre class: the share of the class's hands that contain EVERY requested rank. Ranks are natural rank
// indexes (2 → 0 … A → 12), as FilterPanel sends them. Float32Array of C.
import type { Handler } from '../../protocol.ts';
import { eachHand5, rowOfByte, spaceSize, workerBin } from '../equity/tables.ts';

export const keyRanksHandler: Handler<'keyRanks'> = async (req) => {
  const game = req.game;
  const t = await workerBin(game, 'pre');
  if (!t) throw new Error(`${game}: no pre hand table (Badugi has no 4-card table)`);
  const want = [...new Set(req.ranks)].filter((r) => r >= 0 && r < 13);
  const C = spaceSize(game, 'pre');
  const tot = new Float64Array(C);
  const hit = new Float64Array(C);
  const need = want.reduce((m, r) => m | (1 << r), 0);
  eachHand5((idx, a, b, c, d, e) => {
    const k = rowOfByte(game, 'pre', t[idx]);
    if (k >= C) return;
    tot[k]++;
    const have = (1 << (a >> 2)) | (1 << (b >> 2)) | (1 << (c >> 2)) | (1 << (d >> 2)) | (1 << (e >> 2));
    if ((have & need) === need) hit[k]++;
  });
  return Float32Array.from(hit, (h, k) => (tot[k] > 0 ? h / tot[k] : 0));
};
