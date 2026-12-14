// Heads-up full-hand tree adapter (SPEC §4.4.2). Pure module (relative `.ts` imports). Owner: WP0b.
import type { SolutionId } from '../../contracts/ids.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import { POST_LABELS } from '../../domain/postLabels.ts';
import type { FullHandFile } from '../loaders.ts';
import { makeFhAdapter } from './fhTree.ts';

/** Full-hand tree; priors from the same-key RangeFile `class_weights` (§4.4.2). */
export function makeHuFullAdapter(file: FullHandFile, opts: { sol: SolutionId; priors: number[] | null }): TreeAdapter {
  return makeFhAdapter(file, {
    sol: { ...opts.sol, src: 'full' }, priors: opts.priors, priorsSource: opts.priors ? 'file' : 'none',
    seatLabels: ['LP', 'BB'], postLabels: [...(POST_LABELS[opts.sol.game] ?? [])],
  });
}
