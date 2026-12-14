// Composition tab (`3`, URL `tab=breakdown`; SPEC §2.3.9; WP3). Range profile on top (rows in strength order, bar width
// ∝ reach, stacked by action; Filled | By reach; Strategy | EV | Equity), then per action: Share of range, Takes action %
// and Share of action, with a "what this action is made of" strip in the action colour. Shift-click selects several
// actions (Share of action then refers to their union). Snow / Break at draw nodes with a made / draw split.
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { RowInfo, StudyCtx } from '@contracts';
import { Segmented } from '@ds';
import { EstimateTag, researchText } from '@kit/honest';
import { StrengthProfile } from '../StrengthProfile/index.tsx';
import { argmaxAction, breakdownOf, fmtPct, fmtPctSmart, representedUnion, REASON_EQ, REASON_EV, rowEv } from '../read/lib/model.ts';
import { useReadModel } from '../read/lib/useReadModel.ts';
import { usePublishStudyCtx } from '../read/lib/studyCtx.ts';
import { useFills } from '../read/ui/fills.ts';
import { Swatch } from '../read/ui/StratBar.tsx';
import s from './BreakdownTab.module.css';

export interface BreakdownTabProps {
  ctx: StudyCtx;
  /** Selected actions (defaults to `a=` or the most frequent action). */
  selected?: string[];
  onSelect?(keys: string[]): void;
}

/** Label positions under the range profile: one per bar (same x mapping as StrengthProfile: bar width ∝ reach). */
export function profileLabels(rows: readonly RowInfo[], reach: ArrayLike<number>): { key: string; text: string; label: string; x0: number; w: number }[] {
  let total = 0;
  for (let i = 0; i < rows.length; i++) total += Math.max(0, Number(reach[i]) || 0);
  const out: { key: string; text: string; label: string; x0: number; w: number }[] = [];
  let x = 0;
  for (let i = 0; i < rows.length; i++) {
    const w = total > 0 ? Math.max(0, Number(reach[i]) || 0) / total : 0;
    if (w <= 0) continue;
    out.push({ key: rows[i].key, text: rows[i].short || rows[i].label, label: rows[i].label, x0: x, w });
    x += w;
  }
  return out;
}

