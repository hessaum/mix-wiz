// One derived model per Study node for the reading kit (views, reach, equity, Improve %, EQR, filters, units).
// Pure math lives in model.ts / equity.ts / filters.ts; this hook wires it to the StudyCtx, prefs and lazy sources.
import { useMemo } from 'react';
import type { CardModel, NodeView, RowInfo, StudyCtx, TreeAdapter, ViewMode, GameSlug } from '@contracts';
import { usePrefs } from '@app';
import { MTT_ANTE_BB, POST_LABELS, postTierLabel, postTierShort } from '@domain';
import type { EquityResearch } from '@data';
import { actionEvOf, impModelAvailable, mixOf, nodeEvOf, reachTotal, rowEv, snowBreakOf, viewSupport } from './model.ts';
import { committedHu, defaultImpTarget, drawCount, drawMixAhead, lastDrawOnPath, rowEqr, rowEquity, rowImprove } from './equity.ts';
import { effectiveHideOff, parseFilter, type ReadFilter } from './filters.ts';
import { useAsync, useReadSources, type AsyncState } from './sources.tsx';

export interface OppReach { seat: number; label: string; rows: RowInfo[]; values: Float64Array; model: boolean }

export interface ReadModel {
  ctx: StudyCtx;
  node: NodeView;
  reach: Float64Array | null;
  reachTotal: number | null;
  mix: number[];
  actionEv: (number | null)[];
  nodeEv: number | null;
  snowBreak: { snow: number; brk: number } | null;
  opp: OppReach | null;
  oppDraw: number | null;
  /** Opponent's forward pat/D1/D2/D3 distribution weighting the research columns (null when its draw is known). */
  oppDrawMix: [number, number, number, number] | null;
  cardModel: AsyncState<CardModel>;
  research: AsyncState<EquityResearch>;
  equity: { values: (number | null)[]; tag: 'model' | 'research' } | null;
  imp: { target: string | null; values: (number | null)[] } | null;
  eqr: (number | null)[] | null;
  support: Record<ViewMode, true | string>;
  view: ViewMode;
  diffBase: NodeView | null;
  filter: ReadFilter;
  hideOff: boolean;
  evUnit: 'bb' | 'pot';
  sizeUnit: 'bb' | 'pot' | 'sb';
  potBb: number | null;
  cmpThresholdBb: number;
}

function safe<T>(f: () => T, fallback: T): T {
  try { return f(); } catch { return fallback; }
}

/** The other HU seat, or the mw seat chosen in the Ranges tab (`seat=`), else the first other seat still in the hand. */
export function opponentSeat(ctx: StudyCtx): number | null {
  const actor = ctx.node.actor?.seat ?? null;
  const seats = ctx.adapter.seats;
  if (seats.length <= 2) return actor == null ? null : actor === 0 ? 1 : 0;
  if (ctx.q.seat != null && ctx.q.seat !== actor) return ctx.q.seat;
  const active = ctx.node.betting?.active;
  const s = seats.find((x) => x.idx !== actor && (active ? active[x.idx] : true));
  return s?.idx ?? null;
}

export function reachOf(ctx: StudyCtx, seat: number): OppReach | null {
  const r = safe(() => ctx.derive.reachAlong(ctx.path, seat), null);
  if (!r) return null;
  const label = ctx.adapter.seats.find((s) => s.idx === seat)?.label ?? `Seat ${seat}`;
  if (r.post) return { seat, label, rows: ctx.adapter.rowsFor('post'), values: r.post, model: r.model };
  if (r.pre) return { seat, label, rows: ctx.adapter.rowsFor('pre'), values: r.pre, model: false };
  return null;
}

/**
 * Post tiers of the game for Improve % targets: the adapter's post rows when it has them, else the card model's tier
 * ladder from POST_LABELS (hu/pre, rc and td adapters list only pre classes).
 */
export function impTierRows(adapter: TreeAdapter, game: GameSlug): RowInfo[] {
  const rows = safe(() => adapter.rowsFor('post'), [] as RowInfo[]);
  if (rows.length && rows[0]?.space === 'post') return rows;
  const n = POST_LABELS[game]?.length ?? 0;
  return Array.from({ length: n }, (_, i) => ({ key: `m${i}`, label: postTierLabel(game, i), short: postTierShort(game, i), space: 'post' as const }));
}

