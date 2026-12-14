// Inline-SVG / CSS charts of the reports (no chart library): a labelled stacked-bar chart (one bar per row, keyboard
// selectable) and small-multiple line charts (depth sweep). Owner: WP7.
import { useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { GroupSwatch, MixBar, type MixSegment } from './MixBar.tsx';
import type { ActionGroup } from './lib/actions.ts';
import { tickPlan, type XGroup } from './lib/ticks.ts';

export type { XGroup };
import s from './Report.module.css';

export interface BarDatum { key: string; label: string; segments: MixSegment[]; value?: string; dim?: boolean }

/** One stacked bar per row; click / Enter selects; ↑ / ↓ move between bars. */
export function BarChart({ data, selected, onSelect, legend, ariaLabel }: { data: readonly BarDatum[]; selected?: string | null; onSelect?(key: string): void; legend?: readonly ActionGroup[]; ariaLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button[data-bar]') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === 'ArrowDown' ? Math.min(btns.length - 1, i + 1) : Math.max(0, i - 1);
    btns[j]?.focus();
  }, []);
  return (
    <div className={s.section}>
      {legend && legend.length > 0 && <Legend groups={legend} />}
      <div ref={ref} className={s.barChart} role="list" aria-label={ariaLabel} onKeyDown={onKey} data-roving="">
        {data.map((d, i) => (
          <button
            key={d.key}
            type="button"
            role="listitem"
            data-bar=""
            className={s.barRow}
            data-selected={selected === d.key ? '' : undefined}
            tabIndex={selected === d.key || (selected == null && i === 0) ? 0 : -1}
            onClick={() => onSelect?.(d.key)}
            aria-pressed={selected === d.key}
          >
            <span className={s.barLabel} title={d.label}>{d.label}</span>
            <MixBar segments={d.segments} height={18} dim={d.dim} />
            <span className={s.barValue}>{d.value ?? ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Legend({ groups }: { groups: readonly ActionGroup[] }) {
  return (
    <div className={s.legend} aria-label="Legend">
      {groups.map((g) => <GroupSwatch key={g.key} group={g} />)}
    </div>
  );
}

export interface LineSeries { key: string; label: string; color: string; points: (number | null)[]; dashed?: boolean }

/**
 * A compact line chart over categorical x (e.g. depths); y in [0, 1] unless `domain` is given. Missing points break
 * the line. `marks` flags x positions (e.g. post-draw modeled depths) with a dot under the axis. `xTicks` are the short
 * axis labels (default `xLabels`, which stay the point tooltips); `xGroups` adds a second axis row naming each run of
 * points (e.g. Cash / MTT) with a divider between runs. Tick labels are thinned so they never overlap.
 */
export function MiniLines({ xLabels, xTicks, xGroups, series, domain = [0, 1], height = 96, marks, format = (v) => `${Math.round(v * 100)}%`, ariaLabel }: {
  xLabels: readonly string[]; xTicks?: readonly string[]; xGroups?: readonly XGroup[]; series: readonly LineSeries[]; domain?: [number, number]; height?: number; marks?: readonly boolean[]; format?(v: number): string; ariaLabel: string;
}) {
  const W = 240;
  const grouped = !!xGroups && xGroups.length > 1;
  const padB = grouped ? 30 : 18;
  const H = height + (padB - 18);
  const padL = 26;
  const padR = 8;
  const padT = 6;
  const n = Math.max(1, xLabels.length);
  const x = (i: number) => padL + (n === 1 ? (W - padL - padR) / 2 : (i * (W - padL - padR)) / (n - 1));
  const y = (v: number) => padT + (1 - (v - domain[0]) / (domain[1] - domain[0] || 1)) * (H - padT - padB);
  const ticks = [domain[0], (domain[0] + domain[1]) / 2, domain[1]];
  const tickText = xTicks ?? xLabels;
  const show = tickPlan(tickText, grouped ? xGroups : undefined, W - padL - padR);
  const axisY = H - padB;
  return (
    <svg className={s.svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
      {ticks.map((t) => (
        <g key={t}>
          <line className={s.grid} x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} />
          <text className={s.tick} x={padL - 4} y={y(t) + 3} textAnchor="end">{format(t)}</text>
        </g>
      ))}
      <line className={s.axis} x1={padL} x2={W - padR} y1={axisY} y2={axisY} />
      {tickText.map((l, i) => show[i] && (
        <text key={`${l}-${i}`} className={s.tick} x={x(i)} y={axisY + 13} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}
          dx={i === 0 && n > 1 ? -3 : i === n - 1 && n > 1 ? 3 : 0}>{l}</text>
      ))}
      {grouped && xGroups.map((g, gi) => (
        <g key={`g${gi}`}>
          {gi > 0 && <line className={s.axis} x1={(x(g.from) + x(g.from - 1)) / 2} x2={(x(g.from) + x(g.from - 1)) / 2} y1={axisY - 4} y2={H - 2} />}
          <text className={s.tickGroup} x={(x(g.from) + x(g.to)) / 2} y={H - 3} textAnchor="middle">{g.label}</text>
        </g>
      ))}
      {marks?.map((m, i) => m && <circle key={`m${i}`} className={s.badgeMark} cx={x(i)} cy={axisY + 3} r={1.6} />)}
      {series.map((se) => {
        const segs: string[] = [];
        let d = '';
        se.points.forEach((p, i) => {
          if (p == null || !Number.isFinite(p)) { if (d) segs.push(d); d = ''; return; }
          d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(p).toFixed(1)}`;
        });
        if (d) segs.push(d);
        return (
          <g key={se.key}>
            {segs.map((p, i) => <path key={i} d={p} fill="none" stroke={se.color} strokeWidth={1.8} strokeDasharray={se.dashed ? '4 3' : undefined} strokeLinejoin="round" />)}
            {se.points.map((p, i) => p != null && Number.isFinite(p) ? <circle key={i} cx={x(i)} cy={y(p)} r={2.2} fill={se.color}><title>{`${se.label} · ${xLabels[i]}: ${format(p)}`}</title></circle> : null)}
          </g>
        );
      })}
    </svg>
  );
}

/** Definition list used by the Overall / Selected side panels. */
export function StatList({ items }: { items: readonly { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className={s.statList}>
      {items.map((it, i) => <div key={i}><dt>{it.label}</dt><dd>{it.value}</dd></div>)}
    </dl>
  );
}
