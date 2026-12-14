// Review › Leak report table (SPEC §2.10.2). Owner: WP6.
// One row per stat (grouped Preflop / Draw / Post-draw / Hand): n, your frequency, the solver's, the deviation (red ▲ too
// high, blue ▼ too low, grey ≈ in line; colour is never the only cue), a heat strip of user − solver per class / tier,
// and [Study] / [Drill]. Rows with n < 30 carry a grey "Low sample" badge. Keyboard: roving rows (↑ / ↓ / Home / End),
// Enter or click selects (opens the drill-down).
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { GameSlug, LeakRow, LeakTableProps } from '@contracts';
import { Button } from '@ds';
import { leakDeviation, leakDirection, LOW_SAMPLE_N, rowOrder, statDef, statKey, statLabel } from '@domain';
import { rowLong, rowShort } from './format.ts';
import r from './review.module.css';
import s from './LeakTable.module.css';

export const DIR_GLYPH = { high: '▲', low: '▼', ok: '≈' } as const;
export const DIR_TEXT = { high: 'Too high', low: 'Too low', ok: 'In line' } as const;

/** "+12.3 pp" (absolute) or "+35%" (relative). */
export function fmtDeviation(row: Pick<LeakRow, 'user' | 'solver'>, mode: 'relative' | 'absolute'): string {
  const d = leakDeviation(row, mode);
  const sign = d > 0.0005 ? '+' : d < -0.0005 ? '−' : '±';
  return mode === 'absolute' ? `${sign}${Math.abs(d * 100).toFixed(1)} pp` : `${sign}${Math.abs(d * 100).toFixed(0)}%`;
}

/** Heat intensity (0..1) of a user − solver difference: 25 pp is full colour. */
export function heatAlpha(d: number): number { return Math.min(1, Math.abs(d) / 0.25); }

export function heatStyle(user: number, solver: number): CSSProperties {
  const d = user - solver;
  return { ['--heat' as string]: `${Math.round(heatAlpha(d) * 70)}%` };
}

export function HeatStrip({ row, game, compact }: { row: LeakRow; game: GameSlug; compact?: boolean }) {
  const cells = row.breakdown.filter((b) => b.dim === 'class').sort((a, b) => rowOrder(game, a.key) - rowOrder(game, b.key));
  if (cells.length === 0) return <span className={r.faint}>—</span>;
  return (
    <span className={s.strip} data-compact={compact ? '' : undefined} role="img"
      aria-label={`By class: ${cells.map((c) => `${rowShort(game, c.key)} ${DIR_TEXT[leakDirection(c)].toLowerCase()}`).join(', ')}`}>
      {cells.map((c) => {
        const dir = leakDirection(c);
        return (
          <span key={c.key} className={s.cell} data-dir={dir} data-low={c.n < LOW_SAMPLE_N ? '' : undefined} style={heatStyle(c.user, c.solver)}
            title={`${rowLong(game, c.key)}: you ${(c.user * 100).toFixed(0)}% · solver ${(c.solver * 100).toFixed(0)}% · n ${c.n}${c.n < LOW_SAMPLE_N ? ' (low sample)' : ''}`} />
        );
      })}
    </span>
  );
}

export function Deviation({ row, mode }: { row: Pick<LeakRow, 'user' | 'solver'>; mode: 'relative' | 'absolute' }) {
  const dir = leakDirection(row);
  const d = leakDeviation(row, 'absolute');
  const w = Math.min(50, Math.abs(d) * 100); // 50 pp fills one half
  return (
    <span className={s.dev} data-dir={dir}>
      <span className={s.devBar} aria-hidden>
        <span className={s.devFill} style={{ [dir === 'low' ? 'right' : 'left']: '50%', width: `${w}%` }} />
      </span>
      <span className={s.devText}>
        <span aria-hidden className={s.devGlyph}>{DIR_GLYPH[dir]}</span>
        <span className={r.srOnly}>{DIR_TEXT[dir]}: </span>
        {fmtDeviation(row, mode)}
      </span>
    </span>
  );
}

export interface LeakTableExtraProps {
  /** The game the report covers (class order and labels). */
  game?: GameSlug;
}

