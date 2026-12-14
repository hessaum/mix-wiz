// StudyWorkspace (SPEC §2.3.1, §2.12, §2.13): the Study page layout.
//   header (solution chip · hop bar · J T Y) → certificate strip → line strip (LineStrip / SeatStrip) → tab + view bar →
//   panels (matrix · infobox + actions · detail; layouts Split / Split mirrored / Focus / Wide / Wide mirrored, panel
//   presets S/M/L, Q maximize) → footer (ScopeNote + StatusBar).
// It renders every non-matrix state of §2.12: first load (skeletons + "Loading full tree · x / y MB"), preview tag,
// switch (stale content at 60 % + progress bar), missing (EmptyState + Go to nearest solved), error (Banner + Retry),
// off-path A/B/C, all actions pruned, terminal. Responsive: md tabbed right panel, sm Drawer (I), xs compact header,
// chip-scroller strip, Class Table and a detail bottom sheet. Props are owned by WP2. Owner: WP2.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  CatalogApi, Certificate, ClassLayout, DetailTab, OffPathClass, SolutionId, StatusBarProps, StudyCtx, StudyTab,
} from '@contracts';
import { useMemory, usePrefs } from '@app';
import { checkedDown } from '@data';
import { Banner, Button, Drawer, EmptyState, FreqBar, Icon, IconButton, Kbd, Segmented, Sheet, Skeleton, Split, Tabs, actionFill } from '@ds';
import { CLASS_CATALOG, FAMILY_GLYPH, FAMILY_LABEL, FAMILY_SHORT, FMT_LABEL, classLayoutFor, gameLabel } from '@domain';
import { CertificateBadge, EstimateTag, OffPathBanner, ScopeNote, type OffPathSibling } from '@kit/honest';
import {
  ActionsTable, BreakdownTab, ClassMatrix, ClassTable, CompositionDrawer, DetailPanel, FilterPanel, RangesTab, ViewMenu,
  fmtEv, mixOf, nodeEvOf, rowEvFacts, serializeFilter, useReadModel, type ReadFilter,
} from '@kit/read';
import { DrawLabDrawer, OppDrawSelector } from '@kit/draw';
import { MwHeaderExtras, SnowReport, TdSummary } from '@kit/family';
import { DepthReport, PositionsReport, PotsReport, StreetsReport } from '@kit/reports';
import { HopBar } from '../HopBar/index.tsx';
import { Infobox } from '../Infobox/index.tsx';
import { LineStrip } from '../LineStrip/index.tsx';
import { SeatStrip } from '../SeatStrip/index.tsx';
import { StatusBar, fmtBytes } from '../StatusBar/index.tsx';
import { mixAlong, prefixTo } from '../nav/reach.ts';
import { terminalText } from '../LineStrip/model.ts';
import { foldWinner, stepsText } from './lineOps.ts';
import { LAYOUT_LABEL, PANEL_PX, defaultReport, matrixOrTable, nextLayout, panelSizesUpdate, tabsFor, type Bp } from './model.ts';
import { useBreakpoint } from './useBreakpoint.ts';
import { Tour } from './Tour.tsx';
import s from './StudyWorkspace.module.css';


export type StudyStatus = 'loading' | 'ready' | 'switching' | 'missing' | 'error';

/** The end card of §2.12 (terminal / closed / terminal (mw)): what happened, the pot and the line as readable steps. */
export interface EndCardState {
  title: string;
  body?: string;
  steps: string[];
  potBb?: number | null;
  link?: { label: string; run(): void };
}

/** Ranges tab view (§2.3.8); lifted to the page so `2` on the Ranges tab can cycle `who` (§2.11). */
export interface RangesView { who: 'hero' | 'opp' | 'both'; groupBy: 'classes' | 'kind' | 'eqbucket'; graph: boolean; cumulative: boolean }

export interface StudyShellState {
  status: StudyStatus;
  /** Requested solution (the ctx may still show the previous one while switching). */
  sol: SolutionId;
  file: string | null;
  progress: { loaded: number; total: number | null } | null;
  error: string | null;
  /** D4 preview: RangeFile strategy at preflop nodes while the full tree loads. */
  preview: boolean;
  certs: Certificate[];
  status_bar: StatusBarProps;
  /** B/C reason text and A sibling actions (computed by the route). */
  offPathReason: string | null;
  siblings: OffPathSibling[];
  /** End state of a missing child taken from the current node (mw closed / terminal, hu/pre closed; §2.12, §2.14.1). */
  endCard: EndCardState | null;
  maximized: boolean;
  rightOpen: boolean;
  drawLab: boolean;
  composition: string | null;
  showTour: boolean;
  /** Opened from a Practice session (`from=practice`): the header shows "← Back to session" (§2.9.4). */
  fromPractice?: boolean;
  ranges: RangesView;
}

export interface StudyShellActions {
  onHop(sol: SolutionId): void;
  onOpenPicker(): void;
  onOpenSpots(): void;
  onTrain(): void;
  onCopyLink(): void;
  onTake(stepIndex: number, actionIdx: number): void;
  onBack(): void;
  onForward(): void;
  onRoot(): void;
  onRandom(): void;
  onStartAtSeat(seat: number): void;
  onRetry(): void;
  onNearest(): void;
  onMaximize(v: boolean): void;
  onRightOpen(v: boolean): void;
  onDrawLab(v: boolean): void;
  onComposition(rowKey: string | null): void;
  onOpenStreet(streetKey: string, rowKey: string): void;
  onTourDone(): void;
  onDismissEnd(): void;
  /** Hovered / focused class (the `L` pin target). */
  onHover(rowKey: string | null): void;
  /** "← Back to session": return to the Practice session this Study page was opened from. */
  onBackToSession?(): void;
  onRanges(p: Partial<RangesView>): void;
}

