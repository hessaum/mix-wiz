// The `matchShare` worker handler (SPEC §2.3.7 Filters › Pattern): per row of a space (display pre classes, or post
// tiers), the weighted share of the row's hands matching a `domain/handDsl.ts` pattern. Owner: WP9.
// Float32Array of C. `#class` terms resolve against the pre classes (each hand's own pre class), `N%` uses class shares.
import type { Handler } from '../../protocol.ts';
import { CLASS_CATALOG, SHORT } from '../../../../domain/classes.ts';
import { compileHandDsl, newDslHandFeat, parseHandDsl, setDslHandFeat } from '../../../../domain/handDsl.ts';
import { eachHand5, rowOfByte, spaceSize, workerBin } from '../equity/tables.ts';

export const matchShareHandler: Handler<'matchShare'> = async (req, ctx) => {
  const game = req.game;
  const short = SHORT[game] ?? [];
  const classes = CLASS_CATALOG[game].map((c, i) => ({ slug: c.slug, label: c.label, short: short[i] }));
  const parsed = parseHandDsl(req.pattern, game, { classes });
  if (!parsed.ok) throw new Error(`Pattern: ${parsed.error} (at ${parsed.at})`);
  const [pre, tbl] = await Promise.all([workerBin(game, 'pre'), workerBin(game, req.space)]);
  if (!pre || !tbl) throw new Error(`${game}: no hand table (Badugi has no 4-card table)`);
  const nPre = spaceSize(game, 'pre');
  const preCount = new Float64Array(nPre);
  for (let i = 0; i < pre.length; i++) { const k = rowOfByte(game, 'pre', pre[i]); if (k < nPre) preCount[k]++; }
  const fn = compileHandDsl(parsed.ast, { classShares: Array.from(preCount, (x) => x / pre.length) });
  const C = spaceSize(game, req.space);
  const tot = new Float64Array(C);
  const hit = new Float64Array(C);
  const feat = newDslHandFeat();
  const ids = [0, 0, 0, 0, 0];
  let n = 0;
  let cancelled = false;
  eachHand5((idx, a, b, c, d, e) => {
    if (cancelled) return;
    if ((++n & 0x3ffff) === 0 && ctx.cancelled()) { cancelled = true; return; }
    const k = rowOfByte(game, req.space, tbl[idx]);
    if (k >= C) return;
    tot[k]++;
    ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d; ids[4] = e;
    setDslHandFeat(feat, ids, rowOfByte(game, 'pre', pre[idx]), idx);
    const w = fn(feat);
    if (w > 0) hit[k] += Math.min(1, w);
  });
  return Float32Array.from(hit, (h, k) => (tot[k] > 0 ? h / tot[k] : 0));
};
