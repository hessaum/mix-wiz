// The `equity` worker handler (SPEC §2.8, §4.6). Owner: WP9. Streams an `EquityProgress` every ~100 ms and returns the
// final `EquityResult`; a `cancel` for the request stops it between slices (the partial result is returned and dropped).
// With `req.slot` it runs one part of a split request (domain/equityParts.ts): its results carry the mergeable `part`,
// or it answers `equitySkipResult()` at once when the request cannot be split and part 0 runs it whole.
import type { EquityProgress, Handler } from '../../protocol.ts';
import { createEquityRun, validateEquityRequest } from '../../../../domain/equity.ts';
import { equitySkipResult } from '../../../../domain/equityParts.ts';
import { equityEnvFor } from './env.ts';
import { yieldToEvents } from './tables.ts';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export const equityHandler: Handler<'equity'> = async (req, ctx) => {
  const t0 = now();
  // input errors are not engine failures: the prefix tells the Lab not to offer Retry (EquityPage)
  const invalid = validateEquityRequest(req.req);
  if (invalid) throw new Error(`Invalid input: ${invalid}`);
  const env = await equityEnvFor(req.req);
  if (ctx.cancelled()) throw new Error('cancelled');
  const run = createEquityRun(req.req, req.seed, req.budget, env, req.slot ?? null);
  if (run.role === 'skip') return equitySkipResult();
  for (;;) {
    const r = run.step(100);
    const { done, ...res } = r;
    if (done) return res;
    const p: EquityProgress = { ...res, done: false, elapsedMs: now() - t0 };
    ctx.progress(p);
    await yieldToEvents();
    if (ctx.cancelled()) return res;
  }
};
