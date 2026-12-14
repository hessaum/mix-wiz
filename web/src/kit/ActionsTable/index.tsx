// Actions table (SPEC §2.3.6; WP3). Reach-weighted frequency and EV per action (or per action group), the node EV,
// Snow / Break at draw nodes and the whole-range mix bar. Clicking a row toggles the action filter (`a=`; Shift-click
// adds), ▸ opens the action in Composition. Grouping All → Grouped → Simple → Graph (`S`); size units `Space`
// (bb ↔ % pot; FL bb ↔ small bets), EV units `Shift+Space`.
//
// With Study filters set (`f=`, read from the published StudyCtx), a "Filtered mix" bar shows the mix of the passing
// rows under the whole-range mix.
import { useMemo, type MouseEvent } from 'react';
import type { ActionsTableProps, Grouping, StudyCtx } from '@contracts';
import { Icon, Kbd } from '@ds';
import {
  actionEvOf, actionText, fmtEv, fmtPct, fmtPctSmart, GROUPING_LABEL, GROUPING_ORDER, groupActions, mixOf, nodeEvOf, reachTotal, snowBreakOf,
  unweightedAggregate, UNWEIGHTED_TEXT,
} from '../read/lib/model.ts';
import { EstimateTag } from '@kit/honest';
import { parseFilter } from '../read/lib/filters.ts';
import { useStudyCtxFor } from '../read/lib/studyCtx.ts';
import { usePassing } from '../read/lib/usePassing.ts';
import { StratBar } from '../read/ui/StratBar.tsx';
import { useFills } from '../read/ui/fills.ts';
import { actionSubText, PRUNED_LEGEND, PRUNED_TITLE } from './model.ts';
import s from './ActionsTable.module.css';

export interface ActionsTableExtraProps {
  onGrouping?(g: Grouping): void;
  onSizeUnit?(u: 'bb' | 'pot' | 'sb'): void;
  onEvUnit?(u: 'bb' | 'pot'): void;
  /** FL (TD): size units are bb ↔ small bets, never % pot. */
  fixedLimit?: boolean;
  compact?: boolean;
  /** Study context for the filtered mix (else the published one for this node). */
  ctx?: StudyCtx;
}
type Props = ActionsTableProps & ActionsTableExtraProps;

