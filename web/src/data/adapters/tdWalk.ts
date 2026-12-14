// Fixed-limit triple-draw walk tree adapter (SPEC §4.4.2, D27). Pure module (relative `.ts` imports). Owner: WP0b.
import type { SolutionId } from '../../contracts/ids.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import { POST_LABELS } from '../../domain/postLabels.ts';
import type { FullHandFile, TdSummaryFile } from '../loaders.ts';
import { makeFhAdapter } from './fhTree.ts';

/** The summary fields the walk file lacks (§5.1 td certificates `Cap {cap} raises`, `Draw model: …`). */
export type TdSummaryExtras = Pick<TdSummaryFile, 'cap' | 'late_draws'>;

/**
 * TD walk tree; deuce/a5 priors borrowed from HU cash_100bb, badugi none (§4.4.2). Pass the same-key summary file (or
 * its `cap` / `late_draws`) so the certificates carry all five §5.1 td chips and `raisesLeft` uses the file's cap.
 */
export function makeTdWalkAdapter(file: FullHandFile, opts: { sol: SolutionId; priors: number[] | null; priorsSource: 'borrowed' | 'none'; summary?: Partial<TdSummaryExtras> | null }): TreeAdapter {
  const cap = typeof opts.summary?.cap === 'number' ? opts.summary.cap : undefined;
  const late = typeof opts.summary?.late_draws === 'number' ? opts.summary.late_draws : undefined;
  return makeFhAdapter(file, {
    sol: opts.sol, priors: opts.priors, priorsSource: opts.priors ? opts.priorsSource : 'none',
    seatLabels: ['SB', 'BB'], postLabels: [...(POST_LABELS[opts.sol.game] ?? [])],
    cap,
    certFile: cap != null || late != null ? { ...certFieldsOf(file), cap, late_draws: late } : undefined,
  });
}

/** The walk file's certificate fields (no nodes), merged with the summary extras. */
function certFieldsOf(f: FullHandFile): Record<string, unknown> {
  return { exploitability_mbb: f.exploitability_mbb, purified_exploitability_mbb: f.purified_exploitability_mbb, opener_ev_bb: f.opener_ev_bb, iterations: f.iterations };
}
