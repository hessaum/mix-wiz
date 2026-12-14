// Per-row equity, Improve % and EQR for the Strategy views (SPEC §2.3.4, §4.5.6). Pure module.
// Pre-draw rows read the research table (class average vs one opponent drawing k, D23; columns weighted by the
// opponent's draw distribution when its draw is not fixed); draw and post-draw rows use the
// card model: post tiers t get eq[t] = Σ_u opp[u]·share[t][u] / Σ_u opp[u]; pre classes at a draw node average that over
// their own draw mix and the class transition (deuce display classes aggregate their refined buckets by pre_prior).
import type { CardModel, GameSlug, NodeView, RowInfo } from '@contracts';
import type { EquityResearch } from '../../../data/loaders.ts';
import { POST_AXES, defaultImproveTarget } from '../../../domain/postLabels.ts';

/** Deuce `.bin` / card-model refined buckets (13) → display classes (11) (§0.3). */
export const DEUCE_BUCKET_TO_CLASS: readonly number[] = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Buckets of a display class with their pre_prior weights (identity outside deuce). */
export function classBuckets(game: GameSlug, classIdx: number, model: CardModel): { b: number; w: number }[] {
  if (game === 'deuce' && model.pre_prior.length === DEUCE_BUCKET_TO_CLASS.length) {
    const bs = DEUCE_BUCKET_TO_CLASS.map((c, b) => ({ c, b })).filter((x) => x.c === classIdx).map((x) => ({ b: x.b, w: model.pre_prior[x.b] ?? 0 }));
    const s = bs.reduce((t, x) => t + x.w, 0);
    return bs.map((x) => ({ b: x.b, w: s > 0 ? x.w / s : 1 / bs.length }));
  }
  return classIdx < model.transition.t.length ? [{ b: classIdx, w: 1 }] : [];
}

/** Class-level transition T[k][t] for display class `classIdx`. */
export function classTransition(game: GameSlug, classIdx: number, model: CardModel): number[][] | null {
  const bs = classBuckets(game, classIdx, model);
  if (!bs.length) return null;
  const T0 = model.transition.t[bs[0].b];
  if (!T0) return null;
  return T0.map((row, k) => row.map((_, t) => bs.reduce((s, x) => s + x.w * (model.transition.t[x.b]?.[k]?.[t] ?? 0), 0)));
}

/** Showdown share of each post tier vs an opponent post-tier distribution. */
export function tierEquity(model: CardModel, oppPost: ArrayLike<number>): number[] | null {
  const share = model.equity.share;
  let W = 0;
  for (let u = 0; u < oppPost.length; u++) W += Math.max(0, Number(oppPost[u]) || 0);
  if (W <= 0 || !share.length) return null;
  return share.map((row) => {
    let s = 0;
    for (let u = 0; u < oppPost.length; u++) s += (Math.max(0, Number(oppPost[u]) || 0) * (row[u] ?? 0));
    return s / W;
  });
}

const DRAW_COLS = ['pat', 'draw1', 'draw2', 'draw3'] as const;

/** A usable pat/D1/D2/D3 weight vector (length 4, some positive weight), else null. */
function validMix(mix: readonly (number | null)[] | null | undefined): readonly (number | null)[] | null {
  if (!mix || mix.length !== 4) return null;
  return mix.some((x) => typeof x === 'number' && x > 0) ? mix : null;
}

/**
 * Research equity per pre class: table[slug]['1'][col(oppDraw)] when the opponent's draw is known; otherwise the four
 * columns weighted by the opponent's draw distribution `oppDrawMix` (pat/D1/D2/D3, as data/derive/equityAtNode.ts).
 * With neither there is no single per-class number (null): an equal-weight mean would silently assume the opponent
 * stands pat / draws 1 / 2 / 3 equally often.
 */