export function ActionsTable(props: Props) {
  const { node, reach, grouping, sizeUnit, evUnit, filter = [], offPath, derived } = props;
  const fills = useFills(node.actions);
  const ctx = useStudyCtxFor(node, props.ctx);
  const rawFilter = ctx?.q.filter;
  const f = useMemo(() => parseFilter(rawFilter), [rawFilter]);
  const passing = usePassing(node, reach, f, ctx?.sol.game ?? 'deuce');
  const mix = mixOf(node, reach);
  const aev = actionEvOf(node, reach);
  const unweighted = unweightedAggregate(node, reach);
  const nev = unweighted ? null : derived?.nodeEv ?? nodeEvOf(node, reach);
  const sb = derived?.snow != null && derived?.brk != null ? { snow: derived.snow, brk: derived.brk } : snowBreakOf(node, reach);
  const total = reachTotal(node, reach);
  const groups = groupActions(node.actions, grouping);
  const evHidden = offPath === 'A' || offPath === 'C';
  const dimEv = offPath === 'B';
  const hasEv = !!node.ev;
  const pot = node.potBb;
  const actor = node.actor?.label ?? '';
  const anyPruned = node.actions.some((a) => a.child.state === 'pruned');

  const groupFreq = (members: number[]) => members.reduce((t, i) => t + (mix[i] ?? 0), 0);
  const groupEv = (members: number[]): number | null => {
    let num = 0, den = 0;
    for (const i of members) {
      const e = aev[i];
      if (e == null) continue;
      num += (mix[i] ?? 0) * e;
      den += mix[i] ?? 0;
    }
    return den > 0 ? num / den : members.length === 1 ? aev[members[0]] : null;
  };
  const keysOf = (members: number[]) => members.map((i) => node.actions[i].key);
  const isOnFilter = (members: number[]) => keysOf(members).every((k) => filter.includes(k));

  const toggle = (members: number[], e: MouseEvent) => {
    const ks = keysOf(members);
    const on = isOnFilter(members);
    if (e.shiftKey) props.onFilter(on ? filter.filter((k) => !ks.includes(k)) : [...new Set([...filter, ...ks])]);
    else props.onFilter(on && filter.length === ks.length ? [] : ks);
  };

  const units = props.fixedLimit ? (['bb', 'sb'] as const) : (['bb', 'pot'] as const);
  const maxFreq = Math.max(0.0001, ...groups.map((g) => groupFreq(g.members)));
  const evAbsMax = Math.max(0.0001, ...groups.map((g) => Math.abs(groupEv(g.members) ?? 0)));

  if (!node.actions.length) {
    return <div className={s.wrap} data-test="actions-table"><p className={s.empty}>No decision at this node.</p></div>;
  }

  return (
    <section className={s.wrap} data-test="actions-table" aria-label="Actions">
      <header className={s.head}>
        <span className={s.title}>Actions</span>
        <span className={s.ctx}>
          {actor && <>{actor} to {node.kind === 'draw' ? 'draw' : 'act'}</>}
          {pot != null && <> · pot {pot.toFixed(1)}</>}
          {total != null && !unweighted && <> · reach {fmtPct(total, 1)} of dealt</>}
          {unweighted && <span data-test="unweighted"> · unweighted class average <EstimateTag kind="est" detail={UNWEIGHTED_TEXT} /></span>}
        </span>
        <span className={s.controls}>
          {props.onGrouping && (
            <span className={s.seg} role="radiogroup" aria-label="Action grouping">
              {GROUPING_ORDER.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={grouping === g} className={s.segBtn} onClick={() => props.onGrouping?.(g)}>{GROUPING_LABEL[g]}</button>
              ))}
              <Kbd keys={['S']} />
            </span>
          )}
          {props.onSizeUnit && (
            <span className={s.seg} role="radiogroup" aria-label="Size units">
              {units.map((u) => (
                <button key={u} type="button" role="radio" aria-checked={sizeUnit === u} className={s.segBtn} onClick={() => props.onSizeUnit?.(u)}>{u === 'pot' ? '%pot' : u === 'sb' ? 'SB' : 'bb'}</button>
              ))}
              <Kbd keys={['Space']} />
            </span>
          )}
        </span>
      </header>

      {grouping === 'graph' ? (
        <ul className={s.graph} aria-label="Actions chart">
          {groups.map((g) => {
            const f = groupFreq(g.members);
            const ev = groupEv(g.members);
            const i0 = g.members[0];
            const a = node.actions[i0];
            const pruned = a.child.state === 'pruned';
            return (
              <li key={g.key} className={s.gRow} data-active={isOnFilter(g.members) ? '' : undefined}>
                <button type="button" className={s.gLabel} onClick={(e) => toggle(g.members, e)} aria-pressed={isOnFilter(g.members)}>
                  {pruned && <span className={s.pruned} title={PRUNED_TITLE} aria-label="line continues, not exported">⌀</span>}{g.members.length === 1 ? actionText(a, sizeUnit) : g.label}
                </button>
                <span className={s.gBars}>
                  <span className={s.gTrack}>
                    <span className={s.gBar} style={{ width: `${(f / maxFreq) * 100}%`, background: fills[i0].color }} />
                    <span className={s.gVal}>{fmtPctSmart(f)}</span>
                  </span>
                  {hasEv && (
                    <span className={s.gTrack} data-ev="">
                      <span className={s.gEvBar} data-neg={ev != null && ev < 0 ? '' : undefined} style={{ width: `${(Math.abs(ev ?? 0) / evAbsMax) * 100}%` }} />
                      <span className={s.gVal} data-dim={dimEv ? '' : undefined}>{evHidden ? '—' : `EV ${fmtEv(ev, evUnit, pot)}`}</span>
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <table className={s.table}>
          <tbody>
            {groups.map((g) => {
              const f = groupFreq(g.members);
              const ev = groupEv(g.members);
              const i0 = g.members[0];
              const a = node.actions[i0];
              const pruned = g.members.every((i) => node.actions[i].child.state === 'pruned');
              const active = isOnFilter(g.members);
              const sub = g.members.length === 1 ? actionSubText(a, sizeUnit) : null;
              return (
                <tr key={g.key} className={s.row} data-active={active ? '' : undefined} data-zero={f <= 0 ? '' : undefined} data-test={`action-${g.key}`}>
                  <td className={s.cellMain}>
                    <button type="button" className={s.rowBtn} aria-pressed={active} onClick={(e) => toggle(g.members, e)} title="Click: filter this action · Shift-click: add to the filter">
                      <span className={s.sw} style={{ background: fills[i0].color }} aria-hidden />
                      {pruned && <span className={s.pruned} title={PRUNED_TITLE}>⌀<span className={s.srOnly}> (line continues, not exported)</span></span>}
                      <span className={s.lab}>{g.members.length === 1 ? actionText(a, sizeUnit) : g.label}</span>
                      {sub && <span className={s.sub} title="Bet size in % of the pot">{sub}</span>}
                    </button>
                  </td>
                  <td className={s.freq}>{fmtPctSmart(f)}</td>
                  <td className={s.mini}><span className={s.miniBar} style={{ width: `${Math.min(100, f * 100)}%`, background: fills[i0].color }} /></td>
                  {hasEv && (
                    <td className={s.ev} data-dim={dimEv ? '' : undefined}>
                      {f <= 0 && ev == null ? <span className={s.note}>(not played)</span> : evHidden ? '—' : <>EV {fmtEv(ev, evUnit, pot)}{evUnit === 'bb' ? ' bb' : ' pot'}</>}
                    </td>
                  )}
                  {!hasEv && f <= 0 && <td className={s.ev}><span className={s.note}>(not played)</span></td>}
                  <td className={s.go}>
                    <button type="button" className={s.goBtn} aria-label={`Open ${g.label} in Composition`} onClick={() => props.onBreakdown(a.key)}>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <footer className={s.foot}>
        <StratBar actions={node.actions} values={mix} height={14} labels highlight={filter} ariaLabel="Whole-range mix" />
        {passing.active && (
          <div className={s.filtered} data-test="filtered-mix">
            <span className={s.filteredHead}>Filtered mix · {fmtPct(passing.passing)} of range passes</span>
            {passing.mix ? <StratBar actions={node.actions} values={passing.mix} height={10} labels ariaLabel="Mix of the rows passing the filters" /> : <span className={s.note}>No row passes the filters.</span>}
          </div>
        )}
        <span className={s.footText}>
          {hasEv && !unweighted && <span data-dim={dimEv ? '' : undefined}>Node EV ({actor}): <b>{evHidden ? '—' : `${fmtEv(nev, evUnit, pot)} ${evUnit === 'bb' ? 'bb' : 'pot'}`}</b></span>}
          {hasEv && unweighted && <span title={UNWEIGHTED_TEXT}>Node EV: — (needs class priors)</span>}
          {sb && <span title="Snow: draw or trash classes standing pat · Break: made classes drawing">Snow {fmtPct(sb.snow)} · Break {fmtPct(sb.brk)}</span>}
          {dimEv && <span className={s.offTag}>off-path EV (vs raw profile, not an equilibrium value)</span>}
          {node.forced && <span className={s.note}>Forced: {node.actions[0]?.label} (late draws pat-only)</span>}
          {anyPruned && <span className={s.pruneLegend} data-test="pruned-legend" title={PRUNED_TITLE}><span className={s.pruned} aria-hidden>⌀</span> {PRUNED_LEGEND}</span>}
        </span>
      </footer>
    </section>
  );
}
