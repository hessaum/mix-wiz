// Abstract vs real (`avr`, §2.7): the HU preflop + draw (abstract CFR+) solve next to the real-card MCCFR solve of the
// SAME game / format / depth, ladders side by side with a Δ column. B is always derived from A (no free B picker); a
// mismatched `b=` is ignored with a notice that points to Spot vs spot. Default sort: class order. Owner: WP7.
import type { SolutionId } from '@contracts';
import { useRouter } from '@app';
import { solutionKey, solutionTitle } from '@domain';
import { Banner } from '@ds';
import { useReportParams } from './links.tsx';
import { kindSupport, type ParamPatch } from './lib/params.ts';
import { PairReport } from './Pair.tsx';
import { ReportFrame } from './ReportFrame.tsx';
import { Unsupported } from './ReportStates.tsx';

export interface AvrReportProps { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void }

/** The abstract (hu/pre) and real-card (rc) solutions of the pair; `a` may name either side. */
export function avrPair(a: SolutionId): { abs: SolutionId; real: SolutionId } {
  const abs: SolutionId = a.family === 'rc' ? { family: 'hu', game: a.game, fmt: a.fmt, depth: a.depth, src: 'pre' } : a;
  return { abs, real: { family: 'rc', game: abs.game, fmt: abs.fmt, depth: abs.depth } };
}

export function AvrReport({ params, embedded, onParams }: AvrReportProps) {
  const { navigate } = useRouter();
  const { p, set } = useReportParams(params, onParams);
  const a0: SolutionId = p.a ?? { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' };
  const { abs, real } = avrPair(a0);
  const support = kindSupport('avr', abs);
  if (support !== true) {
    return (
      <ReportFrame kind="avr" embedded={embedded} metric="s" metricsEnabled={{ s: true, ev: true, eq: true }} players="hero" actions="all" groupBy="class" groupOptions={[]} highlight="none" view="table" allRow={null}
        hide={{ metric: true, players: true, actions: true, groupBy: true, highlight: true, view: true, filters: true }} onChange={() => {}}>
        <Unsupported reason={support} action={{ label: 'Use the preflop + draw source', run: () => set({ a: { ...abs, src: 'pre' } }) }} />
      </ReportFrame>
    );
  }
  const ignoredB = p.b && solutionKey(p.b) !== solutionKey(real) ? p.b : null;
  const notice = ignoredB && (
    <Banner kind="info" title={`B follows A: ${solutionTitle(ignoredB)} was replaced by ${solutionTitle(real)}`}
      body="Abstract vs real always pairs the same game, format and depth. Compare any two solutions in Spot vs spot."
      action={{ label: 'Open in Spot vs spot', run: () => navigate({ area: 'reports', kind: 'compare', params: { a: solutionKey(abs), b: solutionKey(ignoredB), ...(params.n ? { n: params.n } : {}) } }) }} />
  );
  // a new A drops any b= (B is derived from A)
  const setAvr = (patch: ParamPatch) => set(patch.a !== undefined ? { ...patch, b: null } : patch);
  return (
    <PairReport kind="avr" a={abs} b={real} p={p} set={setAvr} embedded={embedded}
      families={{ a: ['hu'], b: ['rc'] }} labels={{ a: 'Abstract (A)', b: 'Real-card (B)' }}
      lockB="same game, format and depth as A" notice={notice}
      captions={<p>abstract CFR+ (60k) vs real-card MCCFR (30M): the abstract solve plays card classes with a modeled draw; the real-card solve deals real hands, so blockers and exact draws are part of its strategy. Δ = real − abstract, in percentage points.</p>} />
  );
}