export function researchEquity(rows: readonly RowInfo[], research: EquityResearch, oppDraw: number | null, oppDrawMix?: readonly (number | null)[] | null): (number | null)[] {
  const known = oppDraw != null && oppDraw >= 0 && oppDraw <= 3;
  const mix = known ? null : validMix(oppDrawMix);
  return rows.map((r) => {
    const cell = research.table[r.key]?.['1'];
    if (!cell) return null;
    if (known) return cell[DRAW_COLS[oppDraw]] ?? null;
    if (!mix) return null;
    let acc = 0, tot = 0;
    DRAW_COLS.forEach((c, i) => {
      const w = mix[i] ?? 0;
      const v = cell[c];
      if (w > 0 && typeof v === 'number') { acc += w * v; tot += w; }
    });
    return tot > 0 ? acc / tot : null;
  });
}

/** "62% pat · 30% D1 · 8% D2" (shares ≥ 0.5%, normalized), for EstimateTag / note wording. */
export function drawMixLabel(mix: readonly (number | null)[]): string {
  const tot = mix.reduce<number>((s, x) => s + (typeof x === 'number' && x > 0 ? x : 0), 0);
  if (tot <= 0) return '';
  const names = ['pat', 'D1', 'D2', 'D3'];
  return mix.map((x, i) => ({ p: (typeof x === 'number' && x > 0 ? x : 0) / tot, n: names[i] }))
    .filter((x) => x.p >= 0.005).map((x) => `${Math.round(x.p * 100)}% ${x.n}`).join(' · ');
}

/** The minimal tree surface the forward walk needs (a TreeAdapter satisfies it). */
export interface DrawWalkTree {
  node(id: string): NodeView | null;
  children(id: string): { action: { key: string }; childId: string | null }[];
}

/**
 * The distribution of `seat`'s draw count (pat/D1/D2/D3) at its next draw decision, looking forward from `startId`:
 * walks the subtree, playing every seat's strategy weighted by its reach (each seat's reach vector aligned with the pre
 * rows; `reach[s]` null = uniform), drops folds / terminals, and at `seat`'s first draw node adds
 * Σ_c r_seat(c)·σ[c][k] times the probability of the other seats' actions on the way. Returns the normalized mix, or null
 * when the seat never reaches a draw (or its reach does not fit the rows). Card removal between players is ignored.
 */
export function drawMixAhead(tree: DrawWalkTree, startId: string, seat: number, reach: Readonly<Record<number, ArrayLike<number> | null | undefined>>, maxNodes = 4000): [number, number, number, number] | null {
  const acc: [number, number, number, number] = [0, 0, 0, 0];
  let visited = 0;
  let failed = false;
  const walk = (id: string, reaches: Readonly<Record<number, ArrayLike<number> | null | undefined>>, w: number): void => {
    if (failed || w <= 0) return;
    if (++visited > maxNodes) { failed = true; return; }
    const n = tree.node(id);
    if (!n || n.kind === 'terminal' || !n.actor) return;
    const actor = n.actor.seat;
    const nr = n.rows.length;
    const rIn = reaches[actor];
    const r = rIn && rIn.length === nr ? rIn : null;
    if (rIn && !r && actor === seat) { failed = true; return; }
    const rw = (c: number) => (r ? Math.max(0, Number(r[c]) || 0) : n.rowStatus[c] === 'impossible' ? 0 : 1);
    let R = 0;
    for (let c = 0; c < nr; c++) R += rw(c);
    if (R <= 0) return;
    if (actor === seat && n.kind === 'draw') {
      n.actions.forEach((a, ai) => {
        const k = drawCount(a.key);
        if (k == null) return;
        let m = 0;
        for (let c = 0; c < nr; c++) m += rw(c) * (n.strategy[c]?.[ai] ?? 0);
        acc[k] += w * (r ? m : m / R);
      });
      return;
    }
    for (const ch of tree.children(id)) {
      if (!ch.childId) continue;
      const ai = n.actions.findIndex((a) => a.key === ch.action.key);
      if (ai < 0) continue;
      const nextR = new Float64Array(nr);
      let m = 0;
      for (let c = 0; c < nr; c++) { nextR[c] = rw(c) * (n.strategy[c]?.[ai] ?? 0); m += nextR[c]; }
      if (m <= 0) continue;
      if (actor === seat) walk(ch.childId, { ...reaches, [actor]: r ? nextR : nextR.map((x) => x / R) }, w);
      else walk(ch.childId, { ...reaches, [actor]: nextR }, w * (m / R));
    }
  };
  walk(startId, reach, 1);
  const tot = acc[0] + acc[1] + acc[2] + acc[3];
  if (failed || !(tot > 0)) return null;
  return acc.map((x) => x / tot) as [number, number, number, number];
}

