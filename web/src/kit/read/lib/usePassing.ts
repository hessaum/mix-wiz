// Filter weights per row for the Strategy widgets and the Filters footer (SPEC §2.3.7): class / kind / action / mixed /
// close filters plus the worker-backed Key cards (`keyRanks`) and Pattern (`matchShare`) composition shares. Worker
// results are memoized per key at module level, so the matrix, the table, the Actions table and the Filters footer share
// one request.
import { useMemo } from 'react';
import type { GameSlug, NodeView } from '@contracts';
import { parseHandDsl } from '@domain';
import { isNarrowing, passWeights, type ReadFilter } from './filters.ts';
import { mixOf, rowWeights, sum } from './model.ts';
import { useAsync, useReadSources } from './sources.tsx';

const memo = new Map<string, Promise<unknown>>();
function shared<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = f();
    memo.set(key, p);
    p.catch(() => memo.delete(key));
    if (memo.size > 64) memo.delete(memo.keys().next().value as string);
  }
  return p;
}

export interface Passing {
  /** Passing weight per row in [0, 1] (1 everywhere when nothing narrows). */
  weights: number[];
  /** True when a narrowing filter is set (class, kind, action, mixed, close, key cards, pattern). */
  active: boolean;
  /** Share of the node range passing the filters (0..1). */
  passing: number;
  /** Reach-weighted mix of the passing rows (aligned with node.actions); null when nothing passes. */
  mix: number[] | null;
  /** Passing reach of dealt hands (Σ reach · weight); null without reach. */
  passReach: number | null;
  classes: number;
  pat: ReturnType<typeof parseHandDsl> | null;
  keyRes: ReturnType<typeof useAsync<Float32Array>>;
  matchRes: ReturnType<typeof useAsync<Float32Array>>;
}


export function usePassing(node: NodeView, reach: ArrayLike<number> | null, f: ReadFilter, game: GameSlug): Passing {
  const src = useReadSources();
  const space = node.rows[0]?.space ?? 'pre';
  const keyKey = f.keyRanks?.length && game !== 'badugi' ? `keys:${game}:${f.keyRanks.join('.')}` : null;
  const keyRes = useAsync<Float32Array>(keyKey, () => shared(keyKey as string, () =>
    src.worker({ t: 'keyRanks', game, ranks: (f.keyRanks ?? []).map((r) => r - 2) }) as Promise<Float32Array>));
  const pat = useMemo(() => (f.pattern ? parseHandDsl(f.pattern, game, { classes: node.rows.map((r) => ({ slug: r.key, label: r.label, short: r.short })) }) : null), [f.pattern, game, node.rows]);
  const matchKey = f.pattern && pat?.ok && game !== 'badugi' ? `match:${game}:${space}:${f.pattern}` : null;
  const matchRes = useAsync<Float32Array>(matchKey, () => shared(matchKey as string, () =>
    src.worker({ t: 'matchShare', game, space, pattern: f.pattern as string }) as Promise<Float32Array>));
  const keyShare = keyRes.data ?? keyRes.prev;
  const matchShare = matchRes.data ?? matchRes.prev;
  return useMemo(() => {
    const weights = passWeights(node, f, { keyShare, matchShare });
    const w = rowWeights(node, reach);
    const total = sum(w);
    const passing = total > 0 ? w.reduce((t, x, i) => t + x * weights[i], 0) / total : 0;
    const eff = Float64Array.from(w, (x, i) => x * weights[i]);
    const mix = sum(Array.from(eff)) > 0 ? mixOf(node, eff) : null;
    const hasReach = !!reach && reach.length === node.rows.length;
    const passReach = hasReach ? node.rows.reduce((t, _, i) => t + (node.rowStatus[i] === 'on' ? Math.max(0, Number(reach[i]) || 0) * weights[i] : 0), 0) : null;
    return { weights, active: isNarrowing(f), passing, mix, passReach, classes: weights.filter((x) => x > 0).length, pat, keyRes, matchRes };
  }, [node, f, keyShare, matchShare, reach, pat, keyRes, matchRes]);
}