export function useReadModel(ctx: StudyCtx, opts: { needCardModel?: boolean; needResearch?: boolean } = {}): ReadModel {
  const { prefs } = usePrefs();
  const src = useReadSources();
  const { node, adapter, q } = ctx;
  const game = ctx.sol.game;
  const caps = adapter.capabilities;
  const view = q.view;
  const space = node.rows[0]?.space ?? 'pre';
  const preDraw = node.street === 'pre' && space === 'pre';

  const reach = ctx.reachHero && ctx.reachHero.length === node.rows.length ? ctx.reachHero : null;
  const agg = useMemo(() => ({
    mix: mixOf(node, reach),
    actionEv: actionEvOf(node, reach),
    nodeEv: nodeEvOf(node, reach),
    reachTotal: reachTotal(node, reach),
    snowBreak: snowBreakOf(node, reach),
  }), [node, reach]);

  const oppSeat = opponentSeat(ctx);
  const opp = useMemo(() => (oppSeat == null ? null : reachOf(ctx, oppSeat)), [ctx, oppSeat]);
  const oppDraw = useMemo(() => {
    const d = safe(() => ctx.derive.oppDrawProbs(ctx.path), []);
    const mine = d.find((x) => x.seat === oppSeat) ?? d[0];
    if (mine?.current != null) return mine.current;
    return oppSeat == null ? null : safe(() => lastDrawOnPath(adapter, ctx.path, oppSeat), null);
  }, [ctx, oppSeat, adapter]);

  const eqViews = view === 'eq' || view === 'seq' || view === 'eqr' || view === 'imp';
  const cmAllowed = caps.postModel && game !== 'badugi';
  const impOk = impModelAvailable(ctx.sol, node);
  const wantCm = (cmAllowed && (eqViews || !!opts.needCardModel) && (!preDraw || view === 'imp')) || (impOk && view === 'imp');
  const cardModel = useAsync<CardModel>(wantCm ? `cm:${game}` : null, () => (adapter.cardModel ? Promise.resolve(adapter.cardModel) : src.cardModel(game)));
  const wantResearch = caps.equity !== 'none' && caps.equity !== 'model' && game !== 'badugi' && ((view === 'eq' || view === 'seq') || !!opts.needResearch) && space === 'pre';
  const research = useAsync<EquityResearch>(wantResearch ? `er:${game}` : null, () => src.research(game));

  const cm = cardModel.data ?? cardModel.prev;
  const rs = research.data ?? research.prev;
  // The research columns are "vs one opponent standing pat / drawing 1 / 2 / 3": when the opponent has not drawn yet,
  // weight them by the opponent's own next draw decision played forward from this node (not equally).
  const oppDrawMix = useMemo(() => {
    if (!wantResearch || oppDraw != null || oppSeat == null) return null;
    const reaches: Record<number, Float64Array | null> = {};
    for (const s of adapter.seats) reaches[s.idx] = safe(() => ctx.derive.reachAlong(ctx.path, s.idx).pre, null);
    const actor = node.actor?.seat;
    if (actor != null && reach) reaches[actor] = reach;
    return safe(() => drawMixAhead(adapter, node.id, oppSeat, reaches), null);
  }, [wantResearch, oppDraw, oppSeat, adapter, ctx, node, reach]);
  const equity = useMemo(() => rowEquity({
    game, node, cardModel: cm, research: preDraw || !opp?.model ? rs : null,
    oppPost: opp && opp.rows[0]?.space === 'post' ? opp.values : null, oppDraw, oppDrawMix,
  }), [game, node, cm, rs, opp, oppDraw, oppDrawMix, preDraw]);

  const postRows = useMemo(() => impTierRows(adapter, game), [adapter, game]);
  const imp = useMemo(() => {
    if (!cm || node.kind !== 'draw' || !impOk) return null;
    const target = q.target && postRows.some((r) => r.key === q.target) ? q.target : defaultImpTarget(game, postRows);
    const ti = postRows.findIndex((r) => r.key === target);
    if (ti < 0) return null;
    const only = q.actionFilter?.length === 1 ? drawCount(q.actionFilter[0]) : null;
    return { target, values: rowImprove(game, node, cm, ti, only) };
  }, [cm, node, q.target, q.actionFilter, postRows, game, impOk]);

  const anteBb = ctx.info.anteNote ? MTT_ANTE_BB : 0;
  const eqr = useMemo(() => {
    if (!equity || equity.tag !== 'model' || !node.ev || node.potBb == null) return null;
    const evs = node.rows.map((_, i) => rowEv(node, i));
    return rowEqr(evs, equity.values, committedHu(node.potBb, node.toCallBb, anteBb), node.potBb);
  }, [equity, node, anteBb]);

  const diffBase = useMemo(() => {
    if (!q.base) return null;
    const r = safe(() => adapter.resolve(q.base ?? []), null);
    return r ? safe(() => adapter.node(r.nodeId), null) : null;
  }, [adapter, q.base]);

  const support = useMemo(() => viewSupport({ caps, node, cardModel: cmAllowed, impModel: impOk, diffBaseRows: diffBase?.rows ?? null }), [caps, node, cmAllowed, impOk, diffBase]);
  const filter = useMemo(() => parseFilter(q.filter), [q.filter]);
  const fl = ctx.sol.family === 'td';
  const sizeUnit: 'bb' | 'pot' | 'sb' = q.unit ?? (fl ? prefs.flUnit : prefs.sizeUnit);

  return {
    ctx, node, reach, ...agg, opp, oppDraw, oppDrawMix, cardModel, research, equity, imp, eqr, support, view, diffBase, filter,
    hideOff: effectiveHideOff(filter, node),
    evUnit: prefs.evUnit,
    sizeUnit: fl && sizeUnit === 'pot' ? 'bb' : sizeUnit,
    potBb: node.potBb,
    cmpThresholdBb: prefs.cmpThresholdBb ?? 0.05,
  };
}