export interface StudyWorkspaceProps {
  ctx: StudyCtx | null;
  catalog: CatalogApi;
  shell: StudyShellState;
  actions: StudyShellActions;
}

function pct(n: number) { return Math.round(n * 100); }

// ───────────── header ─────────────

function SolutionChip({ sol, onClick, compact }: { sol: SolutionId; onClick(): void; compact?: boolean }) {
  const text = compact
    ? `${gameLabel(sol.game)} · ${FAMILY_SHORT[sol.family]}${sol.family === 'mw' ? ` ${sol.seats}-max` : ''} · ${sol.depth}bb`
    : `${gameLabel(sol.game)} · ${FAMILY_SHORT[sol.family]}${sol.family === 'mw' ? ` ${sol.seats}-max` : ''} · ${FMT_LABEL[sol.fmt]} ${sol.depth}`;
  return (
    <button type="button" className={s.solChip} onClick={onClick} data-test="solution-chip" title={`${FAMILY_LABEL[sol.family]} · choose a solution (O)`}>
      <span className={s.solGlyph} aria-hidden>{FAMILY_GLYPH[sol.family]}</span>
      <span>{text}</span>
      {sol.family === 'hu' && !compact && <span className={s.srcTag}>{sol.src === 'full' ? 'Full' : 'Pre'}</span>}
      <Icon name="chevron-down" size={16} />
    </button>
  );
}

const BACK_FULL = 'Back to session';
const BACK_SHORT = 'Session';

/** §2.9.4: "← Back to session" (to the Practice session and hand) when Study was opened from Practice. The label
 *  shortens to "← Session" (title spells it out) when that keeps the header on one row and the full one would not:
 *  always at xs, and on wider headers whose hop bar leaves no room (measured; both labels are laid out hidden). */
function BackToSession({ actions, compact }: { actions: StudyShellActions; compact?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(!!compact);
  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.parentElement;
    if (compact || !el || !row) return;
    const fit = () => {
      const w = (k: string) => el.querySelector<HTMLElement>(`[data-measure="${k}"]`)?.offsetWidth ?? 0;
      const [full, brief] = [w('full'), w('short')];
      const shown = el.hasAttribute('data-short') ? brief : full;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const kids = [...row.children] as HTMLElement[];
      // the row's content width without the label (the grow spacer counts for its gaps only)
      const base = kids.reduce((a, k) => a + (k.classList.contains(s.grow) ? 0 : k.offsetWidth), 0) - shown + gap * (kids.length - 1);
      const room = row.clientWidth + 0.5;
      setShort(base + full > room && base + brief <= room);
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(row);
    for (const k of row.children) ro?.observe(k);
    return () => ro?.disconnect();
  }, [compact]);
  if (!actions.onBackToSession) return null;
  const label = short ? BACK_SHORT : BACK_FULL;
  return (
    <span ref={ref} className={s.btnWrap} data-test="back-to-session" data-short={short ? '' : undefined}>
      <Button size="sm" variant="ghost" icon="chevron-left" title="Back to the Practice session" onClick={actions.onBackToSession}>
        {label}
        {!compact && (
          <>
            <span className={s.measure} aria-hidden data-measure="full">{BACK_FULL}</span>
            <span className={s.measure} aria-hidden data-measure="short">{BACK_SHORT}</span>
          </>
        )}
      </Button>
    </span>
  );
}

function Header({ sol, catalog, actions, bp, fromPractice }: { sol: SolutionId; catalog: CatalogApi; actions: StudyShellActions; bp: Bp; fromPractice: boolean }) {
  const [more, setMore] = useState<HTMLElement | null>(null);
  if (bp === 'xs') {
    return (
      <div className={s.header} data-compact="">
        {fromPractice && <BackToSession actions={actions} compact />}
        <SolutionChip sol={sol} onClick={actions.onOpenPicker} compact />
        <span className={s.grow} />
        <button type="button" className={s.moreBtn} aria-label="More: hop, spots, train, link" onClick={(e) => setMore(e.currentTarget)} data-test="study-more">
          <Icon name="more" />
        </button>
        <Sheet open={!!more} snap={['half', 'full']} initial="half" title="This solution" onClose={() => setMore(null)}>
          <div className={s.moreSheet}>
            <HopBar sol={sol} catalog={catalog} onHop={(n) => { setMore(null); actions.onHop(n); }} compact />
            {sol.family === 'mw' && <MwHeaderExtras sol={sol} catalog={catalog} onSeats={(n) => { setMore(null); actions.onHop({ ...sol, seats: n }); }} />}
            <div className={s.moreActions}>
              <Button size="lg" icon="search" onClick={() => { setMore(null); actions.onOpenSpots(); }}>Spot finder</Button>
              <Button size="lg" icon="play" onClick={() => { setMore(null); actions.onTrain(); }}>Train this spot</Button>
              <Button size="lg" icon="link" onClick={() => { setMore(null); actions.onCopyLink(); }}>Copy link</Button>
            </div>
          </div>
        </Sheet>
      </div>
    );
  }
  return (
    <div className={s.header}>
      {fromPractice && <BackToSession actions={actions} />}
      <SolutionChip sol={sol} onClick={actions.onOpenPicker} />
      {sol.family === 'mw' && <MwHeaderExtras sol={sol} catalog={catalog} onSeats={(n) => actions.onHop({ ...sol, seats: n })} />}
      <HopBar sol={sol} catalog={catalog} onHop={actions.onHop} compact={false} />
      <span className={s.grow} />
      <div className={s.headBtns}>
        {bp === 'xl' || bp === 'lg' ? (
          <>
            <Button size="sm" variant="secondary" icon="search" kbd="J" title="Spot finder (J)" onClick={actions.onOpenSpots}>Spots</Button>
            <span className={s.btnWrap} data-test="study-train"><Button size="sm" variant="secondary" icon="play" kbd="T" title="Train this spot (T)" onClick={actions.onTrain}>Train</Button></span>
            <Button size="sm" variant="secondary" icon="link" kbd="Y" title="Copy link (Y)" onClick={actions.onCopyLink}>Link</Button>
          </>
        ) : (
          <>
            <IconButton icon="search" label="Spot finder" kbd="J" onClick={actions.onOpenSpots} />
            <span className={s.btnWrap} data-test="study-train"><IconButton icon="play" label="Train this spot" kbd="T" onClick={actions.onTrain} /></span>
            <IconButton icon="link" label="Copy link" kbd="Y" onClick={actions.onCopyLink} />
          </>
        )}
      </div>
    </div>
  );
}

