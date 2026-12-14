// View bar of the Strategy tab (SPEC §2.3.1, §2.3.4; WP3): the view dropdown with disabled reasons, the Improve %
// target, the Compare EV pair, the Diff action, Matrix | Table (`W`) and the Scale dropdown. Writes the query through
// ctx.setQuery (replace, D5). Helpers for the Study hotkeys (`1` cycles, `Shift+1` reverses) are exported.
import { useMemo, useRef } from 'react';
import type { StudyCtx, ViewMode } from '@contracts';
import { usePrefs } from '@app';
import { Icon, Kbd, Tooltip } from '@ds';
import { actionText, cycleView, defaultCmpPair, diffActionKey, impModelAvailable, mixOf, VIEW_HINT, VIEW_LABEL, VIEW_ORDER, viewSupport } from '../read/lib/model.ts';
import { defaultImpTarget, impTargetLabel } from '../read/lib/equity.ts';
import { LOWBALL_CARD_GAMES } from '../read/lib/cardGroups.ts';
import { cardMatrixOn, cardMatrixToggle, usePublishStudyCtx } from '../read/lib/studyCtx.ts';
import { impTierRows } from '../read/lib/useReadModel.ts';
import { Menu } from '../read/ui/Menu.tsx';
import { useIsXs } from '../read/ui/useMedia.ts';
import s from './ViewMenu.module.css';

export interface ViewMenuProps {
  ctx: StudyCtx;
  value: ViewMode;
  onChange(v: ViewMode): void;
  /** Precomputed support (else derived from the adapter capabilities). */
  support?: Record<ViewMode, true | string>;
  /** Hide the Matrix | Table toggle and the Scale menu (e.g. in the xs View sheet when shown elsewhere). */
  viewOnly?: boolean;
  compact?: boolean;
}

/** View support for a Study context (capabilities × node; diff needs `base=`). */
export function studyViewSupport(ctx: StudyCtx): Record<ViewMode, true | string> {
  const caps = ctx.adapter.capabilities;
  let baseRows = null;
  if (ctx.q.base) {
    try {
      const r = ctx.adapter.resolve(ctx.q.base);
      baseRows = ctx.adapter.node(r.nodeId)?.rows ?? null;
    } catch { baseRows = null; }
  }
  return viewSupport({ caps, node: ctx.node, cardModel: caps.postModel && ctx.sol.game !== 'badugi', impModel: impModelAvailable(ctx.sol, ctx.node), diffBaseRows: baseRows });
}

/** `1` / `Shift+1` on the Strategy tab: next / previous enabled view in table order. */
export function nextStudyView(ctx: StudyCtx, dir: 1 | -1 = 1): ViewMode {
  return cycleView(studyViewSupport(ctx), ctx.q.view, dir);
}

/** Effective Matrix / Table mode: `w=` wins (`w=c`, the Card Matrix, is a matrix), else prefs (auto → Table below
 *  600 px, Matrix above; D14). */
export function useMatrixMode(ctx: StudyCtx): 'm' | 't' {
  const { prefs } = usePrefs();
  const xs = useIsXs();
  if (ctx.q.mode === 'c') return 'm';
  if (ctx.q.mode) return ctx.q.mode;
  if (prefs.matrixMode === 'm' || prefs.matrixMode === 't') return prefs.matrixMode;
  return xs ? 't' : 'm';
}

/** Effective scale; By reach is forced to Uniform when the node has no priors / no post model (§2.3.2). */
export function useScale(ctx: StudyCtx): { scale: 'rh' | 'fh' | 'nm'; forced: string | null } {
  const { prefs } = usePrefs();
  const want = ctx.q.scale ?? prefs.scale;
  const caps = ctx.adapter.capabilities;
  const post = ctx.node.rows[0]?.space === 'post';
  const noReach = !ctx.reachHero || ctx.reachHero.length !== ctx.node.rows.length;
  const forced = caps.priors === 'none' ? 'No class priors ship for this game: tiles are unweighted (Uniform)'
    : post && !caps.postModel ? 'No card model for the post-draw space: tiles are unweighted (Uniform)'
      : noReach ? 'Reach is not available at this node: tiles are unweighted (Uniform)' : null;
  return { scale: forced ? 'fh' : want, forced };
}

