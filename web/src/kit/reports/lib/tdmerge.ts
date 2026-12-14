// TD depth-column merge for the depth report (§2.7, §2.14.4): only depths whose summaries are VERIFIED identical (hash
// equal, `ensureTdEquivalence` from @data, passed in) collapse into one column. Pure module. Owner: WP7.
import type { Fmt, SolutionId } from '../../../contracts/ids.ts';
import { FMT_LABEL, solutionKey } from '../../../domain/games.ts';

const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';

/**
 * Verified TD equivalence of every column: `ensureTdEquivalence` once per static group (a member already covered by an
 * earlier group's result is skipped). key → verified keys (incl. itself), or null when unverified / a group of one.
 */
export async function tdEquivalenceGroups(
  sols: readonly SolutionId[], ensure: (sol: SolutionId, opts: { signal?: AbortSignal }) => Promise<string[] | null>, signal?: AbortSignal,
): Promise<Record<string, string[] | null>> {
  const out: Record<string, string[] | null> = {};
  for (const sol of sols) {
    const key = solutionKey(sol);
    if (key in out) continue;
    let eq: string[] | null;
    try { eq = await ensure(sol, { signal }); } catch (e) { if (isAbort(e)) throw e; eq = null; }
    out[key] = eq;
    for (const k of eq ?? []) if (!(k in out)) out[k] = eq;
  }
  return out;
}

/**
 * TD column merge (§2.14): columns in one VERIFIED group collapse into one ("Cash 25–200"). `groups` null = the check is
 * pending or not TD: columns stay separate.
 */
export function mergeTdColumns<C extends { key: string; fmt: Fmt; depth: number; label: string; merged?: string }>(
  allCols: readonly C[], groups: Record<string, readonly string[] | null> | null,
): { cols: C[]; tdBanner: string | null } {
  if (!groups) return { cols: [...allCols], tdBanner: null };
  const out: C[] = [];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const c of allCols) {
    if (seen.has(c.key)) continue;
    const eq = groups[c.key] ?? [c.key];
    const group = allCols.filter((x) => x.key === c.key || eq.includes(x.key));
    group.forEach((g) => seen.add(g.key));
    if (group.length > 1) {
      // a range when the group is contiguous in column order, else the depths themselves (a verified gap stays visible)
      const idx = group.map((g) => allCols.indexOf(g));
      const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
      const lbl = `${FMT_LABEL[c.fmt]} ${contiguous ? `${group[0].depth}–${group[group.length - 1].depth}` : group.map((g) => g.depth).join('/')}`;
      merged.push(`${lbl} identical`);
      out.push({ ...c, label: lbl, merged: lbl });
    } else out.push(c);
  }
  return { cols: out, tdBanner: merged.length ? merged.join('; ') : null };
}
