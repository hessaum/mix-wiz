// Class Matrix (SPEC §2.3.2, §2.3.4; WP3). A 2-D grid of class tiles laid out by `domain/classLayout.ts` (ladder
// fallback), showing the action split or a per-view heat. Roving tabindex (`data-roving`): arrows move between tiles,
// Enter / Space / L pin, E expands the pinned (or focused) tile, Esc unpins. Hover and focus drive the Detail preview.
//
// `equity` carries the per-row metric of the active view: equity for eq / seq / eqr (EQR is derived here from equity,
// EV and the pot), Improve % for imp.
//
// Used with the contract props only (the Study route), it reads the published StudyCtx (kit/read/lib/studyCtx.ts) and
// derives what the parent left out (compare pair, metric, Improve % target, hand badge, Hide off-path / fallback,
// filter weights) with useAutoRead, so every view works with any parent; it also renders the Card Matrix when the view
// bar's Card matrix toggle is on. Pass `standalone` to opt out (fixtures, StrategyView passes everything itself).
import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { ClassMatrixProps, NodeView, StudyCtx } from '@contracts';
import { EmptyState, Icon } from '@ds';
import { CardMatrix } from '../CardMatrix/index.tsx';
import { useAutoRead, withAuto } from '../read/lib/autoRead.ts';
import { setReadHover } from '../read/lib/hover.ts';
import { fmtEv, fmtPctSmart, VIEW_LABEL } from '../read/lib/model.ts';
import { cardMatrixOn, useStudyCtxFor } from '../read/lib/studyCtx.ts';
import { isStrategyView, tileModels, type TileModel } from '../read/lib/tiles.ts';
import { unreachedAsOff } from './unreached.ts';
import { EstimateTag, researchText } from '@kit/honest';
import { heatDiv, heatSeq, useFills, useTheme } from '../read/ui/fills.ts';
import s from './ClassMatrix.module.css';

export interface ClassMatrixExtraProps {
  /** Dead MTT ante in the pot (EQR committed chips). */
  anteBb?: number;
  /** Tag of the equity source, shown in the legend ("model" / "research"). */
  equityTag?: 'model' | 'research' | null;
  /** Neutral band of Compare EV (prefs.cmpThresholdBb, default 0.05 bb). */
  cmpThresholdBb?: number;
  /** Snow / Break overlays on the draw toolkit (games with a made/draw split). */
  drawOverlays?: boolean;
  /** Caption under the grid (e.g. the Improve % target). */
  caption?: string;
  /** Study context (else the published one for this node); derives the props left undefined. */
  ctx?: StudyCtx;
  /** Render exactly the given props (no ctx-derived defaults). */
  standalone?: boolean;
  /** Filter weights per row (0 = filtered out, dimmed); null = no narrowing filter. */
  pass?: readonly number[] | null;
  /** Filters' bar scaling: Share of range (fill × weight, default) or Within class (dimming only). */
  passScaling?: 'range' | 'full';
  /** Footer "Show fallback rows" toggle (multiway). */
  showFallbackToggle?: boolean;
  onShowFallback?(v: boolean): void;
}

type Props = ClassMatrixProps & ClassMatrixExtraProps;

const RANK_GLYPH = (c: string) => (c[0] === 'T' ? '10' : c[0]);


export function ClassMatrix(props: Props) {
  const ctx = useStudyCtxFor(props.node, props.ctx);
  if (ctx && !props.standalone) return <AutoClassMatrix {...props} ctx={ctx} />;
  return <ClassMatrixView {...props} />;
}

function AutoClassMatrix(props: Props & { ctx: StudyCtx }) {
  const { ctx } = props;
  const auto = useAutoRead(ctx, props.view);
  const cards = cardMatrixOn(ctx);
  if (cards && auto.cardsOk && props.offPath !== 'A') {
    return <CardMatrix ctx={ctx} onPinHand={(cs) => ctx.setQuery({ pinnedHand: cs.join('') })} />;
  }
  return <ClassMatrixView {...withAuto(props, auto.props)} />;
}