export function ViewMenu({ ctx, value, onChange, support: supportIn, viewOnly, compact }: ViewMenuProps) {
  usePublishStudyCtx(ctx);
  const cardsOn = cardMatrixOn(ctx);
  // The Matrix / Table mode in the URL before the Card matrix was switched on (`w=c`), restored when it is switched off.
  const prevMode = useRef<'m' | 't' | null>(null);
  const toggleCards = () => {
    const cur = ctx.q.mode;
    if (cur !== 'c') prevMode.current = cur;
    ctx.setQuery({ mode: cardMatrixToggle(cur, prevMode.current) });
  };
  const lowball = LOWBALL_CARD_GAMES.includes(ctx.sol.game);
  const cardsReason = !lowball
    ? 'Card Matrix needs a lowball game (2-7, A-5, Badeucy, Badacey): no meaningful 2-rank lowball axis here'
    : ctx.node.rows[0]?.space !== 'pre' ? 'Card Matrix reads pre-draw classes: not available at post-draw tiers' : null;
  const support = useMemo(() => supportIn ?? studyViewSupport(ctx), [supportIn, ctx]);
  const mode = useMatrixMode(ctx);
  const { scale, forced } = useScale(ctx);
  const node = ctx.node;
  const postRows = useMemo(() => impTierRows(ctx.adapter, ctx.sol.game), [ctx.adapter, ctx.sol.game]);
  const mix = useMemo(() => mixOf(node, ctx.reachHero && ctx.reachHero.length === node.rows.length ? ctx.reachHero : null), [node, ctx.reachHero]);
  const cmp = ctx.q.cmp ?? defaultCmpPair(node, mix);
  // Diff: the Δ action defaults to the one that changes most vs the baseline (the tiles use the same rule)
  const diffKey = useMemo(() => {
    if (value !== 'diff') return null;
    let base = null;
    if (ctx.q.base) { try { base = ctx.adapter.node(ctx.adapter.resolve(ctx.q.base).nodeId); } catch { base = null; } }
    return diffActionKey(node, base, ctx.q.actionFilter?.[0]);
  }, [value, ctx.q.base, ctx.q.actionFilter, ctx.adapter, node]);
  const set = ctx.setQuery;
  const sizeUnit = ctx.q.unit ?? 'bb';

  const viewOpts = VIEW_ORDER.map((v) => ({
    value: v, label: VIEW_LABEL[v], hint: VIEW_HINT[v], reason: support[v] === true ? null : (support[v] as string),
    group: v === 's' || v === 'sev' || v === 'seq' ? 'Strategy' : v === 'eq' || v === 'eqr' || v === 'imp' ? 'Equity' : v === 'rng' || v === 'diff' ? 'Range' : 'EV',
  }));
  const actOpts = node.actions.map((a) => ({ value: a.key, label: actionText(a, sizeUnit) }));
  const tgt = ctx.q.target && postRows.some((r) => r.key === ctx.q.target) ? ctx.q.target : defaultImpTarget(ctx.sol.game, postRows);

  return (
    <div className={s.bar} data-compact={compact ? '' : undefined} data-test="view-menu">
      <span className={s.group}>
        <span className={s.lbl}>View</span>
        <Menu value={value} options={viewOpts} onChange={onChange} ariaLabel="Strategy view" test="view" width={320} />
        <Kbd keys={['1']} />
      </span>
      {value === 'imp' && postRows.length > 0 && tgt && (
        <span className={s.group} data-test="imp-target">
          <span className={s.lbl}>Target</span>
          <Menu value={tgt} options={postRows.map((r, i) => ({ value: r.key, label: impTargetLabel(ctx.sol.game, i, r.label) }))} onChange={(v) => set({ target: v })} ariaLabel="Improve % target tier" />
        </span>
      )}
      {value === 'cmp' && cmp && actOpts.length >= 2 && (
        <span className={s.group} data-test="cmp-pair">
          <span className={s.lbl}>A</span>
          <Menu value={cmp[0]} options={actOpts} onChange={(v) => set({ cmp: [v, cmp[1]] })} ariaLabel="Compare action A" />
          <span className={s.vs}>vs</span>
          <span className={s.lbl}>B</span>
          <Menu value={cmp[1]} options={actOpts} onChange={(v) => set({ cmp: [cmp[0], v] })} ariaLabel="Compare action B" />
        </span>
      )}
      {value === 'diff' && (
        <span className={s.group}>
          <span className={s.lbl}>Δ</span>
          <Menu value={diffKey ?? ''} options={actOpts} onChange={(v) => set({ actionFilter: [v] })} ariaLabel="Diff action" />
          <span className={s.note}>vs {ctx.q.base?.length ? ctx.q.base.join('-') : 'root'}</span>
          <button type="button" className={s.link} onClick={() => set({ base: undefined, view: 's' })}>Clear baseline</button>
        </span>
      )}
      {!viewOnly && (
        <>
          <span className={s.group} role="radiogroup" aria-label="Matrix or table">
            <button type="button" role="radio" aria-checked={mode === 'm' && !cardsOn} className={s.seg} data-test="mode-matrix" onClick={() => set({ mode: 'm' })}>
              <Icon name="matrix" size={16} /> {!compact && 'Matrix'}
            </button>
            <button type="button" role="radio" aria-checked={mode === 't' && !cardsOn} className={s.seg} data-test="mode-table" onClick={() => set({ mode: 't' })}>
              <Icon name="table" size={16} /> {!compact && 'Table'}
            </button>
            <Kbd keys={['W']} />
          </span>
          <Tooltip content={cardsReason ?? 'Card Matrix: top card × second card composition (lock a cell to drill down)'}>
            <button
              type="button"
              className={s.cardsBtn}
              data-test="card-matrix-toggle"
              aria-pressed={cardsOn && !cardsReason}
              aria-disabled={cardsReason ? true : undefined}
              onClick={() => { if (!cardsReason) toggleCards(); }}
            >
              <Icon name="cards" size={16} /> {!compact && 'Card matrix'}
            </button>
          </Tooltip>
          <span className={s.group}>
            <span className={s.lbl}>Scale</span>
            <Menu
              value={scale}
              ariaLabel="Tile scale"
              onChange={(v) => set({ scale: v })}
              options={[
                { value: 'rh', label: 'By reach', hint: 'Fill height ∝ reach of the class', reason: forced },
                { value: 'fh', label: 'Uniform', hint: 'Every on tile filled' },
                { value: 'nm', label: 'Relative', hint: 'Height ∝ share of range, largest tile full', reason: forced },
              ]}
            />
            {forced && (
              <Tooltip content={forced}>
                <span className={s.info} tabIndex={0} aria-label={forced}><Icon name="info" size={16} /></span>
              </Tooltip>
            )}
          </span>
        </>
      )}
    </div>
  );
}
