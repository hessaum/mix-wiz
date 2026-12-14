// Skeleton (SPEC §3.3 SkeletonProps, §2.12 "loading (first)"): static placeholder shapes (no shimmer: §3.2 allows only
// three animations). `matrix` draws a rows × cols tile grid (the expected Class Matrix layout), `table` a header plus
// rows, `card` a stat-tile / card block, `line` text lines, `block` one box. Announced once as "Loading". Owner: WP1.
import type { CSSProperties } from 'react';
import type { SkeletonProps } from '@contracts';
import s from './Skeleton.module.css';

const LINE_WIDTHS = ['92%', '78%', '85%', '64%', '88%', '71%'];

export function Skeleton({ shape, rows, cols, width, height }: SkeletonProps) {
  const style: CSSProperties = { width, height };
  let body;
  switch (shape) {
    case 'line': {
      const n = rows ?? 1;
      body = Array.from({ length: n }, (_, i) => (
        <span key={i} className={s.line} style={{ width: n === 1 ? '100%' : LINE_WIDTHS[i % LINE_WIDTHS.length] }} />
      ));
      break;
    }
    case 'block':
      body = <span className={s.block} />;
      break;
    case 'matrix': {
      const r = rows ?? 4;
      const c = cols ?? 4;
      body = (
        <span className={s.matrix} style={{ gridTemplateColumns: `repeat(${c}, minmax(0, 1fr))` }}>
          {Array.from({ length: r * c }, (_, i) => <span key={i} className={s.tile} />)}
        </span>
      );
      break;
    }
    case 'table': {
      const r = rows ?? 6;
      const c = cols ?? 4;
      const tpl = { gridTemplateColumns: `2fr repeat(${Math.max(0, c - 1)}, 1fr)` };
      body = (
        <span className={s.table}>
          <span className={s.trow} data-head="" style={tpl}>{Array.from({ length: c }, (_, j) => <span key={j} className={s.cell} />)}</span>
          {Array.from({ length: r }, (_, i) => (
            <span key={i} className={s.trow} style={tpl}>
              {Array.from({ length: c }, (_, j) => <span key={j} className={s.cell} style={{ width: j === 0 ? '70%' : '50%' }} />)}
            </span>
          ))}
        </span>
      );
      break;
    }
    case 'card':
      body = (
        <span className={s.card}>
          <span className={s.line} style={{ width: '40%' }} />
          <span className={s.big} />
          <span className={s.line} style={{ width: '65%' }} />
        </span>
      );
      break;
  }
  return (
    <div className={s.root} data-shape={shape} style={style} role="status" aria-busy="true" aria-label="Loading">
      {body}
    </div>
  );
}
