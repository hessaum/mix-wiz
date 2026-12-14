// Class Table (SPEC §2.3.2; WP3): sortable class rows with reach, combos, the strategy bar, per-action frequency and EV,
// best action, max EV loss of the mix, Type (Pure / Mixed / ≈ Indifferent), Equity and EQR. A Columns chooser shows,
// hides and reorders columns (persisted in prefs.classTableCols). Off rows collapse into "Not in range here (n)";
// impossible rows are hidden and counted. Group by Top card / Top 2 (lowball games) re-weights by hand composition.
// Keyboard: rows are a roving list (↑/↓, Home/End), Enter / L pin, E expands, Esc unpins.
//
// With the contract props only (the Study route), the published StudyCtx supplies what the parent left out (see
// ClassMatrix and read/lib/autoRead.ts). Pass `standalone` to opt out.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ActionView, ClassTableProps, GameSlug, StudyCtx, ViewMode } from '@contracts';
import { usePrefs } from '@app';
import { Button, Icon, Popover } from '@ds';
import { EstimateTag, researchText } from '@kit/honest';
import {
  fmtCombos, fmtEv, fmtLoss, fmtPct, fmtPctSmart, rowEv, rowEvFacts, rowType, VIEW_LABEL,
} from '../read/lib/model.ts';
import { rowEqr, committedHu } from '../read/lib/equity.ts';
import { cardGroups, groupMix, LOWBALL_CARD_GAMES } from '../read/lib/cardGroups.ts';
import { useAsync, useReadSources } from '../read/lib/sources.tsx';
import { useAutoRead, withAuto } from '../read/lib/autoRead.ts';
import { setReadHover } from '../read/lib/hover.ts';
import { useStudyCtxFor } from '../read/lib/studyCtx.ts';
import { StratBar, Swatch } from '../read/ui/StratBar.tsx';
import { useIsXs } from '../read/ui/useMedia.ts';
import s from './ClassTable.module.css';

export type ClassTableGroupBy = 'class' | 'top' | 'top2';
export interface ClassTableExtraProps {
  game?: GameSlug;
  groupBy?: ClassTableGroupBy;
  onGroupBy?(g: ClassTableGroupBy): void;
  equityTag?: 'model' | 'research' | null;
  anteBb?: number;
  sizeUnit?: 'bb' | 'pot' | 'sb';
  /** Study context (else the published one for this node); derives the props left undefined. */
  ctx?: StudyCtx;
  /** Render exactly the given props (no ctx-derived defaults). */
  standalone?: boolean;
  /** Filter weights per row (0 = filtered out); null = no narrowing filter. */
  pass?: readonly number[] | null;
  passScaling?: 'range' | 'full';
  /** Footer "Show fallback rows" toggle (as in the Class Matrix; the table is the default view below 600 px). */
  showFallbackToggle?: boolean;
  onShowFallback?(v: boolean): void;
}
type Props = ClassTableProps & ClassTableExtraProps;

export const CLASS_TABLE_COLUMNS = ['short', 'hands', 'reach', 'combos', 'bar', 'freq', 'ev', 'best', 'loss', 'type', 'equity', 'eqr'] as const;
type ColKey = (typeof CLASS_TABLE_COLUMNS)[number];
const COL_LABEL: Record<ColKey, string> = {
  short: 'Short', hands: 'Hands', reach: 'Reach', combos: 'Combos ≈', bar: 'Strategy', freq: 'Frequency per action', ev: 'EV per action',
  best: 'Best', loss: 'Max EV loss', type: 'Type', equity: 'Equity', eqr: 'EQR',
};
/**
 * Default columns per view (the chooser still offers every column; a saved choice in prefs wins). EV views lead with
 * the EV columns so Best / Max loss stay in view at the default panel width; Short, Hands and Combos are opt-in.
 */
function defaultCols(view: ViewMode, xs: boolean): ColKey[] {
  const evView = view === 'sev' || view === 'ev' || view === 'loss' || view === 'cmp' || view === 'all';
  const eqView = view === 'eq' || view === 'seq' || view === 'eqr' || view === 'imp';
  if (xs) return evView ? ['bar', 'best', 'loss'] : eqView ? ['bar', 'equity'] : ['reach', 'bar', 'type'];
  switch (view) {
    case 'sev': case 'ev': case 'loss': case 'cmp': case 'all': return ['bar', 'ev', 'best', 'loss'];
    case 'eq': case 'seq': case 'eqr': case 'imp': return ['reach', 'bar', 'freq', 'equity', 'eqr'];
    default: return ['reach', 'bar', 'freq', 'type'];
  }
}