/** `seat`'s draw count at its last draw decision on the path (0..3), or null when it has not drawn. */
export function lastDrawOnPath(tree: Pick<DrawWalkTree, 'node'>, path: readonly { nodeId: string; actionIdx: number }[], seat: number): number | null {
  for (let i = path.length - 1; i >= 0; i--) {
    const n = tree.node(path[i].nodeId);
    if (n?.kind === 'draw' && n.actor?.seat === seat) return drawCount(n.actions[path[i].actionIdx]?.key ?? '');
  }
  return null;
}

/** Draw count of a draw action (pat → 0 … d3 → 3); null for betting actions. */
export function drawCount(key: string): number | null {
  if (key === 'pat') return 0;
  const m = /^d([123])$/.exec(key);
  return m ? Number(m[1]) : null;
}

export interface RowMetricInput {
  game: GameSlug;
  node: NodeView;
  cardModel: CardModel | null;
  research: EquityResearch | null;
  /** Opponent post-tier reach (model) when the opponent has drawn; null otherwise. */
  oppPost: ArrayLike<number> | null;
  oppDraw: number | null;
  /** Opponent's pat/D1/D2/D3 distribution (weights the research columns when `oppDraw` is null; see drawMixAhead). */
  oppDrawMix?: readonly (number | null)[] | null;
}

/** Equity per row and its tag ("model" or "research"); null when no source applies. */
export function rowEquity(inp: RowMetricInput): { values: (number | null)[]; tag: 'model' | 'research' } | null {
  const { node, cardModel } = inp;
  const space = node.rows[0]?.space ?? 'pre';
  const eqPost = cardModel && inp.oppPost ? tierEquity(cardModel, inp.oppPost) : null;
  if (space === 'post') return eqPost ? { values: node.rows.map((_, t) => eqPost[t] ?? null), tag: 'model' } : null;
  if (node.kind === 'draw' && eqPost && cardModel) {
    const values = node.rows.map((_, c) => {
      const T = classTransition(inp.game, c, cardModel);
      if (!T) return null;
      let s = 0, w = 0;
      node.actions.forEach((a, ai) => {
        const k = drawCount(a.key);
        const p = node.strategy[c]?.[ai] ?? 0;
        if (k == null || p <= 0) return;
        s += p * (T[k] ?? []).reduce((acc, pt, t) => acc + pt * (eqPost[t] ?? 0), 0);
        w += p;
      });
      return w > 0 ? s / w : null;
    });
    return { values, tag: 'model' };
  }
  if (inp.research) {
    // No known opponent draw and no draw mix: no single per-class number (the class × opponent-draw columns remain).
    const values = researchEquity(node.rows, inp.research, inp.oppDraw, inp.oppDrawMix);
    return values.some((v) => v != null) ? { values, tag: 'research' } : null;
  }
  return null;
}

/**
 * 2-D post spaces (archie low × high, badeucy / badacey low × badugi class; key m<i> = lowIdx · cols + colIdx). On these
 * an index prefix is not "at or better": a tier is at or better than the target when it is at or better on BOTH axes
 * (product order). The last column of each axis means "anything" (no high / no badugi), so a target in the last column
 * constrains the low axis only.
 */
export const IMP_GRID = POST_AXES;