// ───────────── certificate strip ─────────────

function CertStrip({ shell, ctx }: { shell: StudyShellState; ctx: StudyCtx | null }) {
  const certs = shell.certs.filter((c) => c.scope === 'solution');
  // D16: multiway always shows the real-game ε (mc_br_bb) together with the abstraction bound (nash_gap_bb); the pair
  // stays together and fully visible at xs (it wraps), while the other certificates scroll
  const PAIR = ['mc-br', 'nash-gap'];
  const pair = shell.sol.family === 'mw' ? certs.filter((c) => PAIR.includes(c.id)) : [];
  const rest = pair.length ? certs.filter((c) => !PAIR.includes(c.id)) : certs;
  const loadingBig = (shell.status === 'loading' || shell.status === 'switching') && shell.progress;
  const p = shell.progress;
  return (
    <div className={s.certs} data-test="cert-strip">
      {loadingBig && p && (
        <span className={s.loadChip} data-test="load-progress">
          <span className={s.spinner} aria-hidden />
          {shell.sol.family === 'hu' && shell.sol.src === 'full' ? 'Loading full tree' : 'Loading'}
          {' · '}
          <span className={s.mono}>{fmtBytes(p.loaded)}{p.total ? ` / ${fmtBytes(p.total)}` : ''}</span>
        </span>
      )}
      {shell.preview && (
        <>
          <EstimateTag kind="preview" detail="Preview: preflop + draw solve (60k it); replaced in place when the full tree is ready" />
          <span className={s.certNote} data-test="preview-note">Preview: preflop + draw solve (60k it) · EV views off until the full tree is in</span>
        </>
      )}
      {pair.length > 0 && <span className={s.certPair} data-test="cert-pair">{pair.map((c) => <CertificateBadge key={c.id} cert={c} />)}</span>}
      {rest.map((c) => <CertificateBadge key={c.id} cert={c} />)}
      {!certs.length && !loadingBig && shell.status === 'loading' && <span className={s.certPh}><Skeleton shape="line" width={260} /></span>}
      {ctx && ctx.adapter.sol.family === 'hu' && ctx.adapter.sol.src === 'pre' && checkedDown(ctx.adapter.certificates) && (
        <span className={s.certNote}>No post-draw betting in this solve</span>
      )}
    </div>
  );
}

// ───────────── panels ─────────────

interface PanelBodies {
  main: ReactNode; side: ReactNode; detail: ReactNode; filters: ReactNode;
  /** xs: the detail sheet's peek bar (class + mix, §2.13). */
  peek: ReactNode;
  /** Re-fit the maximized panel when this changes (node, view, mode). */
  fitKey: string;
  /** Off-path / pruned banners (xs renders them right under the strip, before the infobox and actions). */
  banners: ReactNode[];
  /** Main without the banners (xs). */
  bare: ReactNode;
  /** Only the main pane carries content (terminal / end card): side and detail panes collapse. */
  solo: boolean;
  /** Off-path A: the EmptyState replaces the matrix and leads at xs. */
  mainFirst: boolean;
}

/** End card of a terminal node: "Hand over: BB folds" + winner, pot and the line (§2.12 terminal). */
export function terminalCardState(ctx: StudyCtx): EndCardState {
  const { node, adapter, path } = ctx;
  const last = path[path.length - 1];
  const parent = last ? adapter.node(last.nodeId) : null;
  const title = terminalText(parent ? { idx: path.length - 1, node: parent, chosen: last.actionIdx, isCurrent: false } : undefined, node);
  const reason = node.terminal?.reason;
  const winner = reason === 'fold' ? foldWinner(adapter, path) : null;
  const body = reason === 'fold' ? `${winner ?? 'The other seat'} wins the pot.`
    : reason === 'showdown' ? 'Both hands are shown down.'
    : reason === 'allin-leaf' ? 'All-in: the rest is the draw-equity leaf.'
    : 'This line ends here.';
  return { title, body, steps: stepsText(adapter, path), potBb: node.potBb };
}

function EndCard({ card, actions, virtual }: { card: EndCardState; actions: StudyShellActions; virtual: boolean }) {
  return (
    <div className={s.endCard} data-test="terminal" data-virtual={virtual ? '' : undefined}>
      <EmptyState icon="diamond" title={card.title} body={card.body} action={card.link} />
      {(card.potBb != null || card.steps.length > 0) && (
        <dl className={s.endFacts}>
          {card.potBb != null && <div><dt>Pot</dt><dd className={s.mono}>{card.potBb.toFixed(1)} bb</dd></div>}
          {card.steps.length > 0 && (
            <div>
              <dt>Line</dt>
              <dd><ol className={s.endSteps}>{card.steps.map((t, i) => <li key={i}>{t}</li>)}</ol></dd>
            </div>
          )}
        </dl>
      )}
      <div className={s.endBtns}>
        <Button icon="chevron-left" kbd="Backspace" onClick={virtual ? actions.onDismissEnd : actions.onBack}>Back</Button>
        <Button icon="undo" kbd="Home" onClick={actions.onRoot}>Root</Button>
        <Button icon="dice" kbd="R" onClick={actions.onRandom}>Random line</Button>
      </div>
    </div>
  );
}

