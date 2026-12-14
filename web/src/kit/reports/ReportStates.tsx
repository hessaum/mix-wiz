// Loading / missing / error / unsupported states of a report body (§2.12 states catalogue). Owner: WP7.
//   missing  — not in the catalog, or 404 / non-JSON body: EmptyState "This solution file isn't available (`<file>`)"
//              (or "… isn't in the catalog") + [Go to nearest solved] (snaps `a=` with resolveSolution)
//   error    — network: Banner with Retry; stale content kept
import type { ReactNode } from 'react';
import type { Res, SolutionId } from '@contracts';
import { useCatalog } from '@app';
import { fileFor, resolveSolution } from '@data';
import { solutionKey, solutionTitle } from '@domain';
import { Banner, EmptyState, Skeleton } from '@ds';
import { attempt } from './lib/line.ts';
import s from './Report.module.css';

export function ReportLoading({ label = 'Loading solution…', progress }: { label?: string; progress?: { loaded: number; total: number | null } }) {
  const pct = progress && progress.total ? Math.min(99, Math.round((progress.loaded / progress.total) * 100)) : null;
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
  return (
    <div className={s.section} aria-busy="true">
      <p className={s.muted}>
        {label}
        {progress && progress.total ? ` ${mb(progress.loaded)} / ${mb(progress.total)} (${pct}%)` : progress ? ` ${mb(progress.loaded)}` : ''}
      </p>
      <Skeleton shape="table" rows={7} cols={6} />
    </div>
  );
}

/** The nearest solved neighbour of `sol` (another depth of the same family / game / format when `sol` itself is listed). */
export function nearestSolved(cat: ReturnType<typeof useCatalog>, sol: SolutionId): SolutionId | null {
  if (!cat.loaded(sol.family)) return null;
  const snapped = attempt<SolutionId | null>(() => resolveSolution(cat, sol).sol, () => null);
  if (snapped && solutionKey(snapped) !== solutionKey(sol)) return snapped;
  const depths = cat.depths(sol.family, sol.game, sol.fmt, sol.seats).filter((d) => d !== sol.depth);
  if (!depths.length) return null;
  const d = [...depths].sort((x, y) => Math.abs(x - sol.depth) - Math.abs(y - sol.depth) || y - x)[0];
  return attempt<SolutionId | null>(() => resolveSolution(cat, { ...sol, depth: d }).sol, () => null);
}

export function MissingSolution({ sol, onSnap, file, onRetry }: { sol: SolutionId; onSnap?(sol: SolutionId): void; file?: string; onRetry?(): void }) {
  const cat = useCatalog(sol.family);
  const listed = cat.loaded(sol.family) ? cat.has(sol) : null;
  const near = nearestSolved(cat, sol);
  const name = file ?? attempt(() => fileFor(sol), () => '');
  const action = near && onSnap ? { label: `Go to nearest solved (${solutionTitle(near)})`, run: () => onSnap(near) } : onRetry ? { label: 'Retry', run: onRetry } : undefined;
  if (listed === false) {
    return (
      <div data-test="report-missing" data-missing="catalog">
        <EmptyState icon="warn" title={`This solution isn't in the catalog (${solutionTitle(sol)})`}
          body={`No solution file exists for this combination${name ? ` (${name})` : ''}.${near ? ` The nearest solved one is ${solutionTitle(near)}.` : ''}`} action={action} />
      </div>
    );
  }
  return (
    <div data-test="report-missing" data-missing="file">
      <EmptyState icon="warn" title={`This solution file isn't available${name ? ` (${name})` : ''}`}
        body={`The server returned no data for ${solutionTitle(sol)} (missing or not a solution file).`} action={action} />
    </div>
  );
}

/** Renders the right state for a single-solution resource, or the children with its data (stale data stays visible while switching). */
export function SolGate<T>({ res, children, file, sol, onSnap }: { res: Res<T>; file?: string; sol?: SolutionId; onSnap?(sol: SolutionId): void; children(data: T, stale: boolean): ReactNode }) {
  const data = res.data ?? res.prev;
  if (res.status === 'missing') {
    if (sol) return <MissingSolution sol={sol} onSnap={onSnap} file={file} onRetry={res.retry} />;
    return <EmptyState icon="warn" title={`This solution file isn't available${file ? ` (${file})` : ''}`} body="The server returned no data for this file." />;
  }
  if (!data) {
    if (res.status === 'error') return <Banner kind="error" title="Couldn't load the solution" body={res.error} action={{ label: 'Retry', run: res.retry }} />;
    if (res.status === 'idle') return <EmptyState icon="info" title="Choose a solution" body="Pick a solution above to build this report." />;
    return <ReportLoading progress={res.progress} />;
  }
  const stale = res.data == null;
  return (
    <>
      {res.status === 'error' && <Banner kind="error" title="Couldn't refresh the report" body={res.error} action={{ label: 'Retry', run: res.retry }} />}
      <div style={stale ? { opacity: 0.6, transition: 'opacity var(--dur-2)' } : undefined} aria-busy={stale || undefined}>{children(data, stale)}</div>
    </>
  );
}

export function Unsupported({ reason, action }: { reason: string; action?: { label: string; run(): void } }) {
  return <EmptyState icon="info" title="Not available for this solution" body={reason} action={action} />;
}
