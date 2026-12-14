// Gallery-only Study context for the draw fixtures: the real hu/full adapter (WP0b `makeHuFullAdapter`) over
// `fullhand_<game>_cash_100bb.json` with priors from the same-key RangeFile, and a small reach-based DeriveApi
// (class reach × strategy; pre → post through the card model) standing in for `createDerive` until WP0b lands.
import { useEffect, useMemo, useState } from 'react';
import type { CardModel, DeriveApi, NodeInfo, NodeView, OffPathClass, PathStep, SolutionId, StudyCtx, StudyQuery, TreeAdapter } from '@contracts';
import { loadCardModel, loadFullHand, loadSpot, makeHuFullAdapter } from '@data';
import { modelHistogram } from '../logic/drawMakes.ts';
import { actionIndexOfCount, aggressiveShare, childNode, extendPath, pathTo } from '../logic/draws.ts';

const postIndex = (key: string) => Number(/^m(\d+)$/.exec(key)?.[1] ?? -1);

function nodeAfter(adapter: TreeAdapter, path: readonly PathStep[]): NodeView | null {
  if (!path.length) return adapter.node(adapter.rootId);
  const last = path[path.length - 1];
  const id = childNode(adapter, last.nodeId, last.actionIdx);
  return id ? adapter.node(id) : null;
}

export function createFixtureDerive(adapter: TreeAdapter, cm: CardModel | null): DeriveApi {
  const game = adapter.sol.game;
  const preRows = adapter.rowsFor('pre');
  const priors = adapter.priors() ?? preRows.map(() => 1);
  const nPost = adapter.rowsFor('post').length;

  const reachAlong: DeriveApi['reachAlong'] = (path, seat) => {
    const pre = Float64Array.from(priors);
    let post: Float64Array | null = null;
    for (const step of path) {
      const n = adapter.node(step.nodeId);
      if (!n || n.actor?.seat !== seat) continue;
      const a = step.actionIdx;
      if (n.rows[0]?.space === 'pre') {
        const k = n.kind === 'draw' ? n.actions[a]?.level ?? null : null;
        if (k != null && cm) post = new Float64Array(nPost);
        n.rows.forEach((r, i) => {
          const ci = preRows.findIndex((x) => x.key === r.key);
          if (ci < 0) return;
          pre[ci] *= n.strategy[i]?.[a] ?? 0;
          if (post && k != null) {
            const h = modelHistogram(game, ci, k, cm!);
            h?.forEach((p, t) => { if (t < nPost) post![t] += pre[ci] * p; });
          }
        });
      } else if (post) {
        n.rows.forEach((r, i) => { const t = postIndex(r.key); if (t >= 0) post![t] *= n.strategy[i]?.[a] ?? 0; });
      }
    }
    return { pre, post, model: !!post };
  };

  const weights = (n: NodeView, reach: Float64Array | null): number[] => n.rows.map((r, i) => {
    if (n.rowStatus[i] === 'impossible') return 0;
    if (!reach) return r.space === 'pre' ? priors[preRows.findIndex((x) => x.key === r.key)] ?? 0 : 1;
    const idx = r.space === 'pre' ? preRows.findIndex((x) => x.key === r.key) : postIndex(r.key);
    return idx >= 0 ? reach[idx] ?? 0 : 0;
  });

  const mix: DeriveApi['mix'] = (nodeId, reach) => {
    const n = adapter.node(nodeId);
    if (!n) return [];
    const w = weights(n, reach);
    const tot = w.reduce((a, b) => a + b, 0);
    return n.actions.map((_, a) => (tot > 0 ? n.rows.reduce((s, _r, i) => s + w[i] * (n.strategy[i]?.[a] ?? 0), 0) / tot : 0));
  };
  const actionEv: DeriveApi['actionEv'] = (nodeId, reach) => {
    const n = adapter.node(nodeId);
    if (!n?.ev) return n ? n.actions.map(() => null) : [];
    const w = weights(n, reach);
    return n.actions.map((_, a) => {
      let num = 0; let den = 0;
      n.rows.forEach((_r, i) => { const ev = n.ev![i]?.[a]; const x = w[i] * (n.strategy[i]?.[a] ?? 0); if (Number.isFinite(ev) && x > 0) { num += x * ev; den += x; } });
      return den > 0 ? num / den : null;
    });
  };
  const nodeEv: DeriveApi['nodeEv'] = (nodeId, reach) => {
    const n = adapter.node(nodeId);
    if (!n?.ev) return null;
    const w = weights(n, reach);
    let num = 0; let den = 0;
    n.rows.forEach((_r, i) => n.actions.forEach((_a, a) => { const ev = n.ev![i]?.[a]; const x = w[i] * (n.strategy[i]?.[a] ?? 0); if (Number.isFinite(ev) && x > 0) { num += x * ev; den += x; } }));
    return den > 0 ? num / den : null;
  };
  const total = (r: { pre: Float64Array | null; post: Float64Array | null }) => (r.post ?? r.pre ?? new Float64Array()).reduce((a, b) => a + b, 0);
  const offPath: DeriveApi['offPath'] = (path) => {
    for (const seat of adapter.seats.map((s) => s.idx)) if (total(reachAlong(path, seat)) < 1e-9) return 'B';
    return 'on';
  };
  const info: DeriveApi['info'] = (path) => {
    const node = nodeAfter(adapter, path)!;
    const hist = new Map<number, { seat: number; label: string; draws: number[] }>();
    for (const st of path) {
      const n = adapter.node(st.nodeId);
      if (n?.kind !== 'draw' || !n.actor) continue;
      const h = hist.get(n.actor.seat) ?? { seat: n.actor.seat, label: n.actor.label, draws: [] };
      h.draws.push(n.actions[st.actionIdx]?.level ?? 0);
      hist.set(n.actor.seat, h);
    }
    const off: OffPathClass = offPath(path);
    return {
      node, offPath: off, actorLabel: node.actor?.label ?? '', position: node.actor ? (node.actor.label === 'BB' ? 'OOP' : 'IP') : null,
      potBb: node.potBb, toCallBb: node.toCallBb, potOdds: null, effStackBb: adapter.sol.depth, drawHistory: [...hist.values()],
      reachBySeat: adapter.seats.map((s) => ({ seat: s.idx, label: s.label, reach: total(reachAlong(path, s.idx)), model: false })), anteNote: false,
    } satisfies NodeInfo;
  };
  const matchup: DeriveApi['matchup'] = (oopId) => {
    const oop = adapter.node(oopId);
    const base = pathTo(adapter, oopId);
    if (!oop?.actor || !base) return [];
    const oopSeat = oop.actor.seat;
    const oopMix = mix(oopId, reachAlong(base, oopSeat).pre);
    const out: ReturnType<DeriveApi['matchup']> = [];
    for (let k = 0; k <= 3; k++) {
      const ai = actionIndexOfCount(oop, k);
      const ipId = ai >= 0 ? childNode(adapter, oopId, ai) : null;
      const ip = ipId ? adapter.node(ipId) : null;
      if (!ip?.actor) continue;
      const p1 = extendPath(adapter, base, oopId, ai);
      const ipMix = mix(ip.id, reachAlong(p1, ip.actor.seat).pre);
      for (let m = 0; m <= 3; m++) {
        const mi = actionIndexOfCount(ip, m);
        if (mi < 0) continue;
        const p2 = extendPath(adapter, p1, ip.id, mi);
        const post = childNode(adapter, ip.id, mi);
        const p = (oopMix[ai] ?? 0) * (ipMix[mi] ?? 0);
        const rOop = reachAlong(p2, oopSeat).post;
        const pn = post ? adapter.node(post) : null;
        const bet = pn && pn.actor?.seat === oopSeat ? aggressiveShare(pn, mix(pn.id, rOop)) : null;
        out.push({ k, m, p, nodeId: post, offPath: p > 0 ? 'on' : 'B', oopEv: post && pn?.actor?.seat === oopSeat ? nodeEv(post, rOop) : null, oopBet: bet });
      }
    }
    return out;
  };
  return { reachAlong, offPath, mix, actionEv, nodeEv, oppDrawProbs: () => [], matchup, info };
}