/**
 * xs detail peek (§2.13 "peek: class + mix"): a sticky bar above the BottomNav with the pinned class (or the whole range
 * when none is pinned), its mix bar and EV; tapping it opens the detail sheet (half: EVs, full: examples).
 */
function DetailPeek({ ctx, rowKey, evUnit, onOpen }: { ctx: StudyCtx; rowKey: string | null; evUnit: 'bb' | 'pot'; onOpen(): void }) {
  const { node } = ctx;
  const ri = rowKey ? node.rows.findIndex((r) => r.key === rowKey) : -1;
  const row = ri >= 0 ? node.rows[ri] : null;
  const mix = row ? node.actions.map((_, a) => node.strategy[ri]?.[a] ?? 0) : mixOf(node, ctx.reachHero);
  const played = mix.some((v) => v > 0.005);
  const ev = row ? rowEvFacts(node, ri).evMix : nodeEvOf(node, ctx.reachHero);
  const segs = node.actions.map((a, j) => { const f = actionFill(a); return { key: a.key, value: mix[j] ?? 0, color: f.color, ink: f.ink, label: a.short }; });
  const name = row ? row.label : `${node.actor?.label ?? 'Range'} range`;
  return (
    <button type="button" className={s.detailPeek} onClick={onOpen} data-test="detail-peek" data-pinned={row ? '' : undefined}
      aria-label={`${name}: open the detail sheet (hand, filters, blockers, node)`}>
      <Icon name="chevron-up" size={16} />
      <span className={s.peekName} data-test="peek-class">{row && <Icon name="pin" size={16} />}{name}</span>
      <span className={s.peekBar}>
        {played ? <FreqBar segments={segs} height={14} showLabels="never" ariaLabel={`${name} mix`} /> : <span className={s.peekNone}>{row ? 'not in range here' : 'no action played'}</span>}
      </span>
      {ev != null && Number.isFinite(ev) && <span className={s.peekEv} data-test="peek-ev">{fmtEv(ev, evUnit, node.potBb)}</span>}
    </button>
  );
}

/** Filters pane of the md tabbed right panel (§2.13: Actions · Detail · Filters). */
function FiltersPane({ ctx }: { ctx: StudyCtx }) {
  const m = useReadModel(ctx);
  return (
    <FilterPanel
      node={ctx.node}
      reach={m.reach}
      game={ctx.sol.game}
      value={m.filter}
      hasEv={!!ctx.node.ev}
      fallbackToggle={ctx.adapter.seats.length > 2}
      onChange={(next) => ctx.setQuery({ filter: serializeFilter(next as ReadFilter) })}
    />
  );
}