/** Default Improve % target per game (§2.3.4): deuce/a5 8-low, high two pair, archie 6-low (any high), split games 8-low with a badugi. */
export function defaultImpTarget(game: GameSlug, postRows: readonly RowInfo[]): string | null {
  const want = defaultImproveTarget(game);
  if (postRows.some((r) => r.key === want)) return want;
  return postRows[Math.min(3, postRows.length - 1)]?.key ?? null;
}

/** For each tier t: is t at or better than the target tier (index order on 1-D spaces, product order on 2-D grids)? */
export function impAtOrBetter(game: GameSlug, targetIdx: number, nTiers: number): boolean[] {
  const g = IMP_GRID[game];
  if (!g || nTiers !== g.rows.length * g.cols.length) return Array.from({ length: nTiers }, (_, t) => t <= targetIdx);
  const C = g.cols.length;
  const tl = Math.floor(targetIdx / C), tc = targetIdx % C;
  return Array.from({ length: nTiers }, (_, t) => Math.floor(t / C) <= tl && t % C <= tc);
}

/** Option label of an Improve % target ("8-low or better"; grids: "6-low or better (any high)", "8-low or better with a badugi"). */
export function impTargetLabel(game: GameSlug, targetIdx: number, fallback: string): string {
  const g = IMP_GRID[game];
  if (!g) return `${fallback} or better`;
  const C = g.cols.length;
  const lo = g.rows[Math.floor(targetIdx / C)], c = targetIdx % C;
  if (lo == null) return `${fallback} or better`;
  const split = game !== 'archie';
  const lowText = /^(no low|J\+ \/ pair|10\+ \/ pair)$/.test(lo) ? 'any low' : `${lo} or better`;
  if (c === C - 1) return split ? `${lowText} (badugi or not)` : `${lowText} (any high)`;
  if (split) return `${lowText} with ${c === 1 ? 'a badugi' : c === 0 ? 'a badugi (≤7)' : 'a 3-card badugi or better'}`;
  return `${lowText} with ${g.cols[c]} or better`;
}

/**
 * Improve % per pre class at a draw node: Σ_k σ[c][k] · Σ_{t ⪯ T} T[c][k][t] ("at or better" per impAtOrBetter: index order
 * on 1-D tier ladders, product order on the 2-D grids). With `onlyDraw` set, that k only (normalized to 1).
 */
export function rowImprove(game: GameSlug, node: NodeView, model: CardModel, targetIdx: number, onlyDraw: number | null): (number | null)[] {
  let ok: boolean[] | null = null;
  return node.rows.map((_, c) => {
    if (node.rowStatus[c] === 'impossible') return null;
    const T = classTransition(game, c, model);
    if (!T) return null;
    ok ??= impAtOrBetter(game, targetIdx, T[0]?.length ?? 0);
    const good = ok;
    const cum = (k: number) => (T[k] ?? []).reduce((s, p, t) => (good[t] ? s + p : s), 0);
    if (onlyDraw != null) return cum(onlyDraw);
    let s = 0, w = 0;
    node.actions.forEach((a, ai) => {
      const k = drawCount(a.key);
      const p = node.strategy[c]?.[ai] ?? 0;
      if (k == null || p <= 0) return;
      s += p * cum(k);
      w += p;
    });
    return w > 0 ? s / w : null;
  });
}

/** EQR = (EV + committed) / (eq · pot), per row (EV = Σσ·EV, net from hand start). */
export function rowEqr(evs: readonly (number | null)[], eq: readonly (number | null)[], committedBb: number, potBb: number): (number | null)[] {
  return evs.map((ev, i) => {
    const e = eq[i];
    if (ev == null || e == null || e <= 0 || potBb <= 0) return null;
    return (ev + committedBb) / (e * potBb);
  });
}

/** The actor's chips in the pot when the betting is level (HU): (pot − dead ante − toCall) / 2. */
export function committedHu(potBb: number | null, toCallBb: number | null, anteBb: number): number {
  if (potBb == null) return 0;
  return Math.max(0, (potBb - anteBb - (toCallBb ?? 0)) / 2);
}
