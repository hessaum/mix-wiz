// Legend (SPEC §3.3 LegendProps): colour swatch + label (+ value). Items with `onClick` are toggle buttons
// (`aria-pressed` = active); inactive items are dimmed and their swatch hollowed, so state is not colour-only.
// Owner: WP1.
import type { LegendProps } from '@contracts';
import s from './Legend.module.css';

export function Legend({ items }: LegendProps) {
  return (
    <ul className={s.legend}>
      {items.map((it) => {
        const off = it.active === false;
        const body = (
          <>
            <span className={s.swatch} style={{ background: off ? 'transparent' : it.color, borderColor: it.color }} aria-hidden />
            <span className={s.label}>{it.label}</span>
            {it.value != null && <span className={s.value}>{it.value}</span>}
          </>
        );
        return (
          <li key={it.key} className={s.item} data-off={off ? '' : undefined}>
            {it.onClick ? (
              <button type="button" className={s.btn} aria-pressed={it.active ?? true} onClick={it.onClick}>{body}</button>
            ) : (
              <span className={s.static}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