export function LeakTable({ rows, mode, deviation, selected, onSelect, onStudy, onDrill, game = 'deuce' }: LeakTableProps & LeakTableExtraProps) {
  const shown = rows.filter((x) => deviation === 'all' || leakDirection(x) === deviation);
  const refs = useRef<(HTMLTableRowElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const selIdx = shown.findIndex((x) => statKey(x.stat, x.scope) === selected);
  const cur = Math.min(selIdx >= 0 && active === 0 ? selIdx : active, Math.max(0, shown.length - 1));

  if (shown.length === 0) {
    return <div className={s.empty}>{rows.length === 0 ? 'Not enough graded decisions for a leak report yet.' : `No stats are ${deviation === 'high' ? 'too high' : 'too low'} right now.`}</div>;
  }

  const focus = (i: number) => {
    const n = Math.max(0, Math.min(shown.length - 1, i));
    setActive(n);
    refs.current[n]?.focus();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.target !== e.currentTarget) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); focus(i + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); focus(i - 1); } else if (e.key === 'Home') { e.preventDefault(); focus(0); } else if (e.key === 'End') { e.preventDefault(); focus(shown.length - 1); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(shown[i]); }
  };

  return (
    <div className={s.wrap}>
      <table className={s.table} aria-label="Leak report" data-roving>
        <thead>
          <tr>
            <th className={s.th} scope="col">Stat</th>
            <th className={`${s.th} ${s.colN}`} scope="col" data-align="right">n</th>
            <th className={s.th} scope="col" data-align="right">You</th>
            <th className={`${s.th} ${s.colSolver}`} scope="col" data-align="right">Solver</th>
            <th className={s.th} scope="col">Deviation</th>
            <th className={`${s.th} ${s.colHeat}`} scope="col">By class / tier</th>
            <th className={`${s.th} ${s.colAct}`} scope="col"><span className={r.srOnly}>Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row, i) => {
            const def = statDef(row.stat, row.scope);
            const group = def?.group ?? '';
            const first = i === 0 || (statDef(shown[i - 1].stat, shown[i - 1].scope)?.group ?? '') !== group;
            const key = statKey(row.stat, row.scope);
            const isSel = key === selected;
            return (
              <tr key={key} ref={(el) => { refs.current[i] = el; }} className={s.tr} data-test="leak-row" data-stat={key} data-group-start={first ? '' : undefined}
                data-selected={isSel ? '' : undefined} aria-selected={isSel} tabIndex={i === cur ? 0 : -1}
                onClick={() => onSelect(row)} onKeyDown={(e) => onKey(e, i)} onFocus={() => setActive(i)}>
                <td className={`${s.td} ${s.colStat}`}>
                  {first && <span className={s.group}>{group}</span>}
                  <span className={s.statLine}>
                    <span className={s.statLabel} title={def?.help}>{statLabel(row.stat, row.scope)}</span>
                    {row.lowSample && <span className={s.low} title={`Fewer than ${LOW_SAMPLE_N} decisions: treat with caution`}>Low sample</span>}
                  </span>
                  <span className={s.subXs}>n {row.n} · solver {(row.solver * 100).toFixed(1)}%</span>
                </td>
                <td className={`${s.td} ${s.colN} ${r.mono}`} data-align="right" data-low={row.lowSample ? '' : undefined}>{row.n}</td>
                <td className={`${s.td} ${r.mono}`} data-align="right">{(row.user * 100).toFixed(1)}%</td>
                <td className={`${s.td} ${s.colSolver} ${r.mono} ${r.dim}`} data-align="right">{(row.solver * 100).toFixed(1)}%</td>
                <td className={s.td}><Deviation row={row} mode={mode} /></td>
                <td className={`${s.td} ${s.colHeat}`}><HeatStrip row={row} game={game} /></td>
                <td className={`${s.td} ${s.colAct}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <span className={s.acts}>
                    <Button size="sm" variant="ghost" title={`Study: ${statLabel(row.stat, row.scope)}`} onClick={() => onStudy(row)}>Study</Button>
                    <Button size="sm" variant="secondary" title="Drill these spots" onClick={() => onDrill(row)}>Drill</Button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
