// Shared adapter helpers (SPEC §4.4): row infos, node memo (LRU 512), line-token matching and the generic resolver.
// Pure module (relative `.ts` imports). Owner: WP0b.
import type { Family, GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { ActionView, Capabilities, NodeView, PathStep, ResolveResult, RowInfo, RowStatus, TreeAdapter } from '../../contracts/node.ts';
import type { StudyTab, ViewMode } from '../../contracts/route.ts';
import { classKind, classShort } from '../../domain/classes.ts';
import { postIndex, postTierLabel } from '../../domain/postLabels.ts';
import { parseLineToken } from '../../domain/units.ts';
import { createLru } from '../cache.ts';
import { ROW_ON } from '../derive/rowStatus.ts';
import type { ClassInfo } from '../loaders.ts';

/**
 * Class priors from a file's `class_weights` in `classes` order, normalized to sum to 1. The shipped weights are rounded
 * (deuce cash-100 sums to 1.0001), which would otherwise read as "100.01% of dealt" at the root. Null when absent.
 */
export function priorsFrom(classes: readonly { slug: string }[], weights: Readonly<Record<string, number>> | null | undefined): number[] | null {
  if (!weights) return null;
  const w = classes.map((c) => Math.max(0, Number(weights[c.slug]) || 0));
  const tot = w.reduce((s, v) => s + v, 0);
  return tot > 0 ? w.map((v) => v / tot) : w;
}

/**
 * Optional adapter extension (hu, rc, td): chips each seat has committed to the pot so far at a node (live money; dead
 * blinds and antes excluded), or null for an unknown id. Multiway nodes carry this in `NodeView.betting` instead.
 */
export interface CommittedSource { committedOf(id: string): number[] | null }

/** Per-seat committed chips at a node: `betting.invested` (mw), else the adapter's `committedOf` (hu / rc / td), else null. */
export function committedAt(adapter: TreeAdapter, node: NodeView): number[] | null {
  if (node.betting) return node.betting.invested;
  const src = adapter as TreeAdapter & Partial<CommittedSource>;
  return typeof src.committedOf === 'function' ? src.committedOf(node.id) : null;
}

/** Pre-space rows in file order (D25). */
export function preRows(game: GameSlug, classes: readonly ClassInfo[]): RowInfo[] {
  return classes.map((c) => {
    const kind = classKind(game, c.slug);
    const r: RowInfo = { key: c.slug, label: c.label, short: classShort(game, c.slug), space: 'pre' };
    if (kind) r.kind = kind;
    return r;
  });
}

/** Post-space rows `m<i>`, ordered numerically (gotcha 46) and relabelled with POST_LABELS[game] (gotcha 102). */
export function postRows(game: GameSlug, postClasses: readonly ClassInfo[], labels?: readonly string[]): RowInfo[] {
  const idx = postClasses.map((c, i) => ({ c, i, m: postIndex(c.slug) ?? i })).sort((a, b) => a.m - b.m);
  return idx.map(({ m }) => ({ key: `m${m}`, label: labels?.[m] ?? postTierLabel(game, m), short: classShort(game, `m${m}`), space: 'post' as const }));
}

/** Source-row permutation for post rows (file order → numeric m order). */
export function postRowOrder(postClasses: readonly ClassInfo[]): number[] {
  return postClasses.map((c, i) => ({ i, m: postIndex(c.slug) ?? i })).sort((a, b) => a.m - b.m).map((x) => x.i);
}

/** Row status from priors and the strategy (impossible > off > on). */
export function rowStatusOf(strategy: readonly (readonly number[])[], priors: readonly number[] | null, space: 'pre' | 'post'): RowStatus[] {
  return strategy.map((row, i) => {
    if (space === 'pre' && priors && priors[i] === 0) return 'impossible';
    let mx = 0;
    for (const v of row) if (v > mx) mx = v;
    return mx <= ROW_ON ? 'off' : 'on';
  });
}

/** Memo of node views (LRU 512, §4.4). */
export function nodeMemo(build: (id: string) => NodeView | null): (id: string) => NodeView | null {
  const lru = createLru<NodeView | null>(512);
  return (id) => {
    const key = String(id);
    const hit = lru.get(key);
    if (hit !== undefined) return hit;
    const v = build(key);
    lru.set(key, v);
    return v;
  };
}

/** Index of the display action a line token selects at a node (§1.3.2), or -1. */
export function matchToken(actions: readonly ActionView[], tok: string): number {
  const t = parseLineToken(tok);
  if (!t) return -1;
  const find = (pred: (a: ActionView) => boolean) => actions.findIndex(pred);
  switch (t.t) {
    case 'f': return find((a) => a.family === 'fold');
    case 'x': return find((a) => a.key === 'check');
    case 'c': return find((a) => a.key === 'call' || a.key === 'complete');
    case 'l': return find((a) => a.key === 'limp');
    case 'a': return find((a) => a.family === 'allin');
    case 'p': return find((a) => a.key === 'pat');
    case 'd': return find((a) => a.key === `d${t.n}`);
    case 'r': {
      const cands = actions.map((a, i) => ({ a, i })).filter(({ a }) => a.family === 'aggressive' && a.token.startsWith('r'));
      if (!cands.length) return -1;
      if (t.size != null) {
        let best = cands[0];
        for (const c of cands) if (Math.abs((c.a.sizeBb ?? 0) - t.size) < Math.abs((best.a.sizeBb ?? 0) - t.size)) best = c;
        return best.i;
      }
      return cands.reduce((m, c) => ((c.a.sizeBb ?? Infinity) < (m.a.sizeBb ?? Infinity) ? c : m)).i;
    }
    case 'b': {
      const cands = actions.map((a, i) => ({ a, i })).filter(({ a }) => a.family === 'aggressive' && a.token.startsWith('b'));
      if (!cands.length) return -1;
      if (t.pct != null && cands.some((c) => c.a.potPct != null)) {
        let best = cands[0];
        for (const c of cands) if (Math.abs((c.a.potPct ?? Infinity) - t.pct) < Math.abs((best.a.potPct ?? Infinity) - t.pct)) best = c;
        return best.i;
      }
      return cands.reduce((m, c) => ((c.a.sizeBb ?? Infinity) < (m.a.sizeBb ?? Infinity) ? c : m)).i;
    }
    default: return -1;
  }
}

/** True when the child of this action can be stepped into (it has a node id). */
export const enterable = (a: ActionView) => a.child.id != null && (a.child.state === 'node' || a.child.state === 'terminal' || a.child.state === 'empty');

/** Path from the root to `id` via parentOf (for `~<id>` escapes). */
export function pathTo(ad: Pick<TreeAdapter, 'parentOf' | 'node' | 'rootId'>, id: string): PathStep[] | null {
  const steps: PathStep[] = [];
  let cur = id;
  for (let guard = 0; guard < 10000 && cur !== ad.rootId; guard++) {
    const p = ad.parentOf(cur);
    if (!p) return null;
    const a = ad.node(p.parentId)?.actions[p.actionIdx];
    steps.push({ nodeId: p.parentId, actionIdx: p.actionIdx, token: a?.token ?? '?' });
    cur = p.parentId;
  }
  return cur === ad.rootId ? steps.reverse() : null;
}

/**
 * Generic resolver (§1.3.2): walks tokens from the root; `@POS` (multiway) folds until POS acts; `~id` jumps to a raw id.
 * Stops at the deepest resolved node (status `partial`) when a token does not match or its child has no node.
 */
export function resolveTokens(ad: Pick<TreeAdapter, 'node' | 'parentOf' | 'rootId'>, tokens: readonly string[]): ResolveResult {
  const path: PathStep[] = [];
  let id = ad.rootId;
  let consumed = 0;
  for (const tok of tokens) {
    if (tok.startsWith('~')) {
      const target = tok.slice(1);
      const p = ad.node(target) ? pathTo(ad, target) : null;
      if (!p) break;
      path.length = 0;
      path.push(...p);
      id = target;
      consumed++;
      continue;
    }
    if (tok.startsWith('@')) {
      const pos = tok.slice(1);
      let ok = true;
      for (let guard = 0; guard < 16; guard++) {
        const n = ad.node(id);
        if (!n || !n.actor) { ok = false; break; }
        if (n.actor.label === pos) break;
        const fi = n.actions.findIndex((a) => a.family === 'fold');
        if (fi < 0 || !enterable(n.actions[fi]) || n.actions[fi].child.state === 'terminal') { ok = false; break; }
        path.push({ nodeId: id, actionIdx: fi, token: 'f' });
        id = n.actions[fi].child.id as string;
      }
      const n = ad.node(id);
      if (!ok || !n?.actor || n.actor.label !== pos) break;
      consumed++;
      continue;
    }
    const n = ad.node(id);
    if (!n || n.kind === 'terminal') break;
    const ai = matchToken(n.actions, tok);
    if (ai < 0) break;
    const a = n.actions[ai];
    if (!enterable(a)) break;
    path.push({ nodeId: id, actionIdx: ai, token: a.token });
    id = a.child.id as string;
    consumed++;
  }
  return { path, nodeId: id, consumed, status: consumed === tokens.length ? 'ok' : 'partial' };
}

/** Plain canonical writer: the display token of each step. */
export function plainTokens(ad: Pick<TreeAdapter, 'node'>, path: readonly PathStep[]): string[] {
  return path.map((s) => ad.node(s.nodeId)?.actions[s.actionIdx]?.token ?? s.token);
}

/** Permutes columns: out[r][d] = src[r][perm[d]]. */
export function permuteCols(src: readonly (readonly number[])[] | undefined, perm: readonly number[]): number[][] {
  return (src ?? []).map((row) => perm.map((j) => row[j] ?? 0));
}

const ALL_TABS: StudyTab[] = ['strategy', 'ranges', 'breakdown', 'reports'];

/** Capabilities per family / source (§2.3.4 view table, §2.7 report kinds). */
export function capabilitiesFor(sol: SolutionId, opts: { priors: 'file' | 'borrowed' | 'none'; postModel: boolean }): Capabilities {
  const f: Family = sol.family;
  if (f === 'hu' && sol.src === 'full') {
    return {
      ev: true, priors: opts.priors, postModel: opts.postModel, equity: 'both',
      views: ['s', 'sev', 'seq', 'ev', 'loss', 'cmp', 'eq', 'eqr', 'imp', 'all', 'rng', 'diff'], tabs: ALL_TABS,
      reports: ['pots', 'oppdraw', 'depth', 'game', 'classx', 'compare', 'quality'], grading: 'ev', oppDrawSelector: 'full',
    };
  }
  if (f === 'hu') {
    return {
      ev: false, priors: opts.priors, postModel: false, equity: 'research',
      views: ['s', 'seq', 'eq', 'imp', 'rng', 'diff'], tabs: ALL_TABS,
      reports: ['depth', 'game', 'avr', 'classx', 'compare', 'quality'], grading: 'freq', oppDrawSelector: 'none',
    };
  }
  if (f === 'mw') {
    return {
      ev: false, priors: opts.priors, postModel: false, equity: 'none', views: ['s', 'rng', 'diff'], tabs: ALL_TABS,
      reports: ['positions', 'depth', 'game', 'classx', 'compare', 'quality'], grading: 'freq', oppDrawSelector: 'none',
    };
  }
  if (f === 'rc') {
    return {
      ev: false, priors: opts.priors, postModel: false, equity: 'research', views: ['s', 'seq', 'eq', 'imp', 'rng', 'diff'],
      tabs: [...ALL_TABS, 'snow'], reports: ['cardremoval', 'avr', 'depth', 'game', 'classx', 'compare', 'quality'], grading: 'freq', oppDrawSelector: 'partial',
    };
  }
  const views: ViewMode[] = ['s', 'sev', 'ev', 'loss', 'cmp', 'all'];
  if (opts.postModel) views.push('imp');
  views.push('rng', 'diff');
  return {
    ev: true, priors: opts.priors, postModel: opts.postModel, equity: 'none', views,
    tabs: [...ALL_TABS, 'summary'], reports: ['streets', 'depth', 'game', 'classx', 'compare', 'quality'], grading: 'ev', oppDrawSelector: 'full',
  };
}
