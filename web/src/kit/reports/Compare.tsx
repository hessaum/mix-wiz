// Spot vs spot (`compare`, §2.7): any two solutions at the same line; same game → paired ladders + Δ (and EV when both
// have EV in the same family), different games → side by side without Δ. Default sort: row order. Owner: WP7.
import type { SolutionId } from '@contracts';
import { useReportParams } from './links.tsx';
import { PairReport } from './Pair.tsx';

export interface CompareReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

export function CompareReport({ params, embedded, onParams }: CompareReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const a: SolutionId = p.a ?? { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' };
  const b: SolutionId = p.b ?? { ...a, depth: a.depth === 100 ? 50 : 100 };
  return (
    <PairReport kind="compare" a={a} b={b} p={p} set={set} embedded={embedded}
      families={{ a: ['hu', 'mw', 'rc', 'td'], b: ['hu', 'mw', 'rc', 'td'] }} labels={{ a: 'A', b: 'B' }}
      captions={<p>Both sides resolve the same line (<code>n=</code>). EVs are compared only within one solution family: each family measures EV from a different baseline. Δ = B − A in percentage points.</p>} />
  );
}