function useBodies(ctx: StudyCtx, shell: StudyShellState, actions: StudyShellActions, bp: Bp): PanelBodies & { tabBody: ReactNode | null } {
  const { prefs, set: setPrefs } = usePrefs();
  const [hovered, setHovered] = useState<string | null>(null);
  const { q, node, info, adapter, sol } = ctx;
  const family = sol.family;
  const off: OffPathClass = info.offPath;
  const space = node.rows[0]?.space ?? (node.street === 'pre' ? 'pre' : 'post');
  const layout: ClassLayout = useMemo(() => classLayoutFor(sol.game, space, node.rows.map((r) => r.key)), [sol.game, space, node.rows]);
  const view = shell.preview && ['sev', 'ev', 'loss', 'cmp', 'all', 'eqr'].includes(q.view) ? 's' : q.view;
  const mt = matrixOrTable(q.mode, prefs.matrixMode, bp);
  const diffBase = useMemo(() => {
    if (!q.base) return null;
    try { const r = adapter.resolve(q.base); return adapter.node(r.nodeId); } catch { return null; }
  }, [q.base, adapter]);
  const opp = info.reachBySeat.find((x) => x.seat !== node.actor?.seat)?.seat ?? 0;
  const terminal = node.kind === 'terminal';
  const allPruned = node.notes.includes('all-actions-pruned') || (!terminal && node.actions.length > 0 && node.actions.every((a) => a.child.state === 'pruned'));

  const common = {
    ctx, node, reach: ctx.reachHero, view, evUnit: prefs.evUnit, potBb: node.potBb, offPath: off,
    pinned: q.pinnedRow, hovered: hovered ?? undefined, actionFilter: q.actionFilter, cmp: q.cmp, diffBase,
    onHover: (k: string | null) => { setHovered(k); actions.onHover(k); },
    onPin: (k: string | null) => ctx.setQuery({ pinnedRow: k ?? undefined }),
    onExpand: (k: string) => actions.onComposition(k),
  };

  let main: ReactNode;
  const solo = terminal || !!shell.endCard;
  if (shell.endCard) main = <EndCard card={shell.endCard} actions={actions} virtual />;
  else if (terminal) main = <EndCard card={terminalCardState(ctx)} actions={actions} virtual={false} />;
  else if (off === 'A') main = <OffPathBanner offPath="A" info={info} onBack={actions.onBack} siblings={shell.siblings} />;
  else if (mt === 't' || bp === 'xs') {
    main = <ClassTable {...common} priors={space === 'pre' ? adapter.priors() : null} game={sol.game} />;
  } else {
    main = <ClassMatrix {...common} layout={layout} scale={q.scale ?? prefs.scale} />;
  }

  const side = solo ? null : (
    <div className={s.sideStack}>
      <Infobox info={info} onOpenOpponent={(seat) => ctx.setQuery({ tab: 'ranges', seat: seat ?? opp })} />
      {(family === 'hu' || family === 'rc' || family === 'td') && (node.kind === 'draw' || node.street !== 'pre') && <OppDrawSelector ctx={ctx} />}
      <ActionsTable
        ctx={ctx}
        node={node}
        reach={ctx.reachHero}
        grouping={q.grouping ?? prefs.grouping}
        sizeUnit={q.unit ?? (family === 'td' ? prefs.flUnit : prefs.sizeUnit)}
        evUnit={prefs.evUnit}
        filter={q.actionFilter}
        offPath={off}
        fixedLimit={family === 'td'}
        compact={bp === 'xs'}
        onFilter={(keys) => ctx.setQuery({ actionFilter: keys.length ? keys : undefined })}
        onBreakdown={(key) => ctx.setQuery({ tab: 'breakdown', actionFilter: [key] }, { push: false })}
        onGrouping={(g) => ctx.setQuery({ grouping: g })}
        onSizeUnit={(u) => ctx.setQuery({ unit: u })}
        onEvUnit={(u) => setPrefs({ evUnit: u })}
      />
    </div>
  );

  const detail = solo ? null : (
    // onDrawLab: the Draw toolkit in Detail › Hand uses the shell's Draw Lab drawer and `D` (WP4 R6), not its own
    <DetailPanel ctx={ctx} tab={q.detail ?? 'hand'} onTab={(t: DetailTab) => ctx.setQuery({ detail: t })} onDrawLab={() => actions.onDrawLab(true)} />
  );
  const filters = solo ? null : <FiltersPane ctx={ctx} />;
  const peek = solo || bp !== 'xs' ? null : <DetailPeek ctx={ctx} rowKey={q.pinnedRow ?? hovered} evUnit={prefs.evUnit} onOpen={() => actions.onRightOpen(true)} />;
  const fitKey = `${node.id}|${view}|${mt}|${q.scale ?? ''}|${!!shell.endCard}`;

  let tabBody: ReactNode | null = null;
  const tab: StudyTab = q.tab;
  if (tab === 'ranges') {
    tabBody = <RangesTab ctx={ctx} {...shell.ranges} onChange={actions.onRanges} />;
  } else if (tab === 'breakdown') {
    tabBody = <BreakdownTab ctx={ctx} />;
  } else if (tab === 'reports') {
    const kind = q.report ?? defaultReport(sol);
    const params: Record<string, string> = { a: ctx.adapter.key };
    if (q.line.length) params.n = q.line.join('-');
    if (q.pinnedRow) params.c = q.pinnedRow;
    const onParams = (next: Record<string, string>) => { if (next.c) ctx.setQuery({ pinnedRow: next.c }); };
    const R = kind === 'pots' ? PotsReport : kind === 'positions' ? PositionsReport : kind === 'streets' ? StreetsReport : DepthReport;
    tabBody = (
      <div className={s.reportWrap}>
        <div className={s.reportPick}>
          <Segmented
            ariaLabel="Report"
            size="sm"
            value={kind === 'pots' || kind === 'positions' || kind === 'streets' ? kind : 'depth'}
            options={[
              { value: 'depth', label: 'Depth' },
              { value: 'pots', label: 'Pots', disabled: !(family === 'hu' && sol.src === 'full'), reason: 'Pots needs the full-hand tree' },
              { value: 'positions', label: 'Positions', disabled: family !== 'mw', reason: 'Positions is multiway only' },
              { value: 'streets', label: 'Streets', disabled: family !== 'td', reason: 'Streets is Triple Draw only' },
            ]}
            onChange={(v) => ctx.setQuery({ report: v })}
          />
        </div>
        <R params={params} embedded onParams={onParams} />
      </div>
    );
  } else if (tab === 'snow') {
    tabBody = <SnowReport sol={sol} hand={q.pinnedHand ? q.pinnedHand.match(/.{2}/g) : null} onHand={(cards) => ctx.setQuery({ pinnedHand: cards ? cards.join('') : undefined })} />;
  } else if (tab === 'summary') {
    tabBody = <TdSummary sol={sol} onOpenStreet={actions.onOpenStreet} />;
  }

  const banners: ReactNode[] = [];
  if (!solo && (off === 'B' || off === 'C')) banners.push(<OffPathBanner key="off" offPath={off} info={info} reason={shell.offPathReason} />);
  if (!solo && allPruned) {
    banners.push(<Banner key="pruned" kind="info"
      title={family === 'mw' ? 'Every line continues but none is exported (each below the exporter reach threshold)' : 'All continuations pruned (each below 0.4% reach)'}
      body="The actions are listed with their frequencies; none of them is continued in the file. This is not a terminal node." />);
  }
  if (!solo && node.notes.includes('srp-only') && family === 'hu') banners.push(<Banner key="srp" kind="info" title="Draws are solved for the single-raised pot only in this source" />);
  const mainWithBanners = banners.length ? <div className={s.mainStack}>{banners}{main}</div> : main;
  return { main: mainWithBanners, bare: main, banners, side, detail, filters, peek, fitKey, solo, mainFirst: off === 'A', tabBody };
}

/**
 * Q (maximize): the main panel fills the height left below the strip and view bar (footer included) instead of letting
 * the tiles' aspect ratio drive it. Matrix tiles scale with width, so the content is narrowed until it fits; content
 * whose height does not follow its width (the class table) scrolls inside the panel.
 */
