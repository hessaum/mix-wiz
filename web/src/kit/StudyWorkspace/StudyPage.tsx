// StudyPage: the controller of the Study route (SPEC §2.2–§2.5, §2.11, §2.12, §2.14; D4 preview, D5 history, D6
// snapping via the router). Owns: data loading (adapter, card model, derive; preview adapter while hu/full loads), line
// resolution (partial → toast + canonical replace), the StudyCtx, the Study hotkeys of §2.11, the Solution Picker
// (auto-open rule), the Spot finder, "Train this", the coach-mark tour. `routes/study` mounts it with the router; the
// nav gallery mounts it with a local route and a fixture data source (`source`). Owner: WP2.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardModel, DeriveApi, Certificate, NodeView, PathStep, Route, RouteEntry, RowInfo, SolutionId, StudyCtx, StudyQuery, TreeAdapter,
} from '@contracts';
import { useCatalog, useHotkeys, usePrefs, useToast } from '@app';
import {
  DRILL_DISPLAY_DEFAULT, DRILL_HANDS_DEFAULT, DRILL_MODE_DEFAULT, bytesHint, checkedDown, createDerive, encodeDrill, fileFor, fileInfo,
  ensurePreviewGuard, loadAdapter, loadCardModel, previewAllowed, previewIsoSizes, previewSizes, useResource,
} from '@data';
import type { CatalogApi, Global, LoadOptsLike } from './source.ts';
import { FAMILIES, gameLabel, hashSeed, solutionKey } from '@domain';
import { nextGrouping } from '@kit/read';
import { isDrawToolkitNode } from '@kit/draw';
import { SolutionPicker } from '../SolutionPicker/index.tsx';
import { SpotFinder } from '../SpotFinder/index.tsx';
import { FULL_REASON, fmtReason, hopDepth, hopFormat, hopSeats, hopSource, nearestDepth } from '../HopBar/hop.ts';
import { blockedChildToast, childStateText } from '../LineStrip/model.ts';
import { actorReach, mixAlong } from '../nav/reach.ts';
import { StudyWorkspace, type EndCardState, type RangesView, type StudyShellActions, type StudyShellState } from './index.tsx';
import { cycleView, nextLayout, tabForDigit, viewEnabled, type Bp } from './model.ts';
import { useBreakpoint } from './useBreakpoint.ts';
import { resetPracticeReturn, trackPracticeReturn } from './practiceReturn.ts';
import {
  backTokens, lastSeatAfter, lineEnd, offPathReason, onPathSiblings, popRedo, previewSpot, pushRedo, randomLine, startAtSeat, stepsText, type PreviewSizes,
  takeAt, trainDrill, type LineEnd,
} from './lineOps.ts';

export type StudyRoute = Extract<Route, { area: 'study' }>;

/** Certificates of every file that loaded in this session (fills the picker's Certificate column). */
const SEEN: Record<string, Certificate[]> = {};

function safe<T>(f: () => T, fallback: T): T { try { return f(); } catch { return fallback; } }