export function ClassTable(props: Props) {
  const ctx = useStudyCtxFor(props.node, props.ctx);
  if (ctx && !props.standalone) return <AutoClassTable {...props} ctx={ctx} />;
  return <ClassTableView {...props} />;
}

function AutoClassTable(props: Props & { ctx: StudyCtx }) {
  const auto = useAutoRead(props.ctx, props.view);
  const { cmp, equity, impTarget, handBadge, hideOff, showFallback, equityTag, anteBb, pass, passScaling, showFallbackToggle, onShowFallback } = auto.props;
  return <ClassTableView {...withAuto(props, { cmp, equity, impTarget, handBadge, hideOff, showFallback, equityTag, anteBb, pass, passScaling, showFallbackToggle, onShowFallback })} game={props.game ?? props.ctx.sol.game} sizeUnit={props.sizeUnit ?? auto.m.sizeUnit} />;
}

interface RowModel { pass: number | null; key: string; idx: number; label: string; short: string; status: string; prior: number | null; reach: number | null; strat: number[]; ev: (number | null)[]; best: number | null; loss: number | null; type: string; eq: number | null; eqr: number | null }

function ClassTableView(props: Props) {
  const { node, pinned, onPin, onExpand, evUnit, potBb, priors } = props;
  const parentHover = props.onHover;
  const onHover = useCallback((k: string | null) => { parentHover(k); setReadHover(k); }, [parentHover]);
  const { prefs, set } = usePrefs();
  const src = useReadSources();
  const [sortLocal, setSortLocal] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const sort = props.sort ?? sortLocal;
  const setSort = (x: { key: string; dir: 'asc' | 'desc' }) => (props.onSort ? props.onSort(x) : setSortLocal(x));
  const [showOff, setShowOff] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const [colsBtn, setColsBtn] = useState<HTMLSpanElement | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const hasEv = !!node.ev && props.offPath !== 'A';
  const evHidden = props.offPath === 'A' || props.offPath === 'C';
  const reach = props.reach && props.reach.length === node.rows.length ? props.reach : null;
  const total = reach ? node.rows.reduce((t, _, i) => t + (node.rowStatus[i] === 'on' ? Math.max(0, reach[i]) : 0), 0) : null;
  const metric = props.equity ?? null;
  const showEq = !!metric && props.view !== 'imp';
  const eqrVals = useMemo(() => {
    if (!metric || !node.ev || props.view === 'imp' || potBb == null) return null;
    return rowEqr(node.rows.map((_, i) => rowEv(node, i)), metric, committedHu(potBb, node.toCallBb, props.anteBb ?? 0), potBb);
  }, [metric, node, potBb, props.view, props.anteBb]);

  const xs = useIsXs();
  const allowed = (k: ColKey) => {
    if (k === 'ev' || k === 'best' || k === 'loss') return hasEv;
    if (k === 'equity') return showEq;
    if (k === 'eqr') return !!eqrVals && props.equityTag === 'model';
    if (k === 'type') return true;
    return true;
  };
  const chosen = (prefs.classTableCols?.filter((k): k is ColKey => (CLASS_TABLE_COLUMNS as readonly string[]).includes(k)) ?? defaultCols(props.view, xs));
  const cols = chosen.filter(allowed);

  const rows: RowModel[] = useMemo(() => node.rows.map((r, i) => {
    const f = rowEvFacts(node, i);
    const pw = props.pass && props.pass.length === node.rows.length ? props.pass[i] : null;
    return {
      pass: pw,
      key: r.key, idx: i, label: r.label, short: r.short, status: node.rowStatus[i],
      prior: priors && r.space === 'pre' ? priors[i] ?? null : null,
      reach: reach ? reach[i] * (pw != null && props.passScaling !== 'full' ? pw : 1) : null,
      strat: node.actions.map((_, a) => node.strategy[i]?.[a] ?? 0),
      ev: node.actions.map((_, a) => { const v = node.ev?.[i]?.[a]; return v == null || !Number.isFinite(v) || evHidden ? null : v; }),
      best: f.best, loss: evHidden ? null : f.mixLoss, type: rowType(node, i), eq: metric?.[i] ?? null, eqr: eqrVals?.[i] ?? null,
    };
  }), [node, priors, reach, metric, eqrVals, evHidden, props.pass, props.passScaling]);

  const sortVal = (r: RowModel, key: string): number | string => {
    if (key.startsWith('freq:')) return r.strat[node.actions.findIndex((a) => a.key === key.slice(5))] ?? 0;
    if (key.startsWith('ev:')) return r.ev[node.actions.findIndex((a) => a.key === key.slice(3))] ?? -Infinity;
    switch (key) {
      case 'class': return r.idx;
      case 'short': return r.short;
      case 'hands': return r.prior ?? -1;
      case 'reach': case 'combos': return r.reach ?? -1;
      case 'best': return r.best ?? -1;
      case 'loss': return r.loss ?? -1;
      case 'type': return r.type;
      case 'equity': return r.eq ?? -1;
      case 'eqr': return r.eqr ?? -1;
      default: return r.idx;
    }
  };
  const visibleRow = (r: RowModel) => r.status === 'on' || (r.status === 'fallback' && !!props.showFallback);
  const main = rows.filter(visibleRow);
  if (sort) {
    main.sort((a, b) => {
      const x = sortVal(a, sort.key), y = sortVal(b, sort.key);
      const c = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y;
      return (sort.dir === 'asc' ? c : -c) || a.idx - b.idx;
    });
  }
  const offRows = rows.filter((r) => r.status === 'off');
  const impossible = rows.filter((r) => r.status === 'impossible').length;
  const fallbackHidden = props.showFallback ? 0 : rows.filter((r) => r.status === 'fallback').length;
  const listed = [...main, ...(showOff && !props.hideOff ? offRows : [])];

  // Group by Top card / Top 2 (worker cardMatrix; lowball games only)
  const [groupLocal, setGroupLocal] = useState<ClassTableGroupBy>('class');
  const groupBy = props.groupBy ?? groupLocal;
  const setGroupBy = (g: ClassTableGroupBy) => (props.onGroupBy ? props.onGroupBy(g) : setGroupLocal(g));
  const groupable = !!props.game && LOWBALL_CARD_GAMES.includes(props.game) && node.rows[0]?.space === 'pre';
  const cm = useAsync(groupBy !== 'class' && groupable && props.game ? `cardMatrix:${props.game}` : null, () => src.worker({ t: 'cardMatrix', game: props.game as GameSlug }));
  const groups = useMemo(() => {
    const data = cm.data ?? cm.prev;
    if (groupBy === 'class' || !data || !props.game) return null;
    const on = node.rowStatus.map((st) => st === 'on');
    return cardGroups(props.game, data, node.rows.length, groupBy).map((g) => ({ g, ...groupMix(g, reach, node.strategy, on, node.actions.length) })).filter((x) => x.reach > 0);
  }, [cm.data, cm.prev, groupBy, props.game, node, reach]);

  const header = (key: string, label: ReactNode, align: 'left' | 'right' = 'right', title?: string) => {
    const active = sort?.key === key;
    return (
      <th key={key} scope="col" className={s.th} data-align={align} aria-sort={active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={s.sortBtn} title={title} onClick={() => setSort({ key, dir: active && sort?.dir === 'desc' ? 'asc' : 'desc' })}>
          {label}
          <span className={s.sortGlyph} aria-hidden>{active ? (sort?.dir === 'asc' ? '▲' : '▼') : ''}</span>
        </button>
      </th>
    );
  };

  const onKey = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    const tr = (e.target as HTMLElement).closest<HTMLElement>('tr[data-key]');
    const k = tr?.dataset.key;
    if (!k || e.altKey || e.ctrlKey || e.metaKey) return;
    const keys = listed.map((r) => r.key);
    const i = keys.indexOf(k);
    let next: string | null | undefined;
    switch (e.key) {
      case 'ArrowDown': next = keys[Math.min(keys.length - 1, i + 1)]; break;
      case 'ArrowUp': next = keys[Math.max(0, i - 1)]; break;
      case 'Home': next = keys[0]; break;
      case 'End': next = keys[keys.length - 1]; break;
      case 'Enter': case ' ': case 'l': case 'L': e.preventDefault(); onPin(pinned === k ? null : k); return;
      case 'e': case 'E': e.preventDefault(); onExpand(pinned ?? k); return;
      case 'Escape': if (pinned) { e.preventDefault(); onPin(null); } return;
      default: return;
    }
    if (e.shiftKey) return;
    e.preventDefault();
    if (next) {
      setFocusKey(next);
      bodyRef.current?.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(next)}"]`)?.focus();
    }
  };
  const tabKey = focusKey && listed.some((r) => r.key === focusKey) ? focusKey : (pinned && listed.some((r) => r.key === pinned) ? pinned : listed[0]?.key);

  const actionHead = (a: ActionView, kind: 'freq' | 'ev') => header(`${kind}:${a.key}`, <span className={s.actHead}><Swatch action={a} size={8} />{a.short}{kind === 'ev' ? ' EV' : ''}</span>, 'right', `${a.label} ${kind === 'ev' ? 'EV' : 'frequency'}`);

  const cell = (r: RowModel, k: ColKey): ReactNode[] => {
    const off = r.status !== 'on' && r.status !== 'fallback';
    switch (k) {
      case 'short': return [<td key={k} className={s.mono}>{r.short}</td>];
      case 'hands': return [<td key={k} className={s.num}>{r.prior == null ? '—' : fmtPct(r.prior)}</td>];
      case 'reach': return [<td key={k} className={s.num}>{r.reach == null ? '—' : fmtPct(r.reach, 2)}</td>];
      case 'combos': return [<td key={k} className={s.num}>{r.reach == null ? '—' : `≈ ${fmtCombos(r.reach)}`}</td>];
      case 'bar': return [<td key={k} className={s.barCell}>{off ? <span className={s.dash}>—</span> : <StratBar actions={node.actions} values={r.strat} height={12} highlight={props.actionFilter} ariaLabel={`${r.label} mix`} />}</td>];
      case 'freq': return node.actions.map((a, ai) => <td key={`f${a.key}`} className={s.num} data-zero={r.strat[ai] <= 0 ? '' : undefined}>{off ? '—' : fmtPctSmart(r.strat[ai])}</td>);
      case 'ev': return node.actions.map((a, ai) => (
        <td key={`e${a.key}`} className={s.num} data-best={r.best === ai ? '' : undefined} data-dim={props.offPath === 'B' ? '' : undefined}>
          {fmtEv(r.ev[ai], evUnit, potBb)}
        </td>
      ));
      case 'best': return [<td key={k} className={s.best}>{r.best == null || evHidden ? '—' : <><Swatch action={node.actions[r.best]} size={8} /> {node.actions[r.best].short}{!cols.includes('ev') ? <span className={s.bestEv} data-dim={props.offPath === 'B' ? '' : undefined}> {fmtEv(r.ev[r.best], evUnit, potBb)}</span> : null}</>}</td>];
      case 'loss': return [<td key={k} className={s.num} data-dim={props.offPath === 'B' ? '' : undefined}>{fmtLoss(r.loss, evUnit, potBb)}</td>];
      case 'type': return [<td key={k}><span className={s.type} data-type={r.type}>{r.type === 'pure' ? 'Pure' : r.type === 'indiff' ? '≈ Indifferent' : 'Mixed'}</span></td>];
      case 'equity': return [<td key={k} className={s.num}>{r.eq == null ? '—' : fmtPctSmart(r.eq)}</td>];
      case 'eqr': return [<td key={k} className={s.num}>{r.eqr == null ? '—' : r.eqr.toFixed(2)}</td>];
    }
  };
  const headFor = (k: ColKey): ReactNode[] => {
    switch (k) {
      case 'freq': return node.actions.map((a) => actionHead(a, 'freq'));
      case 'ev': return node.actions.map((a) => actionHead(a, 'ev'));
      case 'bar': return [<th key={k} scope="col" className={s.th} data-align="left">Strategy</th>];
      case 'hands': return [header(k, 'Hands', 'right', 'Prior: share of dealt hands in this class')];
      case 'reach': return [header(k, 'Reach', 'right', 'Share of dealt hands that reach this node')];
      case 'combos': return [header(k, 'Combos ≈', 'right', '≈ share × 2,598,960 (no card removal)')];
      case 'loss': return [header(k, 'Max loss', 'right', 'Max EV loss of the mix (≈ 0 at equilibrium)')];
      case 'equity': return [header(k, <>Equity {props.equityTag && <span className={s.tagInline}>{props.equityTag}</span>}</>, 'right', props.equityTag === 'research' ? researchText(null) : undefined)];
      case 'eqr': return [header(k, 'EQR', 'right', 'EQR = (EV + committed) / (equity · pot); model')];
      default: return [header(k, COL_LABEL[k], k === 'type' || k === 'best' || k === 'short' ? 'left' : 'right')];
    }
  };

  return (
    <div className={s.wrap} data-test="class-table">
      <div className={s.toolbar}>
        <span className={s.caption}>{VIEW_LABEL[props.view]} · {node.actor?.label ?? ''} {total != null ? `· reach ${fmtPct(total, 1)} of dealt` : ''}</span>
        {groupable && (
          <span className={s.seg} role="radiogroup" aria-label="Group by">
            {(['class', 'top', 'top2'] as const).map((g) => (
              <button key={g} type="button" role="radio" aria-checked={groupBy === g} className={s.segBtn} onClick={() => setGroupBy(g)}>
                {g === 'class' ? 'Class' : g === 'top' ? 'Top card' : 'Top 2'}
              </button>
            ))}
          </span>
        )}
        {!groupable && props.game && (
          <span className={s.seg} title="Group by top card needs a lowball game (2-7, A-5, Badeucy, Badacey) and pre-draw classes">
            <button type="button" className={s.segBtn} aria-disabled>Class</button>
          </span>
        )}
        <span ref={setColsBtn}>
          <Button size="sm" variant="ghost" icon="table" onClick={() => setColsOpen((o) => !o)}>Columns</Button>
        </span>
        <Popover anchor={colsBtn} open={colsOpen} onClose={() => setColsOpen(false)} placement="bottom">
          <ColumnChooser
            value={chosen}
            onChange={(v) => set({ classTableCols: v })}
            onReset={() => set({ classTableCols: null })}
            disabled={(k) => (allowed(k) ? null : k === 'equity' ? 'Enable the Equity view' : k === 'eqr' ? 'Needs card-model equity and EV' : 'No per-class EV here')}
          />
        </Popover>
      </div>

      {groups ? (
        <div className={s.scroller}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col" className={s.th} data-align="left">{groupBy === 'top' ? 'Top card' : 'Top 2'}</th>
                <th scope="col" className={s.th}>Reach</th>
                <th scope="col" className={s.th} data-align="left">Strategy</th>
                {node.actions.map((a) => <th key={a.key} scope="col" className={s.th}><span className={s.actHead}><Swatch action={a} size={8} />{a.short}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {groups.map(({ g, mix, reach: gr }) => (
                <tr key={g.key} className={s.tr}>
                  <th scope="row" className={s.classCell}>{g.label}</th>
                  <td className={s.num}>{fmtPct(gr, 2)}</td>
                  <td className={s.barCell}><StratBar actions={node.actions} values={mix} height={12} ariaLabel={`${g.label} mix`} /></td>
                  {mix.map((p, ai) => <td key={ai} className={s.num}>{fmtPctSmart(p)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={s.footNote}>Derived from class-level strategy: hands inside a class do not differ. <EstimateTag kind="approx" detail="Composition from the hand tables (worker cardMatrix)" /></p>
        </div>
      ) : groupBy !== 'class' && groupable ? (
        <p className={s.footNote} role="status">{cm.status === 'error' ? `Card composition is not available yet (${cm.error ?? 'worker'}).` : 'Reading hand composition…'}</p>
      ) : null}

      {!groups && (
        <ScrollShadow>
          <table className={s.table} aria-label="Class table">
            <thead>
              <tr>
                {header('class', 'Class', 'left')}
                {cols.flatMap(headFor)}
              </tr>
            </thead>
            <tbody ref={bodyRef} data-roving="" onKeyDown={onKey} onMouseLeave={() => onHover(null)}>
              {listed.map((r) => (
                <tr
                  key={r.key}
                  data-key={r.key}
                  data-test={`row-${r.key}`}
                  className={s.tr}
                  data-status={r.status}
                  data-filtered={r.pass === 0 && r.status === 'on' ? '' : undefined}
                  data-pinned={pinned === r.key ? '' : undefined}
                  data-hovered={props.hovered === r.key ? '' : undefined}
                  tabIndex={tabKey === r.key ? 0 : -1}
                  aria-selected={pinned === r.key}
                  onMouseEnter={() => onHover(r.key)}
                  onFocus={() => { setFocusKey(r.key); onHover(r.key); }}
                  onClick={() => onPin(pinned === r.key ? null : r.key)}
                  onDoubleClick={() => onExpand(r.key)}
                >
                  <th scope="row" className={s.classCell}>
                    {pinned === r.key && <Icon name="pin" size={16} className={s.pinIcon} />}
                    <span className={s.label} title={xs ? r.label : undefined}>{xs ? r.short : r.label}</span>
                    {r.status === 'fallback' && <span className={s.fb} title="Uniform fallback: this class never visited this node in training; not solver output.">fallback</span>}
                    {props.handBadge?.rowKey === r.key && <span className={s.hand}>{props.handBadge.cards.join(' ')}</span>}
                  </th>
                  {cols.flatMap((k) => cell(r, k))}
                </tr>
              ))}
              {offRows.length > 0 && !props.hideOff && (
                <tr className={s.groupRow}>
                  <td colSpan={99}>
                    <button type="button" className={s.groupBtn} aria-expanded={showOff} onClick={() => setShowOff((v) => !v)}>
                      <Icon name={showOff ? 'chevron-up' : 'chevron-down'} size={16} />
                      {showOff ? 'Hide rows not in range' : `Not in range here (${offRows.length})`}
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </ScrollShadow>
      )}
      <footer className={s.foot}>
        {!groups && cols.includes('equity') && props.equityTag === 'research' && <span data-test="research-note">Equity <EstimateTag kind="research" detail={researchText(null)} /></span>}
        {impossible > 0 && <span data-test="impossible-footer">{impossible} impossible class{impossible === 1 ? '' : 'es'} hidden (weight 0)</span>}
        {fallbackHidden > 0 && <span>{fallbackHidden} uniform-fallback row{fallbackHidden === 1 ? '' : 's'} hidden</span>}
        {props.showFallbackToggle && props.onShowFallback && (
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
        {props.hideOff && offRows.length > 0 && <span>{offRows.length} not-in-range row{offRows.length === 1 ? '' : 's'} hidden</span>}
        {props.offPath === 'B' && hasEv && <span className={s.offB}>off-path EV (vs raw profile, not an equilibrium value)</span>}
        {props.pass && <span data-test="table-filtered">Filters on: {rows.filter((r) => r.status === 'on' && r.pass === 0).length} rows dimmed{props.passScaling !== 'full' ? ' · reach shows the passing share' : ''}</span>}
      </footer>
    </div>
  );
}

/** Horizontal scroller with edge fades that show when more columns sit off-screen. */
function ScrollShadow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const upd = () => setFade(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(upd) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => { el.removeEventListener('scroll', upd); ro?.disconnect(); };
  }, []);
  return (
    <div className={s.scrollWrap} data-fade-r={fade ? '' : undefined} title={fade ? 'Scroll for more columns' : undefined}>
      <div ref={ref} className={s.scroller}>{children}</div>
    </div>
  );
}

function ColumnChooser({ value, onChange, onReset, disabled }: { value: ColKey[]; onChange(v: ColKey[]): void; onReset(): void; disabled(k: ColKey): string | null }) {
  const all: ColKey[] = [...value, ...CLASS_TABLE_COLUMNS.filter((k) => !value.includes(k))];
  const move = (k: ColKey, d: -1 | 1) => {
    const cur = [...value];
    const i = cur.indexOf(k);
    const j = i + d;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    onChange(cur);
  };
  return (
    <div className={s.chooser} role="group" aria-label="Columns">
      <div className={s.chooserHead}>Columns</div>
      {all.map((k) => {
        const on = value.includes(k);
        const why = disabled(k);
        return (
          <div key={k} className={s.chooserRow} title={why ?? undefined}>
            <label className={s.chk}>
              <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])} />
              <span data-dim={why ? '' : undefined}>{COL_LABEL[k]}</span>
            </label>
            <span className={s.moves}>
              <button type="button" aria-label={`Move ${COL_LABEL[k]} up`} disabled={!on} onClick={() => move(k, -1)}><Icon name="chevron-up" size={16} /></button>
              <button type="button" aria-label={`Move ${COL_LABEL[k]} down`} disabled={!on} onClick={() => move(k, 1)}><Icon name="chevron-down" size={16} /></button>
            </span>
          </div>
        );
      })}
      <div className={s.chooserFoot}><Button size="sm" variant="ghost" onClick={onReset}>Reset</Button></div>
    </div>
  );
}