function MaxPanel({ fitKey, children }: { fitKey: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const p = panel.current, c = inner.current;
    if (!p || !c) return undefined;
    const room = () => {
      const cs = getComputedStyle(p);
      return p.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    };
    const shrink = () => {
      for (let k = 0; k < 4; k++) {
        const r = c.getBoundingClientRect(), h = room();
        if (r.height <= h + 0.5 || r.width <= 320) return;
        c.style.maxWidth = `${Math.max(320, Math.floor(r.width * h / r.height))}px`;
      }
    };
    const fit = () => {
      p.style.height = '';
      c.style.maxWidth = '';
      const top = p.getBoundingClientRect().top + window.scrollY;
      let h = Math.max(320, Math.floor(window.innerHeight - top - 8));
      p.style.height = `${h}px`;
      // whatever follows the panel (footer, gaps) must fit too
      const over = (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight;
      if (over > 0) { h = Math.max(320, h - over); p.style.height = `${h}px`; }
      shrink();
    };
    fit();
    // late content (card model, research) may grow the matrix: shrink again, never re-expand (no feedback loop)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(shrink);
    ro?.observe(c);
    window.addEventListener('resize', fit);
    return () => { ro?.disconnect(); window.removeEventListener('resize', fit); };
  }, [fitKey]);
  return (
    <div ref={panel} className={s.panel} data-pane="main" data-max="">
      <div ref={inner} className={s.maxInner}>{children}</div>
    </div>
  );
}

function Panels({ bodies, bp, shell, actions }: { bodies: PanelBodies; bp: Bp; shell: StudyShellState; actions: StudyShellActions }) {
  const { prefs } = usePrefs();
  const { memory, set: setMemory } = useMemory();
  /** §2.3.1: pane widths persist in `memory.panels[key]`; the preset applies until a drag / keyboard step stores one. */
  const persisted = (key: string, preset: number[]) => {
    const stored = memory.panels[key];
    return {
      sizes: stored && stored.length === preset.length ? stored : preset,
      // double-click / Enter on a divider returns to the layout preset, not to the stored drag
      defaultSizes: preset,
      onSizes: (v: number[]) => setMemory({ panels: panelSizesUpdate(memory.panels, key, preset, v) }),
    };
  };
  const [mdTab, setMdTab] = useState<'actions' | 'detail' | 'filters'>('actions');
  const px = PANEL_PX[prefs.panelSize];
  const vw = typeof window === 'undefined' ? 1440 : window.innerWidth;

  if (shell.maximized) return <MaxPanel fitKey={bodies.fitKey}>{bodies.main}</MaxPanel>;
  if (bodies.solo) return <div className={s.panel} data-pane="main" data-solo="">{bodies.main}</div>;

  if (bp === 'xs') {
    // off-path explanations first (right under the strip), then infobox + actions, then the class table
    return (
      <div className={s.xsStack}>
        {bodies.banners.length > 0 && <div className={s.mainStack} data-pane="banners">{bodies.banners}</div>}
        {bodies.mainFirst && <div className={s.panel} data-pane="main">{bodies.bare}</div>}
        <div className={s.panel} data-pane="side">{bodies.side}</div>
        {!bodies.mainFirst && <div className={s.panel} data-pane="main">{bodies.bare}</div>}
        {bodies.detail && (
          <>
            {bodies.peek}
            <Sheet open={shell.rightOpen} snap={['peek', 'half', 'full']} initial="half" title="Detail" onClose={() => actions.onRightOpen(false)}>
              {bodies.detail}
            </Sheet>
          </>
        )}
      </div>
    );
  }
  if (bp === 'sm') {
    return (
      <div className={s.smStack}>
        <div className={s.panel} data-pane="main">{bodies.main}</div>
        <div className={s.panel} data-pane="side">{bodies.side}</div>
        <Drawer open={shell.rightOpen} side="right" width={360} title="Detail" onClose={() => actions.onRightOpen(false)}>
          {bodies.detail}
        </Drawer>
      </div>
    );
  }
  if (bp === 'md') {
    return (
      <Split orientation="h" {...persisted('study.md', [Math.max(400, vw - px - 48), px + 40])} min={[360, 300]}>
        <div className={s.panel} data-pane="main">{bodies.main}</div>
        <div className={s.panel} data-pane="right">
          <div className={s.rightTabs}>
            <Tabs value={mdTab} variant="pill" tabs={[{ value: 'actions', label: 'Actions' }, { value: 'detail', label: 'Detail' }, { value: 'filters', label: 'Filters' }]} onChange={(v) => setMdTab(v as 'actions' | 'detail' | 'filters')} />
          </div>
          {mdTab === 'actions' ? bodies.side : mdTab === 'detail' ? bodies.detail : bodies.filters}
        </div>
      </Split>
    );
  }
  const detailPx = bp === 'lg' ? 320 : px;
  const L = prefs.layout;
  if (L === 'focus') {
    return (
      <Split orientation="h" {...persisted(`study.focus.${prefs.panelSize}`, [Math.max(500, vw - detailPx - 48), detailPx])} min={[420, 260]}>
        <div className={s.panel} data-pane="main">{bodies.main}</div>
        <div className={s.panel} data-pane="detail">{bodies.detail}</div>
      </Split>
    );
  }
  if (L === 'wide' || L === 'wide-m') {
    const band = (
      <div className={s.band} key="band">
        <div className={s.panel} data-pane="side">{bodies.side}</div>
        <div className={s.panel} data-pane="detail">{bodies.detail}</div>
      </div>
    );
    const main = <div className={s.panel} data-pane="main" key="main">{bodies.main}</div>;
    return <div className={s.wide}>{L === 'wide' ? [band, main] : [main, band]}</div>;
  }
  const panes = [
    <div className={s.panel} data-pane="main" key="main">{bodies.main}</div>,
    <div className={s.panel} data-pane="side" key="side">{bodies.side}</div>,
    <div className={s.panel} data-pane="detail" key="detail">{bodies.detail}</div>,
  ];
  const sizes = [Math.max(500, vw - px - detailPx - 64), px, detailPx];
  const mins = [420, 260, 260];
  if (L === 'split-m') { panes.reverse(); sizes.reverse(); mins.reverse(); }
  return <Split orientation="h" {...persisted(`study.${L}.${prefs.panelSize}`, sizes)} min={mins}>{panes}</Split>;
}