function ClassMatrixView(props: Props) {
  const { node, layout, view, pinned, hovered, handBadge, onPin, onExpand } = props;
  const parentHover = props.onHover;
  // Hover / focus always reaches the Detail preview (module store), whatever the parent does with onHover.
  const onHover = useCallback((k: string | null) => { parentHover(k); setReadHover(k); }, [parentHover]);
  const theme = useTheme();
  const fills = useFills(node.actions);
  const gridRef = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [card, setCard] = useState<{ key: string; x: number; y: number } | null>(null);

  const tiles = useMemo(() => unreachedAsOff(tileModels({
    node, reach: props.reach, view, scale: props.scale, metric: props.equity ?? null, actionFilter: props.actionFilter,
    cmp: props.cmp, diffBase: props.diffBase ?? null, evUnit: props.evUnit, potBb: props.potBb, offPath: props.offPath,
    cmpThresholdBb: props.cmpThresholdBb, anteBb: props.anteBb, pass: props.pass ?? null, passScaling: props.passScaling,
  }), props.reach, node.rows.length), [node, props.reach, view, props.scale, props.equity, props.actionFilter, props.cmp, props.diffBase, props.evUnit, props.potBb, props.offPath, props.cmpThresholdBb, props.anteBb, props.pass, props.passScaling]);
  const byKey = useMemo(() => new Map(tiles.map((t) => [t.key, t])), [tiles]);

  // Which tiles render: impossible always hidden; fallback hidden unless shown; off hidden with Hide off-path.
  const visible = useCallback((t: TileModel | undefined) => {
    if (!t) return false;
    if (t.status === 'impossible') return false;
    if (t.status === 'fallback') return !!props.showFallback;
    if (t.status === 'off') return !props.hideOff;
    return true;
  }, [props.showFallback, props.hideOff]);

  // grid cells: layout keys, or a ladder in data order when the layout does not match
  const cells = useMemo(() => {
    const known = layout.cells.filter((k): k is string => !!k && byKey.has(k));
    if (layout.kind === 'grid' && known.length > 0) return { rows: layout.rows, cols: layout.cols, keys: layout.cells.map((k) => (k && byKey.has(k) ? k : null)), ladder: false };
    return { rows: node.rows.length, cols: 1, keys: node.rows.map((r) => r.key), ladder: true };
  }, [layout, byKey, node.rows]);

  const impossible = tiles.filter((t) => t.status === 'impossible').length;
  const filteredOut = props.pass ? tiles.filter((t) => t.status === 'on' && t.pass === 0).length : 0;
  // the Show fallback toggle only where this node has uniform-fallback rows (multiway files without `unvisited` have none)
  const hasFallback = tiles.some((t) => t.status === 'fallback');
  const fallbackHidden = props.showFallback ? 0 : tiles.filter((t) => t.status === 'fallback').length;
  const offHidden = props.hideOff ? tiles.filter((t) => t.status === 'off').length : 0;

  const focusable = cells.keys.map((k) => (k && visible(byKey.get(k)) ? k : null));
  const firstKey = (pinned && focusable.includes(pinned) ? pinned : null) ?? focusable.find((k) => k) ?? null;
  const tabKey = focusKey && focusable.includes(focusKey) ? focusKey : firstKey;

  const move = (from: string, dr: number, dc: number): string | null => {
    const idx = cells.keys.indexOf(from);
    if (idx < 0) return null;
    let r = Math.floor(idx / cells.cols), c = idx % cells.cols;
    for (let step = 0; step < cells.rows * cells.cols; step++) {
      r += dr; c += dc;
      if (dc !== 0 && (c < 0 || c >= cells.cols)) { // wrap to the next / previous row
        r += dc; c = (c + cells.cols) % cells.cols;
      }
      if (r < 0 || r >= cells.rows) return null;
      const k = focusable[r * cells.cols + c];
      if (k) return k;
      if (dr !== 0) { // vertical: try the nearest visible tile in that row
        for (let d = 1; d < cells.cols; d++) {
          const a = focusable[r * cells.cols + c - d], b = focusable[r * cells.cols + c + d];
          if (c - d >= 0 && a) return a;
          if (c + d < cells.cols && b) return b;
        }
      }
    }
    return null;
  };
  const focusTile = (k: string | null) => {
    if (!k) return;
    setFocusKey(k);
    gridRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`)?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key;
    if (!k || e.altKey || e.ctrlKey || e.metaKey) return;
    let next: string | null | undefined;
    switch (e.key) {
      case 'ArrowRight': next = move(k, 0, 1); break;
      case 'ArrowLeft': next = move(k, 0, -1); break;
      case 'ArrowDown': next = move(k, 1, 0); break;
      case 'ArrowUp': next = move(k, -1, 0); break;
      case 'Home': next = focusable.find((x) => x) ?? null; break;
      case 'End': next = [...focusable].reverse().find((x) => x) ?? null; break;
      case 'Enter': case ' ': case 'l': case 'L':
        if (e.shiftKey && e.key !== 'L') return;
        e.preventDefault();
        onPin(pinned === k ? null : k);
        return;
      case 'e': case 'E':
        if (e.shiftKey && e.key === 'e') return;
        e.preventDefault();
        onExpand(pinned ?? k);
        return;
      case 'Escape':
        if (!pinned) return;
        e.preventDefault();
        onPin(null);
        return;
      default: return;
    }
    if (e.shiftKey) return; // Shift+arrows stay global (opponent draw count)
    e.preventDefault();
    if (next) focusTile(next);
  };

  if (props.offPath === 'A') {
    const who = node.actor?.label ?? 'the actor';
    return (
      <div className={s.wrap} data-test="class-matrix" data-offpath="A">
        <EmptyState
          icon="eye-off"
          title={`No hand class of ${who} reaches this node in equilibrium.`}
          body="The line exists in the tree but is never played."
        />
      </div>
    );
  }

  const heatLegend = !isStrategyView(view);
  const rowLabels = !cells.ladder ? layout.rowLabels : undefined;
  const colLabels = !cells.ladder ? layout.colLabels : undefined;
  const cardTile = card ? byKey.get(card.key) : undefined;

  return (
    <div
      className={s.wrap}
      data-test="class-matrix"
      data-view={view}
      data-ladder={cells.ladder ? '' : undefined}
      data-offpath={props.offPath}
      style={{ '--all-rows': node.actions.length } as CSSProperties}
    >
      <div
        ref={gridRef}
        className={s.grid}
        role="grid"
        aria-label={`Class matrix · ${VIEW_LABEL[view]}`}
        aria-rowcount={cells.rows}
        aria-colcount={cells.cols}
        data-roving=""
        style={{
          gridTemplateColumns: `${rowLabels ? 'auto ' : ''}repeat(${cells.cols}, minmax(0, 1fr))`,
        }}
        onKeyDown={onKey}
        onMouseLeave={() => { onHover(null); setCard(null); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onHover(null); }}
      >
        {colLabels && (
          <div className={s.colHead} role="row" style={{ gridColumn: '1 / -1', gridTemplateColumns: 'subgrid' }}>
            {rowLabels && <span />}
            {colLabels.map((l, i) => <span key={i} className={s.axis} role="columnheader">{l}</span>)}
          </div>
        )}
        {Array.from({ length: cells.rows }, (_, r) => (
          <div key={r} className={s.row} role="row" style={{ gridColumn: '1 / -1', gridTemplateColumns: 'subgrid' }}>
            {rowLabels && <span className={s.rowHead} role="rowheader">{rowLabels[r] ?? ''}</span>}
            {Array.from({ length: cells.cols }, (_, c) => {
              const key = cells.keys[r * cells.cols + c];
              const t = key ? byKey.get(key) : undefined;
              if (!key || !t) return <span key={c} className={s.void} role="gridcell" aria-hidden />;
              if (!visible(t)) {
                return (
                  <span key={c} className={s.hidden} role="gridcell" aria-label={`${node.rows[t.idx].label}: hidden (${t.status === 'off' ? 'not in range' : t.status})`}>
                    {t.status === 'fallback' ? 'fallback' : t.status === 'off' ? '' : ''}
                  </span>
                );
              }
              return (
                <Tile
                  key={c}
                  t={t}
                  node={node}
                  view={view}
                  fills={fills}
                  theme={theme}
                  actionFilter={props.actionFilter}
                  pinned={pinned === key}
                  filtered={t.status === 'on' && t.pass === 0}
                  hovered={hovered === key}
                  tabIndex={tabKey === key ? 0 : -1}
                  badge={handBadge && handBadge.rowKey === key ? handBadge.cards : null}
                  dimEv={props.offPath === 'B'}
                  evUnit={props.evUnit}
                  potBb={props.potBb}
                  drawOverlays={!!props.drawOverlays}
                  onEnter={(el) => {
                    onHover(key);
                    if (view === 'all' && el.getBoundingClientRect().width < 56) {
                      const g = gridRef.current?.getBoundingClientRect();
                      const b = el.getBoundingClientRect();
                      setCard(g ? { key, x: b.left - g.left + b.width / 2, y: b.bottom - g.top + 4 } : null);
                    } else setCard(null);
                  }}
                  onFocus={() => { setFocusKey(key); onHover(key); }}
                  onClick={() => onPin(pinned === key ? null : key)}
                  onDoubleClick={() => onExpand(key)}
                />
              );
            })}
          </div>
        ))}
        {cardTile?.all && card && (
          <div className={s.card} style={{ left: card.x, top: card.y }} role="tooltip">
            <div className={s.cardTitle}>{node.rows[cardTile.idx].label}</div>
            {cardTile.all.map((x) => (
              <div key={x.idx} className={s.cardRow} data-best={x.best ? '' : undefined}>
                <span className={s.sw} style={{ background: fills[x.idx].color }} />
                <span>{node.actions[x.idx].short}</span>
                <span className={s.num}>{fmtEv(x.ev, props.evUnit, props.potBb)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <footer className={s.foot}>
        {cells.ladder && layout.kind === 'ladder' && <span className={s.note}>This game’s classes have no 2-D structure</span>}
        {cells.ladder && layout.kind === 'grid' && <span className={s.note}>Layout did not match these rows: shown as a ladder</span>}
        {impossible > 0 && <span className={s.note} data-test="impossible-footer">{impossible} impossible class{impossible === 1 ? '' : 'es'} hidden (weight 0)</span>}
        {fallbackHidden > 0 && <span className={s.note}>{fallbackHidden} uniform-fallback row{fallbackHidden === 1 ? '' : 's'} hidden</span>}
        {props.showFallbackToggle && props.onShowFallback && hasFallback && (
          <button
            type="button"
            className={s.footBtn}
            data-test="show-fallback"
            aria-pressed={!!props.showFallback}
            title="Fallback rows have no solver strategy (uniform over legal actions). Impossible classes stay hidden."
            onClick={() => props.onShowFallback?.(!props.showFallback)}
          >
            {props.showFallback ? 'Hide fallback rows' : 'Show fallback rows'}
          </button>
        )}
        {props.pass && <span className={s.filterNote} data-test="matrix-filtered">Filters on: {filteredOut} class{filteredOut === 1 ? '' : 'es'} dimmed{props.passScaling !== 'full' ? ' · fills show the passing share' : ''}</span>}
        {offHidden > 0 && <span className={s.note}>{offHidden} not-in-range row{offHidden === 1 ? '' : 's'} hidden</span>}
        {props.caption && <span className={s.note}>{props.caption}</span>}
        {heatLegend && <HeatLegend view={view} theme={theme} tag={props.equityTag ?? null} cmpBand={props.cmpThresholdBb ?? 0.05} evUnit={props.evUnit} />}
      </footer>
    </div>
  );
}

interface TileProps {
  t: TileModel;
  node: NodeView;
  view: ClassMatrixProps['view'];
  fills: ReturnType<typeof useFills>;
  theme: ReturnType<typeof useTheme>;
  actionFilter?: string[];
  pinned: boolean;
  filtered: boolean;
  hovered: boolean;
  tabIndex: number;
  badge: string[] | null;
  dimEv: boolean;
  evUnit: 'bb' | 'pot';
  potBb: number | null;
  drawOverlays: boolean;
  onEnter(el: HTMLElement): void;
  onFocus(): void;
  onClick(): void;
  onDoubleClick(): void;
}

function Tile({ t, node, view, fills, theme, actionFilter, pinned, filtered, hovered, tabIndex, badge, dimEv, evUnit, potBb, drawOverlays, onEnter, onFocus, onClick, onDoubleClick }: TileProps) {
  const row = node.rows[t.idx];
  const strat = node.strategy[t.idx] ?? [];
  const off = t.status === 'off';
  const fallback = t.status === 'fallback';
  const heatColor = t.heat ? (t.heat.kind === 'div' ? heatDiv(t.heat.x, t.heat.maxAbs, theme, t.heat.band) : heatSeq(t.heat.t)) : null;
  const showStrat = !off && (isStrategyView(view) || !t.heat);
  const patIdx = node.actions.findIndex((a) => a.key === 'pat');
  const mixText = node.actions.map((a, i) => `${a.label} ${fmtPctSmart(strat[i] ?? 0)}`).filter((_, i) => (strat[i] ?? 0) > 0).join(', ');
  const label = `${row.label} (${row.short})${off ? ': not in range here' : fallback ? ': uniform fallback, not solver output' : `: ${mixText}`}${t.metric ? ` · ${t.metric}` : ''}`;
  return (
    <div
      role="gridcell"
      className={s.tile}
      tabIndex={tabIndex}
      data-key={t.key}
      data-test={`tile-${t.key}`}
      data-status={t.status}
      data-pinned={pinned ? '' : undefined}
      data-filtered={filtered ? '' : undefined}
      data-hovered={hovered ? '' : undefined}
      aria-selected={pinned}
      aria-label={filtered ? `${label} · filtered out` : label}
      onMouseEnter={(e) => onEnter(e.currentTarget)}
      onFocus={onFocus}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {off ? (
        <span className={s.offFill} aria-hidden>—</span>
      ) : (
        <span className={s.fillBox} style={{ height: `${Math.max(t.h, t.h > 0 ? 0.06 : 0) * 100}%` }} aria-hidden>
          {showStrat ? (
            <span className={s.segs}>
              {node.actions.map((a, i) => {
                const p = strat[i] ?? 0;
                if (p <= 0) return null;
                const dim = actionFilter && actionFilter.length > 0 && !actionFilter.includes(a.key);
                const kind = row.kind;
                const pattern = drawOverlays && a.family === 'draw'
                  ? (i === patIdx && (kind === 'draw' || kind === 'trash') ? 'snow' : i !== patIdx && kind === 'made' ? 'break' : undefined)
                  : undefined;
                return <span key={a.key} className={s.seg} data-dim={dim ? '' : undefined} data-pattern={pattern} style={{ flexGrow: p, background: fills[i].color }} />;
              })}
            </span>
          ) : (
            <span className={s.heat} style={{ background: heatColor ?? undefined }} />
          )}
          {fallback && <span className={s.hatch} />}
        </span>
      )}
      <span className={s.top}>
        <span className={s.short}>{row.short}</span>
        {t.reachText && view !== 'rng' && <span className={s.reach}>{t.reachText}</span>}
      </span>
      {badge && (
        <span className={s.badge} title={`Pinned hand ${badge.join(' ')}`} aria-hidden>
          {badge.slice(0, 2).map((c, i) => <span key={i}>{RANK_GLYPH(c)}</span>)}
        </span>
      )}
      {fallback && <span className={s.fbBadge}>fallback</span>}
      {t.indifferent && !off && (view === 'sev' || view === 'cmp' || view === 'all') && <span className={s.indiff} title="≈ indifferent: top two EVs within 0.05 bb">≈</span>}
      {t.metric && !off && view !== 'all' && <span className={s.metric} data-dim={dimEv ? '' : undefined}>{t.metric}</span>}
      {t.all && !off && (
        <span className={s.allList} data-dim={dimEv ? '' : undefined}>
          {t.all.map((x) => (
            <span key={x.idx} className={s.allRow} data-best={x.best ? '' : undefined}>
              <span className={s.sw} style={{ background: fills[x.idx].color }} />
              <span className={s.allShort}>{node.actions[x.idx].short}</span>
              <span className={s.num}>{fmtEv(x.ev, evUnit, potBb)}</span>
            </span>
          ))}
        </span>
      )}
      {pinned && <span className={s.pin} aria-hidden><Icon name="pin" size={16} /></span>}
    </div>
  );
}

function HeatLegend({ view, theme, tag, cmpBand, evUnit }: { view: ClassMatrixProps['view']; theme: ReturnType<typeof useTheme>; tag: 'model' | 'research' | null; cmpBand: number; evUnit: 'bb' | 'pot' }) {
  const div = view === 'ev' || view === 'cmp' || view === 'eqr' || view === 'diff';
  const stops = div ? [-1, -0.5, 0, 0.5, 1].map((x) => heatDiv(x, 1, theme) ?? '') : [0, 0.25, 0.5, 0.75, 1].map((x) => heatSeq(x) ?? '');
  const [lo, hi] = view === 'ev' ? ['below node EV', 'above node EV']
    : view === 'cmp' ? ['B better', `A better · neutral |Δ| < ${cmpBand} bb`]
    : view === 'eqr' ? ['EQR < 1', 'EQR > 1']
    : view === 'diff' ? ['less often', 'more often']
    : view === 'loss' ? ['0', `max loss (${evUnit === 'pot' ? '% pot' : 'bb'})`]
    : view === 'rng' ? ['low reach', 'high reach']
    : ['0%', '100%'];
  return (
    <span className={s.legend} aria-label={`Legend: ${lo} to ${hi}`}>
      <span className={s.legendLo}>{lo}</span>
      <span className={s.ramp} style={{ background: `linear-gradient(90deg, ${stops.join(', ')})` }} />
      <span className={s.legendHi}>{hi}</span>
      {tag && (view === 'eq' || view === 'eqr' || view === 'imp') && <EstimateTag kind={tag} detail={tag === 'research' ? researchText(null) : undefined} />}
    </span>
  );
}
