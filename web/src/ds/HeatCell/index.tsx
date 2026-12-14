// HeatCell (SPEC §3.3 HeatCellProps): one coloured value cell for tables and grids. `seq` uses the sequential scale
// over `domain` (default [0, 1]); `div` the EV diverging scale (domain default [−1, 1], symmetric by max |end|).
// `null` renders the off tile ("—" on `--cell-off`); `muted` renders the content at 55 % (class-B dim, §3.1.4).
// Owner: WP1.
import type { HeatCellProps } from '@contracts';
import { divStyle, seqStyle } from './scale.ts';
import s from './HeatCell.module.css';

export function HeatCell({ value, scale, domain, format, muted }: HeatCellProps) {
  if (value == null || !Number.isFinite(value)) {
    return <span className={s.cell} data-off="" aria-label="no value">—</span>;
  }
  const st = scale === 'seq' ? seqStyle(value, domain) : divStyle(value, domain);
  return (
    <span className={s.cell} data-muted={muted ? '' : undefined} style={{ background: st.background, color: st.color }}>
      {format(value)}
    </span>
  );
}