// ───────────── view bar ─────────────

function ViewBar({ ctx, shell, actions, bp }: { ctx: StudyCtx | null; shell: StudyShellState; actions: StudyShellActions; bp: Bp }) {
  const { prefs, set } = usePrefs();
  const sol = ctx?.sol ?? shell.sol;
  const tabs = tabsFor(sol.family, ctx?.adapter.capabilities ?? null);
  const tab = ctx?.q.tab ?? 'strategy';
  const [viewSheet, setViewSheet] = useState(false);
  const desktop = bp === 'xl' || bp === 'lg';
  return (
    <div className={s.viewBar}>
      <div className={s.tabs} data-test="study-tabs">
        <Tabs
          value={tab}
          tabs={tabs.map((t) => ({ value: t.value, label: t.label, kbd: bp === 'xs' ? undefined : t.kbd, disabled: !!t.disabled, reason: t.disabled }))}
          onChange={(v) => ctx?.setQuery({ tab: v as StudyTab })}
        />
      </div>
      <span className={s.grow} />
      {ctx && tab === 'strategy' && bp !== 'xs' && (
        <ViewMenu ctx={ctx} value={shell.preview && ['sev', 'ev', 'loss', 'cmp', 'all', 'eqr'].includes(ctx.q.view) ? 's' : ctx.q.view} onChange={(v) => ctx.setQuery({ view: v })} compact={!desktop} />
      )}
      {ctx && tab === 'strategy' && bp === 'xs' && (
        <>
          <Button size="sm" variant="secondary" icon="filter" onClick={() => setViewSheet(true)}>View</Button>
          <Sheet open={viewSheet} snap={['half', 'full']} initial="half" title="View, scale and filters" onClose={() => setViewSheet(false)}>
            <ViewMenu ctx={ctx} value={ctx.q.view} onChange={(v) => ctx.setQuery({ view: v })} />
          </Sheet>
        </>
      )}
      {desktop && (
        <div className={s.layoutCtl}>
          <Segmented
            ariaLabel="Side panel size"
            size="sm"
            value={prefs.panelSize}
            options={(['S', 'M', 'L'] as const).map((k) => ({ value: k, label: k, reason: `${PANEL_PX[k]} px` }))}
            onChange={(v) => set({ panelSize: v })}
          />
          <button type="button" className={s.layoutBtn} onClick={() => set({ layout: nextLayout(prefs.layout) })} title="Cycle layout (Shift+Q)" data-test="layout-cycle">
            <Icon name="table" size={16} />{LAYOUT_LABEL[prefs.layout]}
          </button>
          <IconButton icon={shell.maximized ? 'collapse' : 'expand'} label={shell.maximized ? 'Restore panels' : 'Maximize matrix'} kbd="Q" size="sm" active={shell.maximized} onClick={() => actions.onMaximize(!shell.maximized)} />
        </div>
      )}
      {(bp === 'sm') && <IconButton icon="menu" label="Detail panel" kbd="I" size="sm" active={shell.rightOpen} onClick={() => actions.onRightOpen(!shell.rightOpen)} />}
    </div>
  );
}

// ───────────── states ─────────────

/** Expected matrix shape of a solution before it loads: the game's preflop class layout (§2.12 loading (first)). */
export function expectedGrid(sol: SolutionId): { rows: number; cols: number } {
  const keys = (CLASS_CATALOG[sol.game] ?? []).map((c) => c.slug);
  if (!keys.length) return { rows: 10, cols: 1 };
  const l = classLayoutFor(sol.game, 'pre', keys, { warn: false });
  return { rows: l.rows, cols: l.cols };
}

function LoadingBody({ bp, sol, empty }: { bp: Bp; sol: SolutionId; empty?: boolean }) {
  const g = expectedGrid(sol);
  return (
    <div className={s.loadingGrid} data-test={empty ? 'study-empty-frame' : 'study-loading'} data-bp={bp} data-empty={empty ? '' : undefined}>
      <div className={s.panel}>
        {!empty && (bp === 'xs'
          ? <Skeleton shape="table" rows={Math.min(12, g.rows * g.cols)} />
          : <Skeleton shape="matrix" rows={g.rows} cols={g.cols} />)}
      </div>
      {bp !== 'xs' && <div className={s.panel}>{!empty && <><Skeleton shape="card" /><Skeleton shape="table" rows={4} /></>}</div>}
      {(bp === 'xl' || bp === 'lg') && <div className={s.panel}>{!empty && <Skeleton shape="block" height={280} />}</div>}
    </div>
  );
}

// ───────────── workspace ─────────────

