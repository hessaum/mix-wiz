// Real-card HU adapter (SPEC §4.4.4): the synthetic tree of `huPre` with rfi actions from the keys that exist and the limp /
// open-jam branches when the file has their tables (data-driven, like huPre), never purified, no EV. Pure module (relative `.ts` imports). Owner: WP0b.
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import { huSizesOf } from '../../domain/units.ts';
import { certificatesFor } from '../certificates.ts';
import type { HumcFile } from '../loaders.ts';
import { makeSyntheticHuAdapter } from './huPre.ts';

/** Real-card HU synthetic tree (§4.4.4); never purified, no EV. */
export function makeRcAdapter(file: HumcFile, opts: { sol: SolutionId }): TreeAdapter {
  const sol: SolutionId = { family: 'rc', game: opts.sol.game, fmt: opts.sol.fmt, depth: opts.sol.depth };
  return makeSyntheticHuAdapter({
    game: sol.game as GameSlug, depthBb: file.depth_bb, fmt: sol.fmt, classes: file.classes, classWeights: file.class_weights ?? null,
    ranges: file.ranges, draws: file.draws, sizes: huSizesOf(file.sizes, file.open_to_bb), realCard: true,
  }, sol, certificatesFor(sol, file), ['class-level-abstraction']);
}