export interface FixtureStudy { status: 'loading' | 'ready' | 'error'; error?: string; ctx: StudyCtx | null; line: string[] }

const baseQuery = (line: string[]): StudyQuery => ({ line, tab: 'strategy', view: 's', mode: null, scale: null });

/** Loads the real deuce hu/full tree and exposes a StudyCtx whose `setQuery` rewrites a local line. */
export function useFixtureStudy(sol: SolutionId, initialLine: string[], pinnedRow?: string): FixtureStudy {
  const [base, setBase] = useState<{ adapter: TreeAdapter; derive: DeriveApi } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [line, setLine] = useState(initialLine);
  useEffect(() => {
    let live = true;
    Promise.all([loadFullHand(sol.game, sol.fmt, sol.depth), loadSpot(sol.game, sol.fmt, sol.depth), loadCardModel(sol.game).catch(() => null)])
      .then(([full, spot, cm]) => {
        const classes = full.data.pre_classes;
        const priors = classes.map((c) => spot.data.class_weights[c.slug] ?? 0);
        const adapter = makeHuFullAdapter(full.data, { sol, priors });
        adapter.cardModel = cm?.data ?? null;
        if (live) setBase({ adapter, derive: createFixtureDerive(adapter, cm?.data ?? null) });
      })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [sol]);
  const ctx = useMemo<StudyCtx | null>(() => {
    if (!base) return null;
    const { adapter, derive } = base;
    const r = adapter.resolve(line);
    const node = adapter.node(r.nodeId);
    if (!node) return null;
    const path = r.path;
    const seat = node.actor?.seat ?? 0;
    const other = adapter.seats.find((s) => s.idx !== seat)?.idx ?? 1 - seat;
    return {
      sol, adapter, derive, path, node, info: derive.info(path),
      reachHero: derive.reachAlong(path, seat).pre, reachOpp: derive.reachAlong(path, other).pre,
      q: { ...baseQuery(adapter.tokensOf(path)), pinnedRow },
      setQuery: (next) => { if (next.line) setLine(next.line); },
    };
  }, [base, line, sol, pinnedRow]);
  return { status: error ? 'error' : ctx ? 'ready' : 'loading', error: error ?? undefined, ctx, line };
}