/** Iteration count of a solution from its `iterations` certificate ("200,000" → 200000). */
export function iterationsOf(certs: readonly Certificate[]): number | undefined {
  const c = certs.find((x) => x.id === 'iterations' || x.id.endsWith('.iters') || x.id === 'iters');
  const n = c ? Number(c.value.replace(/[^\d.]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function isAutomated(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as Navigator & { webdriver?: boolean }).webdriver;
}

/** Router entries already acted on (picker auto-open): a remount on the same entry must not re-open them. */
const seenEntries = new WeakSet<RouteEntry>();

/** First node of a TD summary street (BFS over the walked tree): preflop, preflop_bb, bet0_vs, draw1_oop, bet2_ip … */
function firstNodeOfStreet(adapter: TreeAdapter, streetKey: string): PathStep[] | null {
  const m = /^(preflop|preflop_bb|bet(\d)_(oop|ip|vs)|draw(\d)_(oop|ip))$/.exec(streetKey);
  if (!m) return null;
  const want = (n: NodeView): boolean => {
    if (streetKey === 'preflop') return n.id === adapter.rootId;
    if (streetKey === 'preflop_bb') return n.street === 'pre' && n.actor?.label === 'BB' && (n.toCallBb ?? 0) === 0;
    if (m[4]) return n.kind === 'draw' && n.street === `draw${m[4]}` && (m[5] === 'oop' ? n.actor?.label === 'BB' : n.actor?.label !== 'BB');
    const k = Number(m[2]);
    const street = k === 0 ? 'pre' : `bet${k}`;
    if (n.street !== street || n.kind !== 'bet') return false;
    if (m[3] === 'vs') return (n.toCallBb ?? 0) > 0;
    return (n.toCallBb ?? 0) === 0 && (m[3] === 'oop' ? n.actor?.label === 'BB' : n.actor?.label !== 'BB');
  };
  const root = adapter.node(adapter.rootId);
  if (!root) return null;
  const queue: { n: NodeView; path: PathStep[] }[] = [{ n: root, path: [] }];
  const seen = new Set<string>();
  while (queue.length && seen.size < 20000) {
    const { n, path } = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    if (want(n)) return path;
    n.actions.forEach((a, i) => {
      const c = a.child.id && a.child.state !== 'pruned' ? adapter.node(a.child.id) : null;
      if (c) queue.push({ n: c, path: [...path, { nodeId: n.id, actionIdx: i, token: a.token }] });
    });
  }
  return null;
}

/** Data access of the Study page; the default reads `@data`, the nav gallery passes fixtures. */
export interface StudyDataSource {
  id: string;
  loadAdapter(sol: SolutionId, opts: LoadOptsLike): Promise<TreeAdapter>;
  createDerive(adapter: TreeAdapter, cm: CardModel | null): DeriveApi;
  loadCardModel(sol: SolutionId, opts: LoadOptsLike): Promise<CardModel | null>;
  previewAllowed(sol: SolutionId, spot: NonNullable<ReturnType<typeof previewSpot>>): boolean;
  /** Resolves when `previewAllowed` can answer (the D4 guard is loaded lazily); absent = always ready. */
  previewReady?(): Promise<void>;
  /** The pair's two BB iso sizes (tells the two iso spots apart in a sized line); absent / null = unknown. */
  previewIsoSizes?(sol: SolutionId): number[] | null;
  /** The pair's sizes that tell sized spots apart (two iso sizes, two 3-bet sizes, the BB jam); wins over `previewIsoSizes`. */
  previewSizes?(sol: SolutionId): PreviewSizes | null;
  fileMeta(file: string): { bytes: number | null; source: 'sw' | 'memory' | 'network' | null };
  fileFor(sol: SolutionId): string | null;
  catalog?: CatalogApi;
}

export const DATA_SOURCE: StudyDataSource = {
  id: 'data',
  loadAdapter: (sol, opts) => loadAdapter(sol, opts),
  createDerive: (a, cm) => createDerive(a, cm),
  loadCardModel: (sol, opts) => loadCardModel(sol.game, opts).then((l) => l.data, () => null),
  previewAllowed: (sol, spot) => previewAllowed(sol.game, sol.fmt, sol.depth, spot),
  previewReady: () => ensurePreviewGuard(),
  previewIsoSizes: (sol) => previewIsoSizes(sol.game, sol.fmt, sol.depth),
  previewSizes: (sol) => previewSizes(sol.game, sol.fmt, sol.depth),
  fileMeta: (file) => { const m = fileInfo(file); return { bytes: m?.bytes ?? bytesHint(file), source: m?.source ?? null }; },
  fileFor: (sol) => fileFor(sol),
};

export interface StudyPageProps {
  route: StudyRoute;
  navigate(to: Route, opts?: { replace?: boolean }): void;
  global: Global;
  /** How the route was entered (`RouterApi.entry`): bare → picker auto-open (§2.2.1); from 'start-here' → tour (§2.1). */
  entry?: RouteEntry;
  source?: StudyDataSource;
}

export function StudyPage({ route, navigate, global, entry, source = DATA_SOURCE }: StudyPageProps) {
  const { prefs, set: setPrefs } = usePrefs();
  const toast = useToast();
  const bp: Bp = useBreakpoint();
  const sol = route.sol;
  const q = route.q;
  const frozen = !!global.freeze || isAutomated();

  // ── overlays ──
  const [picker, setPicker] = useState(false);
  const showPickerPref = prefs.showPickerOnStudy;
  // §2.2.1 auto-open: Study entered without a solution in the URL (bare `#/study`, or a nav click on Study); once per entry.
  useEffect(() => {
    if (!entry || frozen || seenEntries.has(entry)) return;
    seenEntries.add(entry);
    if (entry.bare && showPickerPref) queueMicrotask(() => setPicker(true));   // after this commit
  }, [entry, frozen, showPickerPref]);
  const [spots, setSpots] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [drawLab, setDrawLab] = useState(false);
  const [composition, setComposition] = useState<string | null>(null);
  /** Ranges tab view (§2.3.8): whose range, grouping, graph. `2` on the Ranges tab cycles `who` (§2.11). */
  const [ranges, setRanges] = useState<RangesView>({ who: 'hero', groupBy: 'classes', graph: false, cumulative: false });
  // §2.1: the coach-mark tour starts on entry from the Home "Start here" card (router marker), once until prefs.tourDone.
  const [tourOn, setTourOn] = useState(() => !prefs.tourDone && !frozen && entry?.from === 'start-here');
  const redo = useRef<string[][]>([]);
  const hovered = useRef<string | null>(null);
  const randomN = useRef(0);

  const liveCatalog = useCatalog(picker ? [...FAMILIES] : sol.family);
  const catalog = source.catalog ?? liveCatalog;

  // ── data ──
  const key = solutionKey(sol);
  const res = useResource<TreeAdapter>(`${source.id}:adapter:${key}`, (signal, onProgress) => source.loadAdapter(sol, { signal, onProgress }));
  // D4: the preview stays while the full tree loads and also when that load failed (§2.12 error: content kept).
  const fullLoading = sol.family === 'hu' && sol.src === 'full' && !res.data && (res.status === 'loading' || res.status === 'error');
  const pSpot = previewSpot(q.line, fullLoading ? safe(() => source.previewSizes?.(sol) ?? source.previewIsoSizes?.(sol) ?? null, null) : null);
  // the guard loads lazily: re-render once it is in, so a slow full-tree fetch (no progress events yet) still previews
  const [, setGuardTick] = useState(0);
  useEffect(() => {
    if (!fullLoading || !source.previewReady) return undefined;
    let live = true;
    source.previewReady().then(() => { if (live) setGuardTick((t) => t + 1); }, () => undefined);
    return () => { live = false; };
  }, [fullLoading, source]);
  const previewOk = fullLoading && pSpot != null && safe(() => source.previewAllowed(sol, pSpot), false);
  const preSol: SolutionId = { ...sol, src: 'pre' };
  const preRes = useResource<TreeAdapter>(previewOk ? `${source.id}:adapter:${solutionKey(preSol)}` : null, (signal, onProgress) => source.loadAdapter(preSol, { signal, onProgress }));
  const needsModel = sol.family !== 'mw' && sol.game !== 'badugi';
  const cmRes = useResource<CardModel | null>(needsModel ? `${source.id}:cardmodel:${sol.game}` : null, (signal) => source.loadCardModel(sol, { signal }));

  const preview = !res.data && previewOk && !!preRes.data;
  const adapter: TreeAdapter | null = res.data ?? (preview ? preRes.data : null) ?? res.prev ?? null;
  const stale = !res.data && !!adapter && !preview;
  const cardModel = cmRes.data ?? null;
  const derive: DeriveApi | null = useMemo(() => (adapter ? safe(() => source.createDerive(adapter, cardModel), null) : null), [adapter, cardModel, source]);

  useEffect(() => { if (res.data) SEEN[res.data.key] = res.data.certificates; }, [res.data]);

  // ── query + navigation ──
  const go = useCallback((next: Partial<StudyQuery>, opts?: { sol?: SolutionId; replace?: boolean }) => {
    const q2: StudyQuery = { ...q, ...next };
    navigate({ area: 'study', sol: opts?.sol ?? sol, q: q2 }, { replace: opts?.replace });
  }, [navigate, q, sol]);
  const setQuery = useCallback((next: Partial<StudyQuery>, opts?: { push?: boolean }) => {
    go(next, { replace: opts?.push === false ? true : undefined });
  }, [go]);
  const goLine = useCallback((tokens: string[], opts?: { keepRedo?: boolean }) => {
    if (!opts?.keepRedo) redo.current = [];
    go({ line: tokens, pinnedRow: q.pinnedRow });
  }, [go, q.pinnedRow]);

  // ── line resolution ──
  const resolved = useMemo(() => {
    if (!adapter) return null;
    const r = safe(() => adapter.resolve(q.line), null);
    if (!r) return null;
    const node = adapter.node(r.nodeId);
    return node ? { ...r, node } : null;
  }, [adapter, q.line]);

  /** The line ends in a closed / terminal child without a node (mw "to the draw" / "hand over", hu/pre closed): the URL
   *  keeps the last token and the page shows the end card at the parent (§2.12), as a terminal node does. */
  const end: LineEnd | null = useMemo(() => (adapter && resolved?.status === 'partial' ? safe(() => lineEnd(adapter, q.line), null) : null), [adapter, resolved, q.line]);

  const lastPartial = useRef('');
  useEffect(() => {
    if (!adapter || !resolved || stale || preview) return;
    // A pin carried over by a hop (`c=m3` from a post-draw node into a solution without post tiers) is dropped when no
    // row space of this solution has that key; a pre class pinned while walking into post-draw nodes stays for the way back.
    const pin = q.pinnedRow;
    const dropPin = !!pin && !(['pre', 'post'] as const).some((sp) => safe(() => adapter.rowsFor(sp), [] as RowInfo[]).some((r) => r.key === pin));
    const unpin: Partial<StudyQuery> = dropPin ? { pinnedRow: undefined } : {};
    if (end) {
      if (end.tokens.join('-') !== q.line.join('-')) go({ line: end.tokens, ...unpin }, { replace: true });
      else if (dropPin) go(unpin, { replace: true });
      return;
    }
    const canon = safe(() => adapter.tokensOf(resolved.path), q.line);
    if (resolved.status === 'partial') {
      const sig = `${adapter.key}|${q.line.join('-')}`;
      if (lastPartial.current !== sig) {
        lastPartial.current = sig;
        const kept = safe(() => stepsText(adapter, resolved.path), [] as string[]);
        toast.show({ kind: 'warn', title: `Line kept through ${kept.length ? kept.join(' › ') : 'the root'}; the rest is not in this solution`});
      }
      go({ line: canon, ...unpin }, { replace: true });
    } else if (canon.join('-') !== q.line.join('-') || dropPin) {
      go({ line: canon, ...unpin }, { replace: true });
    }
  }, [adapter, resolved, end, stale, preview, q.line, q.pinnedRow, go, toast]);

  // ── context ──
  const ctx: StudyCtx | null = useMemo(() => {
    if (!adapter || !derive || !resolved) return null;
    const { path, node } = resolved;
    const info = safe(() => derive.info(path), null);
    if (!info) return null;
    const reachHero = actorReach(derive, path, node);
    const opp = info.reachBySeat.find((x) => x.seat !== node.actor?.seat)?.seat ?? null;
    let reachOpp: Float64Array | null = null;
    if (opp != null) {
      const r = safe(() => derive.reachAlong(path, opp), null);
      const space = node.rows[0]?.space ?? (node.street === 'pre' ? 'pre' : 'post');
      reachOpp = r ? (space === 'post' ? r.post : r.pre) : null;
    }
    return { sol: adapter.sol, adapter, derive, path, node, info, reachHero, reachOpp, q, setQuery };
  }, [adapter, derive, resolved, q, setQuery]);

  // ── off-path helpers ──
  const offReason = useMemo(() => (ctx && (ctx.info.offPath === 'B' || ctx.info.offPath === 'C') ? safe(() => offPathReason(ctx.adapter, ctx.derive, ctx.path), null) : null), [ctx]);
  const siblings = useMemo(() => {
    if (!ctx || ctx.info.offPath !== 'A' || !ctx.path.length) return [];
    const parentStep = ctx.path[ctx.path.length - 1];
    const parent = ctx.adapter.node(parentStep.nodeId);
    const mix = parent ? mixAlong(ctx.derive, ctx.path.slice(0, -1), parent) : [];
    return onPathSiblings(ctx.adapter, ctx.path, mix).map((sib) => ({
      key: sib.key, label: sib.label, freq: sib.freq,
      onTake: () => { const r = takeAt(ctx.adapter, ctx.path, ctx.node.id, sib.stepIndex, sib.actionIdx); if (r && r.kind === 'go') goLine(r.tokens); },
    }));
  }, [ctx, goLine]);

  // ── actions ──
  const hop = useCallback((next: SolutionId) => {
    // §2.2.1 / §1.3.2: the line (and everything tied to it) is kept only within the family; another family starts at
    // its root with a fresh query (display mode, scale and grouping carry over).
    const q2: StudyQuery = next.family === sol.family ? { ...q } : { line: [], tab: 'strategy', view: 's', mode: q.mode, scale: q.scale, grouping: q.grouping };
    navigate({ area: 'study', sol: next, q: q2 });
  }, [navigate, q, sol.family]);

  const take = useCallback((stepIndex: number, actionIdx: number) => {
    if (!ctx) return;
    const r = takeAt(ctx.adapter, ctx.path, ctx.node.id, stepIndex, actionIdx);
    if (!r) return;
    if (r.kind === 'blocked') {
      toast.show({ kind: 'info', title: blockedChildToast('pruned', ctx.sol.family, ctx.adapter.node(stepIndex < ctx.path.length ? ctx.path[stepIndex].nodeId : ctx.node.id)?.street, r.action.child.continues) ?? 'This line is not exported' });
      return;
    }
    // 'go' and 'end' alike: the line (with an end token) goes into the URL; the end card is derived from it
    goLine(r.tokens);
  }, [ctx, goLine, toast]);

  // §2.12 closed / terminal (mw) and §2.14.1 hu/pre closed: the end card of the line's end token
  const endCard: EndCardState | null = useMemo(() => {
    if (!ctx || !end) return null;
    const at = ctx.adapter.node(end.path[end.path.length - 1].nodeId) ?? ctx.node;
    // pot after the action: a closing call adds the amount to call; a fold or a draw leaves it unchanged
    const potAfter = at.potBb != null && end.action.family === 'passive' ? at.potBb + (at.toCallBb ?? 0) : at.potBb;
    const steps = stepsText(ctx.adapter, end.path);
    const fam = ctx.sol.family;
    if (fam === 'mw') {
      if (end.state === 'closed') {
        return { title: 'Preflop closes here → to the draw', body: 'All-in draw-equity leaf: this pot has no post-draw betting in the multiway solve.', steps, potBb: potAfter };
      }
      const winner = lastSeatAfter(ctx.adapter, at, end.action);
      return { title: `Hand over: ${winner ?? 'the last seat'} wins the pot`, body: `${at.actor?.label ?? 'The seat'} ${end.action.family === 'fold' ? 'folds' : 'ends the hand'}.`, steps, potBb: potAfter };
    }
    if (end.state === 'closed' && fam === 'hu' && ctx.sol.src === 'pre') {
      // §2.14.1: the preflop + draw source stops here; link to the full-hand tree where one ships.
      const full: SolutionId = { ...ctx.sol, src: 'full' };
      const hasFull = safe(() => catalog.has(full), false);
      const afterDraw = at.kind === 'draw' || at.street !== 'pre';
      const body = afterDraw
        ? (hasFull ? 'The preflop + draw source ends after the draw. The full-hand tree continues this line with post-draw betting.'
          : checkedDown(ctx.adapter.certificates) ? 'No post-draw betting in this solve: the hand is checked down after the draw.'
          : 'The preflop + draw source ends after the draw, and no full-hand tree ships for this solution.')
        : (hasFull ? 'This source solves the draw for the single-raised pot only. The full-hand tree continues this line.'
          : 'This source solves the draw for the single-raised pot only.');
      return {
        title: afterDraw ? 'Closed: post-draw is not in this source' : 'Closed: this pot is not continued to the draw here',
        body, steps, potBb: potAfter,
        link: hasFull ? { label: 'Open full tree', run: () => navigate({ area: 'study', sol: full, q: { ...q, line: end.tokens } }) } : undefined,
      };
    }
    return { title: end.state === 'closed' ? 'Closed in this source' : 'Hand over', body: childStateText(end.state, fam), steps, potBb: potAfter };
  }, [ctx, end, catalog, navigate, q]);

  const back = useCallback(() => {
    if (!ctx) return;
    // from an end card, Back returns to the node the end action was taken at
    const t = end ? ctx.adapter.tokensOf(ctx.path) : backTokens(ctx.adapter, ctx.path);
    if (t == null) return;
    redo.current = pushRedo(redo.current, q.line);
    goLine(t, { keepRedo: true });
  }, [ctx, end, q.line, goLine]);
  const forward = useCallback(() => {
    const { tokens, stack } = popRedo(redo.current);
    if (!tokens) return;
    redo.current = stack;
    goLine(tokens, { keepRedo: true });
  }, [goLine]);
  const root = useCallback(() => { if (q.line.length) { redo.current = pushRedo(redo.current, q.line); goLine([], { keepRedo: true }); } }, [q.line, goLine]);
  const random = useCallback(() => {
    if (!ctx) return;
    randomN.current += 1;
    const seed = hashSeed(global.seed ?? (frozen ? 1 : Date.now()), ctx.adapter.key, randomN.current);
    // range-weighted, never into 0 % actions or off-path (A / B) children (§2.11 R)
    const onPath = (path: PathStep[]) => { const i = safe(() => ctx.derive.info(path), null); return !i || i.offPath === 'on'; };
    const p = randomLine(ctx.adapter, (path, node) => mixAlong(ctx.derive, path, node), seed, 8, onPath);
    goLine(ctx.adapter.tokensOf(p));
  }, [ctx, global.seed, frozen, goLine]);
  const startSeat = useCallback((seat: number) => {
    if (!ctx) return;
    const p = startAtSeat(ctx.adapter, ctx.path, ctx.node.id, seat);
    if (p) goLine(ctx.adapter.tokensOf(p));
    else toast.show({ kind: 'info', title: `${ctx.adapter.seats[seat]?.label ?? 'That seat'} cannot be reached by folds from here` });
  }, [ctx, goLine, toast]);

  const copyLink = useCallback(() => {
    const url = window.location.href;
    const done = () => toast.show({ kind: 'success', title: 'Link copied', body: url, ttlMs: 2500 });
    const fallback = () => {
      // Clipboard API refused (permissions / insecure context): copy through a hidden textarea.
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok: boolean;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      if (ok) done(); else toast.show({ kind: 'info', title: 'Copy this link', body: url });
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, fallback);
    else fallback();
  }, [toast]);

  // §2.9.4 "← Back to session": opened from a Practice session (`from=practice`, same tab). Stamp each Study history
  // entry with its depth behind the Practice page so Back returns there in one step (see practiceReturn.ts).
  const routed = source.id === 'data' && typeof window !== 'undefined';
  const fromPractice = q.from === 'practice';
  const enteredFromPractice = entry?.from === 'practice';
  useEffect(() => { if (routed) trackPracticeReturn(fromPractice, window.history, enteredFromPractice); }, [routed, fromPractice, enteredFromPractice, route]);
  useEffect(() => () => resetPracticeReturn(), []);
  // nothing behind Study in this tab (opened in a new tab): reopen the session from its `ps` ref (the live session, when
  // this page still holds it, resumes at the same hand), else Practice home and its "Continue" card
  const session = q.session;
  const backToSession = useCallback(() => {
    const d = routed ? trackPracticeReturn(true, window.history) : 0;
    if (d != null && d > 0) window.history.go(-d);
    else if (session) navigate({ area: 'practice', page: 'play', drill: session.drill, seed: session.seed });
    else navigate({ area: 'practice', page: 'home' });
  }, [routed, navigate, session]);

  const train = useCallback(() => {
    const now = frozen ? Date.UTC(2026, 0, 1) : Date.now();
    // an end card has no decision to drill: train the node its end action was taken at
    const line = end && ctx ? ctx.adapter.tokensOf(ctx.path) : q.line;
    const d = trainDrill(sol, line, ctx?.node.actor?.label ?? null, now, { hands: DRILL_HANDS_DEFAULT, mode: DRILL_MODE_DEFAULT, display: DRILL_DISPLAY_DEFAULT });
    navigate({ area: 'practice', page: 'drill-new', drill: encodeDrill(d) });
  }, [sol, q.line, ctx, end, frozen, navigate]);

  const nearest = useCallback(() => {
    const depths = catalog.depths(sol.family, sol.game, sol.fmt, sol.seats).filter((d) => d !== sol.depth);
    const d = nearestDepth(depths, sol.depth);
    if (d != null) hop({ ...sol, depth: d, src: sol.family === 'hu' ? 'pre' : sol.src });
    else navigate({ area: 'home' });
  }, [catalog, sol, hop, navigate]);

  const openStreet = useCallback((streetKey: string, rowKey: string) => {
    const p = ctx ? firstNodeOfStreet(ctx.adapter, streetKey) : null;
    go({ tab: 'strategy', pinnedRow: rowKey, line: p && ctx ? ctx.adapter.tokensOf(p) : q.line });
  }, [ctx, go, q.line]);

  // ── hotkeys (§2.11) ──
  const caps = ctx?.adapter.capabilities ?? null;
  const tabKey = (d: number, dir: 1 | -1) => () => {
    const t = tabForDigit(sol.family, d);
    if (!t) { toast.show({ kind: 'info', title: 'Tab 5 is the family tab: Snow (real-card HU) or Summary (Triple Draw)' }); return; }
    if (q.tab !== t) { setQuery({ tab: t }); return; }
    if (t === 'strategy') setQuery({ view: cycleView(q.view, (v) => viewEnabled(v, caps, !!q.base) && !(preview && ['sev', 'ev', 'loss', 'cmp', 'all', 'eqr'].includes(v)), dir) });
    else if (t === 'breakdown' && ctx) {
      const keys = ctx.node.actions.map((a) => a.key);
      const cur = q.actionFilter?.[0];
      const i = cur ? keys.indexOf(cur) : -1;
      const n = keys[(i + dir + keys.length) % keys.length];
      if (n) setQuery({ actionFilter: [n] });
    } else if (t === 'ranges') {
      // §2.3.8: Hero → Opponent → Both (Shift: reverse)
      const order: RangesView['who'][] = ['hero', 'opp', 'both'];
      setRanges((r) => ({ ...r, who: order[(order.indexOf(r.who) + dir + order.length) % order.length] }));
    }
  };
  /** A digit without a tab in this family (5 on heads-up / multiway) is off, so the ? overlay does not list it. */
  const tabOn = (d: number) => () => tabForDigit(sol.family, d) != null;
  const hopTo = (n: SolutionId | null, why: string) => { if (n) hop(n); else toast.show({ kind: 'info', title: why }); };
  const bindings = [
    ...[1, 2, 3, 4, 5].flatMap((d) => [
      { id: `study.tab${d}`, keys: String(d), label: `Tab ${d} (again: cycle)`, group: 'Study', enabled: tabOn(d), run: tabKey(d, 1) },
      { id: `study.tab${d}.rev`, keys: `Shift+${d}`, label: `Tab ${d}: cycle back`, group: 'Study', enabled: tabOn(d), run: tabKey(d, -1) },
    ]),
    { id: 'study.picker', keys: 'o', label: 'Solution picker', group: 'Study', run: () => setPicker(true) },
    { id: 'study.depthUp', keys: 'ArrowUp', label: 'Deeper stack (line kept)', group: 'Study', run: () => hopTo(hopDepth(catalog, sol, 1), 'Already the deepest solved depth') },
    { id: 'study.depthDown', keys: 'ArrowDown', label: 'Shallower stack (line kept)', group: 'Study', run: () => hopTo(hopDepth(catalog, sol, -1), 'Already the shallowest solved depth') },
    { id: 'study.seatsNext', keys: 'Alt+ArrowRight', label: 'More seats (multiway)', group: 'Study', enabled: () => sol.family === 'mw', run: () => hopTo(hopSeats(catalog, sol, 1), 'No larger table') },
    { id: 'study.seatsPrev', keys: 'Alt+ArrowLeft', label: 'Fewer seats (multiway)', group: 'Study', enabled: () => sol.family === 'mw', run: () => hopTo(hopSeats(catalog, sol, -1), 'No smaller table') },
    { id: 'study.fmt', keys: 'Shift+F', label: 'Toggle format', group: 'Study', run: () => hopTo(hopFormat(catalog, sol), fmtReason(sol, sol.fmt === 'cash' ? 'mtt' : 'cash')) },
    { id: 'study.src', keys: 'Shift+S', label: 'Toggle source (heads-up)', group: 'Study', enabled: () => sol.family === 'hu', run: () => hopTo(hopSource(catalog, sol), FULL_REASON) },
    { id: 'study.spots', keys: 'j', label: 'Spot finder', group: 'Study', run: () => { if (ctx) setSpots(true); } },
    // §2.3.6: All → Grouped → Simple → Graph → All (GROUPING_ORDER of @kit/read)
    { id: 'study.grouping', keys: 's', label: 'Action grouping', group: 'Study', run: () => setQuery({ grouping: nextGrouping(q.grouping ?? prefs.grouping) }) },
    { id: 'study.units', keys: 'Space', label: 'Size units', group: 'Study', run: () => { const fl = sol.family === 'td'; const cur = q.unit ?? (fl ? prefs.flUnit : prefs.sizeUnit); setQuery({ unit: fl ? (cur === 'bb' ? 'sb' : 'bb') : (cur === 'bb' ? 'pot' : 'bb') }); } },
    { id: 'study.evUnits', keys: 'Shift+Space', label: 'EV units', group: 'Study', run: () => setPrefs({ evUnit: prefs.evUnit === 'bb' ? 'pot' : 'bb' }) },
    { id: 'study.max', keys: 'q', label: 'Maximize matrix', group: 'Study', run: () => setMaximized((m) => !m) },
    { id: 'study.layout', keys: 'Shift+Q', label: 'Cycle layout', group: 'Study', run: () => setPrefs({ layout: nextLayout(prefs.layout) }) },
    { id: 'study.mode', keys: 'w', label: 'Matrix / table', group: 'Study', run: () => { const cur = q.mode ?? (prefs.matrixMode === 'auto' ? (bp === 'xs' ? 't' : 'm') : prefs.matrixMode); setQuery({ mode: cur === 'm' ? 't' : 'm' }); } },
    { id: 'study.panel', keys: 'i', label: 'Toggle right panel', group: 'Study', run: () => setRightOpen((v) => !v) },
    { id: 'study.train', keys: 't', label: 'Train this spot', group: 'Study', run: train },
    { id: 'study.link', keys: 'y', label: 'Copy link', group: 'Study', run: copyLink },
    { id: 'study.cmp', keys: 'c', label: 'Compare EV', group: 'Study', run: () => { if (viewEnabled('cmp', caps, false) && !preview) setQuery({ view: q.view === 'cmp' ? 's' : 'cmp' }); else toast.show({ kind: 'info', title: 'No per-class EV in this solution: EV exists in Full-hand trees (Cash 50–200, MTT 50–100) and Triple Draw' }); } },
    { id: 'study.diff', keys: 'Shift+C', label: 'Diff vs this node', group: 'Study', run: () => { if (q.view === 'diff') setQuery({ view: 's', base: undefined }); else setQuery({ view: 'diff', base: q.line }); } },
    { id: 'study.pin', keys: 'l', label: 'Pin class', group: 'Study', run: () => { const k = hovered.current; if (q.pinnedRow && (!k || k === q.pinnedRow)) setQuery({ pinnedRow: undefined }); else if (k) setQuery({ pinnedRow: k }); } },
    { id: 'study.expand', keys: 'e', label: 'Expand pinned class', group: 'Study', run: () => { if (q.pinnedRow) setComposition(q.pinnedRow); } },
    // The shell owns D and the drawer (WP4 R6): only at draw decisions, or to close the open drawer.
    { id: 'study.drawlab', keys: 'd', label: 'Draw Lab', group: 'Study', enabled: () => sol.family !== 'mw' && (drawLab || (!!ctx && isDrawToolkitNode(ctx))), run: () => setDrawLab((v) => !v) },
    { id: 'study.hand', keys: 'h', label: 'Pick exact hand', group: 'Study', run: () => { setQuery({ detail: 'hand' }); setRightOpen(true); } },
    { id: 'study.filters', keys: 'f', label: 'Focus filters', group: 'Study', run: () => { setQuery({ detail: 'filters' }); setRightOpen(true); } },
    { id: 'study.clearFilters', keys: 'p', label: 'Clear filters', group: 'Study', run: () => setQuery({ actionFilter: undefined, filter: undefined }) },
    { id: 'study.random', keys: 'r', label: 'Random line', group: 'Study', run: random },
    { id: 'study.back', keys: 'Backspace', label: 'Back one action', group: 'Study', run: back },
    { id: 'study.back2', keys: '[', label: 'Back one action', group: 'Study', run: back },
    { id: 'study.forward', keys: ']', label: 'Forward', group: 'Study', run: forward },
    { id: 'study.root', keys: 'Home', label: 'Root', group: 'Study', run: root },
    { id: 'study.esc', keys: 'Escape', label: 'Restore / unpin / clear filter', group: 'Study', run: () => {
      if (maximized) setMaximized(false);
      else if (q.pinnedRow) setQuery({ pinnedRow: undefined });
      else if (q.actionFilter?.length || q.filter) setQuery({ actionFilter: undefined, filter: undefined });
    } },
  ];
  useHotkeys('study', bindings, [ctx, q, sol, catalog, prefs, preview, maximized, bp, drawLab]);

  // ── shell state ──
  const file = adapter?.file ?? safe(() => source.fileFor(sol), null);
  const meta = file ? source.fileMeta(file) : null;
  const status: StudyShellState['status'] = res.status === 'missing' ? 'missing'
    : res.status === 'error' ? 'error'
    : res.status === 'ready' && res.data ? 'ready' : adapter && !preview ? 'switching' : 'loading';
  const certs = adapter?.certificates ?? [];
  const shell: StudyShellState = {
    status, sol, file, progress: res.progress ?? null, error: res.error ?? null, preview, certs,
    status_bar: {
      file, bytes: meta?.bytes ?? null, cached: meta?.source ?? null,
      iterations: res.data ? iterationsOf(res.data.certificates) : undefined,
      abstraction: cardModel?.abstraction_version,
    },
    offPathReason: offReason, siblings,
    endCard, ranges,
    maximized, rightOpen, drawLab, composition,
    showTour: tourOn && !picker && !!ctx,
    fromPractice,
  };
  const actions: StudyShellActions = {
    onHop: hop, onOpenPicker: () => setPicker(true), onOpenSpots: () => { if (ctx) setSpots(true); }, onTrain: train, onCopyLink: copyLink,
    onTake: take, onBack: back, onForward: forward, onRoot: root, onRandom: random, onStartAtSeat: startSeat,
    onRetry: () => res.retry(), onNearest: nearest, onMaximize: setMaximized, onRightOpen: setRightOpen, onDrawLab: setDrawLab,
    onComposition: setComposition, onOpenStreet: openStreet,
    onTourDone: () => { setTourOn(false); setPrefs({ tourDone: true }); },
    onDismissEnd: back,
    onRanges: (p) => setRanges((r) => ({ ...r, ...p })),
    onHover: (k) => { hovered.current = k; },
    onBackToSession: backToSession,
  };

  useEffect(() => {
    if (source.id !== 'data') return;
    document.title = `${gameLabel(sol.game)} · Study · Mix Wiz`;
  }, [sol.game, source.id]);

  return (
    <>
      <StudyWorkspace ctx={ctx} catalog={catalog} shell={shell} actions={actions} />
      <SolutionPicker
        open={picker}
        initial={sol}
        catalog={catalog}
        certificatesSeen={SEEN}
        onOpen={(next) => { setPicker(false); hop(next); }}
        onClose={() => setPicker(false)}
      />
      {ctx && (
        <SpotFinder
          open={spots}
          adapter={ctx.adapter}
          derive={ctx.derive}
          onJump={(tokens) => { setSpots(false); goLine(tokens); }}
          onClose={() => setSpots(false)}
        />
      )}
    </>
  );
}
