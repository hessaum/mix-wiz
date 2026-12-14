// The Lab result's method certificate (SPEC §2.8 RESULT header, §5.4): `labCertificate` plus the run state (running,
// stopped at N of M, partial exact enumeration). Pure (relative imports) so `node --test` runs it. Owner: WP8.
import type { Certificate } from '../../contracts/cert.ts';
import type { EquityResult } from '../../contracts/lab.ts';
import { labCertificate } from '../../data/certificates.ts';

/** Exact enumeration that ended early: stopped, or the engine's time budget ran out ("…the result is partial"). */
export function isPartialExact(r: Pick<EquityResult, 'method' | 'warnings'>, cancelled: boolean): boolean {
  return r.method === 'exact' && (cancelled || r.warnings.some((w) => /partial/i.test(w)));
}

/** Certificate for a shown result. `stoppedOf` is the sample budget of a stopped (cancelled) run. */
export function labResultCertificate(r: EquityResult, run: { running?: boolean; cancelled?: boolean; stoppedOf?: number }): Certificate {
  const cancelled = !!run.cancelled && !run.running;
  return labCertificate(r, { running: run.running, stoppedOf: cancelled ? run.stoppedOf : undefined, partial: isPartialExact(r, cancelled) });
}