/** Class codes under the profile bars: shown where the bar is wide enough, the rest on hover (bar / label title). */
function ProfileLabels({ rows, reach, pinned }: { rows: readonly RowInfo[]; reach: ArrayLike<number>; pinned: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const labels = useMemo(() => profileLabels(rows, reach), [rows, reach]);
  return (
    <div className={s.pLabels} aria-hidden data-test="profile-labels">
      <div className={s.pTrack} ref={ref}>
        {width > 0 && labels.map((l) => (l.w * width >= l.text.length * 6.5 + 6 ? (
          <span key={l.key} className={s.pLabel} data-pinned={pinned === l.key ? '' : undefined} style={{ left: `${l.x0 * 100}%`, width: `${l.w * 100}%` }} title={l.label}>{l.text}</span>
        ) : null))}
      </div>
    </div>
  );
}

/** `3` pressed again on the Composition tab: the next action (display order) as the single selection. */
export function nextBreakdownAction(ctx: StudyCtx, dir: 1 | -1 = 1): string | null {
  const acts = ctx.node.actions;
  if (!acts.length) return null;
  const cur = ctx.q.actionFilter?.[0];
  const i = cur ? acts.findIndex((a) => a.key === cur) : -1;
  return acts[(i + dir + acts.length) % acts.length].key;
}

export function BreakdownTab({ ctx, selected: selIn, onSelect }: BreakdownTabProps) {
  usePublishStudyCtx(ctx);
  const m = useReadModel(ctx, { needCardModel: true, needResearch: true });
  const node = ctx.node;
  const off = ctx.info.offPath;
  const fills = useFills(node.actions);
  const [mode, setMode] = useState<'filled' | 'reach'>('filled');
  const [metric, setMetric] = useState<'s' | 'ev' | 'eq'>('s');
  const bd = useMemo(() => breakdownOf(node, m.reach), [node, m.reach]);
  const sel = (selIn ?? ctx.q.actionFilter ?? []).filter((k) => node.actions.some((a) => a.key === k));
  const selKeys = sel.length ? sel : node.actions.length ? [node.actions[argmaxAction(m.mix)].key] : [];
  const selIdx = selKeys.map((k) => node.actions.findIndex((a) => a.key === k)).filter((i) => i >= 0);
  const setSel = (keys: string[]) => (onSelect ? onSelect(keys) : ctx.setQuery({ actionFilter: keys.length ? keys : undefined }));
  const union = representedUnion(node, m.reach, selIdx);
  // §5.3: no EV metric at A / C nodes; B nodes show the raw-profile EV with the off-path tag.
  const evOk = !!node.ev && off !== 'A' && off !== 'C';
  const eqOk = !!m.equity;
  const evVals = useMemo(() => (evOk ? node.rows.map((_, i) => rowEv(node, i)) : null), [node, evOk]);
  const reach = useMemo(() => m.reach ?? Float64Array.from(node.rows, (_, i) => (node.rowStatus[i] === 'on' ? 1 : 0)), [m.reach, node]);
  const onReach = useMemo(() => Float64Array.from(reach, (r, i) => (node.rowStatus[i] === 'on' ? r : 0)), [reach, node]);
  const unionMix = selIdx.reduce((t, a) => t + (m.mix[a] ?? 0), 0);

  const pickAction = (e: MouseEvent, key: string) => {
    if (e.shiftKey) setSel(selKeys.includes(key) ? selKeys.filter((k) => k !== key) : [...selKeys, key]);
    else setSel([key]);
  };
  const rows = node.rows.map((r, i) => ({ r, i })).filter(({ i }) => node.rowStatus[i] === 'on' && bd.rangePct[i] > 0);
  // each class segment takes the colour of the selected action it contributes most to (one selection: that action's colour)
  const strip = rows.map(({ r, i }) => {
    let best = selIdx[0] ?? 0;
    for (const a of selIdx) if ((node.strategy[i]?.[a] ?? 0) > (node.strategy[i]?.[best] ?? 0)) best = a;
    return { r, i, v: union[i] ?? 0, a: best };
  }).filter((x) => x.v > 0.0005);

  return (
    <div className={s.wrap} data-test="composition-tab">
      <section className={s.sec}>
        <div className={s.secHead}>
          <h3 className={s.h}>Range profile</h3>
          <Segmented size="sm" ariaLabel="Bar height" value={mode} onChange={(v) => setMode(v as 'filled' | 'reach')} options={[{ value: 'filled', label: 'Filled' }, { value: 'reach', label: 'By reach' }]} />
          <Segmented
            size="sm"
            ariaLabel="Profile metric"
            value={metric}
            onChange={(v) => setMetric(v as 's' | 'ev' | 'eq')}
            options={[
              { value: 's', label: 'Strategy' },
              { value: 'ev', label: 'EV', disabled: !evOk, reason: node.ev ? 'No equilibrium EV at this off-path node' : REASON_EV },
              { value: 'eq', label: 'Equity', disabled: !eqOk, reason: REASON_EQ },
            ]}
          />
          {metric === 'ev' && evOk && off === 'B' && <span className={s.offTag}>off-path EV (vs raw profile, not an equilibrium value)</span>}
          {metric === 'eq' && m.equity && (m.equity.tag === 'research'
            ? <EstimateTag kind="research" detail={researchText((m.research.data ?? m.research.prev)?.samples)} />
            : <EstimateTag kind="model" />)}
        </div>
        <StrengthProfile
          rows={node.rows}
          reach={onReach}
          equity={metric === 'ev' ? evVals : metric === 'eq' ? m.equity?.values ?? null : null}
          stack={{ strategy: node.strategy, actions: node.actions }}
          mode={mode}
          metric={metric}
          pinned={ctx.q.pinnedRow ?? null}
          onPin={(k) => ctx.setQuery({ pinnedRow: k === ctx.q.pinnedRow ? undefined : k })}
          evSuffix="bb"
          ariaLabel="Range profile by action"
          belowPlot={<ProfileLabels rows={node.rows} reach={onReach} pinned={ctx.q.pinnedRow ?? null} />}
        />
        <div className={s.legend}>
          {node.actions.map((a, ai) => <span key={a.key}><Swatch action={a} size={10} /> {a.label} <b>{fmtPctSmart(m.mix[ai] ?? 0)}</b></span>)}
        </div>
      </section>

      <section className={s.sec}>
        <div className={s.secHead}>
          <h3 className={s.h}>Actions</h3>
          <span className={s.hint}>Click selects · Shift-click adds</span>
        </div>
        <ul className={s.actions} role="listbox" aria-multiselectable="true" aria-label="Actions">
          {node.actions.map((a, ai) => (
            <li
              key={a.key}
              role="option"
              aria-selected={selKeys.includes(a.key)}
              tabIndex={0}
              className={s.act}
              onClick={(e) => pickAction(e, a.key)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (e.shiftKey) setSel(selKeys.includes(a.key) ? selKeys.filter((k) => k !== a.key) : [...selKeys, a.key]); else setSel([a.key]); } }}
              data-test={`comp-action-${a.key}`}
            >
              <Swatch action={a} size={12} />
              <span className={s.actLabel}>{a.label}</span>
              <span className={s.actPct}>{fmtPctSmart(m.mix[ai] ?? 0)}</span>
              <span className={s.actBar}><span style={{ width: `${(m.mix[ai] ?? 0) * 100}%`, background: fills[ai].color }} /></span>
            </li>
          ))}
        </ul>
        {m.snowBreak && (
          <p className={s.snow} data-test="snow-break">
            <span>Snow <b>{fmtPct(m.snowBreak.snow, 1)}</b> <span className={s.hint}>(pat with a draw hand)</span></span>
            <span>Break <b>{fmtPct(m.snowBreak.brk, 1)}</b> <span className={s.hint}>(draw from a made hand)</span></span>
          </p>
        )}
      </section>

      <section className={s.sec}>
        <div className={s.secHead}>
          <h3 className={s.h}>What {selIdx.length > 1 ? 'these actions are' : 'this action is'} made of</h3>
          <span className={s.hint}>{selIdx.map((a) => node.actions[a].label).join(' + ')} · {fmtPct(unionMix, 1)} of the range</span>
        </div>
        <div className={s.strip} role="img" aria-label={strip.map((x) => `${x.r.label} ${fmtPctSmart(x.v)}`).join(', ')}>
          {strip.map((x) => (
            <span key={x.r.key} className={s.seg} data-action={node.actions[x.a]?.key} style={{ flexGrow: x.v, background: fills[x.a]?.color, color: fills[x.a]?.ink }} title={`${x.r.label} · ${fmtPctSmart(x.v)} of ${selIdx.length > 1 ? 'these actions' : 'this action'}${selIdx.length > 1 ? ` (mostly ${node.actions[x.a]?.label})` : ''}`}>
              {x.v >= 0.06 && <span className={s.segLabel}>{x.r.short || x.r.label}</span>}
            </span>
          ))}
          {strip.length === 0 && <span className={s.hint}>No hands take {selIdx.length > 1 ? 'these actions' : 'this action'} here.</span>}
        </div>
        <div className={s.scroll}>
          <table className={s.table} data-test="composition-table">
            <thead>
              <tr>
                <th scope="col">{node.rows[0]?.space === 'post' ? 'Tier' : 'Class'}</th>
                <th scope="col">Share of range</th>
                {selIdx.map((a) => <th key={a} scope="col"><span className={s.colHead}><Swatch action={node.actions[a]} size={8} /> Takes {node.actions[a].short} %</span></th>)}
                <th scope="col">Share of action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ r, i }) => (
                <tr key={r.key} data-pinned={ctx.q.pinnedRow === r.key ? '' : undefined} onClick={() => ctx.setQuery({ pinnedRow: r.key === ctx.q.pinnedRow ? undefined : r.key })}>
                  <th scope="row">{r.label} <span className={s.dim}>{r.short}</span></th>
                  <td>{fmtPctSmart(bd.rangePct[i])}</td>
                  {selIdx.map((a) => <td key={a}>{fmtPctSmart(bd.performed[i]?.[a] ?? 0)}</td>)}
                  <td>
                    <span className={s.share}><span style={{ width: `${Math.min(100, (union[i] ?? 0) * 100)}%` }} /></span>
                    {fmtPctSmart(union[i] ?? 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