export function StudyWorkspace({ ctx, catalog, shell, actions }: StudyWorkspaceProps) {
  const bp = useBreakpoint();
  // The header, hop bar and footer describe the ROUTED solution (what the user asked for); while it loads, the data
  // panels may still show the previous solution (stale) or the D4 preview (not stale: tagged Preview instead).
  const sol = shell.sol;
  const stale = !shell.preview && (shell.status === 'switching' || (shell.status === 'loading' && !!ctx));
  const p = shell.progress;
  const frac = p && p.total ? Math.max(0.02, Math.min(1, p.loaded / p.total)) : null;
  // Toasts sit above the Study footer (scope note + status bar) instead of covering it: while the footer is on screen,
  // publish the distance from its top edge to the viewport bottom as `--toast-lift` on the root (read by the Toast
  // viewport); removed on unmount.
  const footer = useRef<HTMLElement>(null);
  useEffect(() => {
    const f = footer.current;
    if (!f) return undefined;
    const root = document.documentElement;
    let raf = 0;
    const update = () => {
      raf = 0;
      const lift = Math.max(0, Math.ceil(window.innerHeight - f.getBoundingClientRect().top));
      root.style.setProperty('--toast-lift', `${Math.min(lift, 160)}px`);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    // the page grows as panels load: watch the workspace (the footer's parent) as well as the footer itself
    ro?.observe(f);
    if (f.parentElement) ro?.observe(f.parentElement);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      root.style.removeProperty('--toast-lift');
    };
  }, []);

  let body: ReactNode;
  let strip: ReactNode = null;
  if (ctx) {
    const mixAt = (nodeId: string) => {
      const n = ctx.adapter.node(nodeId);
      return n ? mixAlong(ctx.derive, prefixTo(ctx.path, nodeId), n) : [];
    };
    if (ctx.sol.family === 'mw') {
      const committed = ctx.node.betting?.invested ?? ctx.adapter.seats.map(() => 0);
      strip = (
        <SeatStrip adapter={ctx.adapter} path={ctx.path} current={ctx.node} committed={committed} potBb={ctx.node.potBb ?? 0}
          onTake={actions.onTake} onStartAtSeat={actions.onStartAtSeat} onRoot={actions.onRoot} compact={bp === 'xs' || bp === 'sm'} mixAt={mixAt} />
      );
    } else {
      strip = (
        <LineStrip adapter={ctx.adapter} path={ctx.path} current={ctx.node} mixAt={mixAt} onTake={actions.onTake}
          onBack={actions.onBack} onForward={actions.onForward} onRoot={actions.onRoot} onRandom={actions.onRandom}
          variant={ctx.sol.family === 'td' ? 'td' : 'hu'} compact={bp === 'xs'} />
      );
    }
  }

  if (shell.status === 'missing' && !ctx) {
    body = (
      <div className={s.state} data-test="study-missing">
        <EmptyState icon="info" title={`This solution file isn't available (${shell.file ?? 'unknown file'})`} body="The catalog lists it, but the file did not load as JSON." action={{ label: 'Go to nearest solved', run: actions.onNearest }} />
      </div>
    );
  } else if (shell.status === 'error' && !ctx) {
    body = (
      <div className={s.state} data-test="study-error">
        <Banner kind="error" title="Could not load this solution" body={shell.error ?? 'Network error'} action={{ label: 'Retry', run: actions.onRetry }} />
        <LoadingBody bp={bp} sol={shell.sol} empty />
      </div>
    );
  } else if (!ctx) {
    body = <LoadingBody bp={bp} sol={shell.sol} />;
  } else {
    body = <WorkspaceBody ctx={ctx} shell={shell} actions={actions} bp={bp} />;
  }

  return (
    <div className={s.ws} data-test="study" data-bp={bp} data-family={sol.family} data-status={shell.status} data-max={shell.maximized ? '' : undefined}>
      <Header sol={sol} catalog={catalog} actions={actions} bp={bp} fromPractice={!!shell.fromPractice} />
      <CertStrip shell={shell} ctx={ctx} />
      {shell.status === 'error' && ctx && (
        <Banner kind="error" title={shell.preview ? 'Could not load the full tree' : 'Could not load the new solution'} body={`${shell.error ?? 'Network error'} · ${shell.preview ? 'showing the preflop + draw preview' : 'showing the previous one'}`} action={{ label: 'Retry', run: actions.onRetry }} />
      )}
      {shell.status === 'missing' && ctx && (
        <Banner kind="warn" title={`This solution file isn't available (${shell.file ?? 'unknown file'})`} action={{ label: 'Go to nearest solved', run: actions.onNearest }} />
      )}
      {stale && <div className={s.progress} role="progressbar" aria-label="Loading" aria-valuenow={frac != null ? pct(frac) : undefined}><span style={{ width: frac != null ? `${pct(frac)}%` : '35%' }} data-indeterminate={frac == null ? '' : undefined} /></div>}
      {(strip || shell.status === 'loading') && (
        <div className={s.stripRow} data-stale={stale ? '' : undefined}>
          {strip ?? <div className={s.stripPh}><Skeleton shape="line" width="60%" /><Skeleton shape="line" width="40%" /></div>}
        </div>
      )}
      <ViewBar ctx={ctx} shell={shell} actions={actions} bp={bp} />
      <div className={s.body} data-stale={stale ? '' : undefined}>{body}</div>
      <footer className={s.footer} ref={footer}>
        <ScopeNote family={sol.family} />
        <StatusBar {...shell.status_bar} />
        {bp !== 'xs' && <span className={s.keysHint}><Kbd keys={['?']} /> shortcuts</span>}
      </footer>
      {ctx && shell.composition && <CompositionDrawer ctx={ctx} rowKey={shell.composition} open onClose={() => actions.onComposition(null)} />}
      {ctx && <DrawLabDrawer game={ctx.sol.game} hand={ctx.q.pinnedHand ? (ctx.q.pinnedHand.match(/.{2}/g) ?? []) : []} ctx={ctx} open={shell.drawLab} onClose={() => actions.onDrawLab(false)} />}
      {shell.showTour && ctx && <Tour onDone={actions.onTourDone} bp={bp} />}
    </div>
  );
}

function WorkspaceBody({ ctx, shell, actions, bp }: { ctx: StudyCtx; shell: StudyShellState; actions: StudyShellActions; bp: Bp }) {
  const bodies = useBodies(ctx, shell, actions, bp);
  if (ctx.q.tab !== 'strategy' && bodies.tabBody) {
    return <div className={s.tabBody} data-tab={ctx.q.tab}>{bodies.tabBody}</div>;
  }
  return <Panels bodies={bodies} bp={bp} shell={shell} actions={actions} />;
}
