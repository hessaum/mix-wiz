// Adapters barrel (re-exported by `@data`) and `loadAdapter` (SPEC §4.4). Owner: WP0b.
// Adapters are memoized per parsed file object (WeakMap), so they live exactly as long as the file stays in its cache tier
// (big: full / tdwalk, cap 2).
import type { SolutionId } from '../../contracts/ids.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import { defaultHuSrc, solutionKey } from '../../domain/games.ts';
import { ensureTdEquivalence, fileFor, registerTdSummary } from '../catalog.ts';
import { fileNames, loadFullHand, loadHumc, loadSixMax, loadSpot, loadTd, loadTdWalk, isAbortError, type LoadOpts, type RangeFile } from '../loaders.ts';
import type { TdSummaryView } from './tdSummary.ts';
import type { SnowReportView } from './snow.ts';
import { makeHuPreAdapter } from './huPre.ts';
import { makeHuFullAdapter } from './huFull.ts';
import { makeTdWalkAdapter } from './tdWalk.ts';
import { makeMwAdapter } from './mw.ts';
import { makeRcAdapter } from './rc.ts';
import { makeTdSummary } from './tdSummary.ts';
import { makeSnowReport } from './snow.ts';
import { ensurePreviewGuard } from '../derive/previewLazy.ts';
import { priorsFrom } from './common.ts';

export * from './common.ts';
export * from './fhTree.ts';
export * from './huPre.ts';
export * from './huFull.ts';
export * from './tdWalk.ts';
export * from './mw.ts';
export * from './mwBetting.ts';
export * from './rc.ts';
export * from './tdSummary.ts';
export * from './snow.ts';
export * from './flLabels.ts';

const memo = new WeakMap<object, Map<string, unknown>>();
function memoOn<T>(file: object, key: string, make: () => T): T {
  let m = memo.get(file);
  if (!m) { m = new Map(); memo.set(file, m); }
  if (!m.has(key)) m.set(key, make());
  return m.get(key) as T;
}

const priorsOf = (r: RangeFile | null) => (r ? priorsFrom(r.classes, r.class_weights) : null);
const soft = <T,>(p: Promise<T>): Promise<T | null> => p.catch((e: unknown) => { if (isAbortError(e)) throw e; return null; });

/** Fetches the files of a solution (and companions) and builds its adapter, keyed by solutionKey (cache tier `big` for full/tdwalk). */
export async function loadAdapter(sol: SolutionId, opts?: LoadOpts): Promise<TreeAdapter> {
  const key = solutionKey(sol);
  const withFile = (ad: TreeAdapter): TreeAdapter => (ad.file ? ad : Object.assign(ad, { file: fileFor(sol) }));
  switch (sol.family) {
    case 'hu': {
      const src = sol.src ?? defaultHuSrc(sol.game, sol.fmt, sol.depth);
      if (src === 'full') {
        // the 9 KB RangeFile first (priors, and the preview while the tree loads, gated by the lazily loaded guard), then the
        // big tree with progress
        const [spot] = await Promise.all([soft(loadSpot(sol.game, sol.fmt, sol.depth, { signal: opts?.signal })), ensurePreviewGuard()]);
        const full = await loadFullHand(sol.game, sol.fmt, sol.depth, opts);
        return memoOn(full.data, key, () => withFile(makeHuFullAdapter(full.data, { sol: { ...sol, src: 'full' }, priors: priorsOf(spot?.data ?? null) })));
      }
      const spot = await loadSpot(sol.game, sol.fmt, sol.depth, opts);
      return memoOn(spot.data, key, () => withFile(makeHuPreAdapter(spot.data, { sol: { ...sol, src: 'pre' }, fullExists: false })));
    }
    case 'mw': {
      const r = await loadSixMax(`${sol.game}_${sol.seats ?? 6}max_${sol.fmt}_${sol.depth}bb`, opts);
      return memoOn(r.data, key, () => withFile(makeMwAdapter(r.data, { sol })));
    }
    case 'rc': {
      const r = await loadHumc(sol.game, sol.fmt, sol.depth, opts);
      return memoOn(r.data, key, () => withFile(makeRcAdapter(r.data, { sol })));
    }
    case 'td': {
      const borrow = sol.game === 'deuce' || sol.game === 'a5';
      // the 8 KB summary carries `cap` / `late_draws` (two of the five §5.1 td certificates); fetched beside the priors
      const [pri, sum] = await Promise.all([
        borrow ? soft(loadSpot(sol.game, 'cash', 100, { signal: opts?.signal })) : Promise.resolve(null),
        soft(loadTd(sol.game, sol.fmt, sol.depth, { signal: opts?.signal })),
      ]);
      if (sum) registerTdSummary(sol, sum.data);
      const w = await loadTdWalk(sol.game, sol.fmt, sol.depth, opts);
      return memoOn(w.data, sum ? key : `${key}|nosum`, () => {
        const priors = priorsOf(pri?.data ?? null);
        // the walk tree is what Strategy / Ranges / Composition read, so the status bar names it (not the 8 KB summary;
        // Library › Quality finds the td row through its companions)
        const ad = makeTdWalkAdapter(w.data, { sol, priors, priorsSource: priors ? 'borrowed' : 'none', summary: sum?.data ?? null });
        return ad.file ? ad : Object.assign(ad, { file: fileNames.tdWalk(sol.game, sol.fmt, sol.depth) });
      });
    }
  }
}

export async function loadTdSummaryView(sol: SolutionId, opts?: LoadOpts): Promise<TdSummaryView> {
  const r = await loadTd(sol.game, sol.fmt, sol.depth, opts);
  registerTdSummary(sol, r.data);
  // hash the rest of the equivalence group (8 KB each) so the "verified by hash" note is real (§2.14.4)
  await ensureTdEquivalence(sol, { signal: opts?.signal }).catch((e: unknown) => { if (isAbortError(e)) throw e; });
  return memoOn(r.data, 'summary', () => makeTdSummary(r.data));
}

export async function loadSnowReport(sol: SolutionId, opts?: LoadOpts): Promise<SnowReportView> {
  const r = await loadHumc(sol.game, sol.fmt, sol.depth, opts);
  return memoOn(r.data, 'snow', () => makeSnowReport(r.data));
}
