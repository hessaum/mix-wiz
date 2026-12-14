// Stacked action-mix bar used in report tables and charts. Colours come only from ds/actionColors (§3.1.4); labels
// appear inside segments that are wide enough, every segment has a title, and the bar has an aria-label listing the
// mix, so colour is never the only signal. Owner: WP7.
import { usePrefs } from '@app';
import { actionFill } from '@ds';
import type { ActionGroup } from './lib/actions.ts';
import s from './Report.module.css';

export interface MixSegment { group: ActionGroup; value: number }

export function groupFill(g: Pick<ActionGroup, 'family' | 'level' | 'colorKey'>, theme: 'dark' | 'dark-cvd' = 'dark') {
  const key = g.colorKey === 'agg' || g.colorKey.startsWith('agg:') || g.colorKey.startsWith('bet:') ? undefined : g.colorKey;
  return actionFill({ family: g.family, level: g.level, key }, theme);
}

export function MixBar({ segments, height = 14, labels = 'auto', ariaLabel, outlineKey, dim }: {
  segments: readonly MixSegment[]; height?: number; labels?: 'auto' | 'never'; ariaLabel?: string; outlineKey?: string | null; dim?: boolean;
}) {
  const { prefs } = usePrefs();
  const tot = segments.reduce((a, x) => a + (x.value > 0 ? x.value : 0), 0);
  const text = ariaLabel ?? segments.filter((x) => x.value > 0.0005).map((x) => `${x.group.label} ${(x.value * 100).toFixed(1)}%`).join(', ');
  if (!(tot > 0)) return <span className={s.mixEmpty} role="img" aria-label="no data" style={{ height }}>—</span>;
  return (
    <span className={s.mix} role="img" aria-label={text} style={{ height, opacity: dim ? 0.55 : undefined }}>
      {segments.map((x) => {
        if (!(x.value > 0)) return null;
        const w = x.value / tot;
        const f = groupFill(x.group, prefs.theme);
        return (
          <span
            key={x.group.key}
            className={s.seg}
            data-outline={outlineKey === x.group.key ? '' : undefined}
            style={{ flexGrow: w, background: f.color, color: f.ink }}
            title={`${x.group.label} ${(x.value * 100).toFixed(1)}%`}
          >
            {labels === 'auto' && w >= 0.16 && height >= 14 ? <span className={s.segLabel}>{x.group.short} {Math.round(x.value * 100)}</span> : null}
          </span>
        );
      })}
    </span>
  );
}

/** Colour swatch + label of an action group (table headers, legends). */
export function GroupSwatch({ group, children }: { group: ActionGroup; children?: React.ReactNode }) {
  const { prefs } = usePrefs();
  const f = groupFill(group, prefs.theme);
  return (
    <span className={s.swatchLabel}>
      <span className={s.swatch} style={{ background: f.color }} aria-hidden />
      {children ?? group.label}
    </span>
  );
}
