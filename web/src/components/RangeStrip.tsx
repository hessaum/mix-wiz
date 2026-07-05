import type { RangeFile, SpotKey } from "../lib/ranges";
import { SPOT_ACTIONS } from "../lib/ranges";

interface Props {
  range: RangeFile;
  spot: SpotKey;
}

// Short codes for compact column labels.
const SHORT: Record<string, string> = {
  pat7: "P7", pat8: "P8", pat9: "P9", pat10: "PT",
  draw1_7: "1→7", draw1_8: "1→8", draw1_9: "1→9", draw1_10: "1→T",
  draw2_strong: "2s", draw2_weak: "2w", draw3_plus: "junk",
};

/**
 * Population-weighted range strip: the full bar = 100% of dealt hands. Each hand
 * class is a column whose WIDTH is how often that class occurs (combinatorics),
 * and whose vertical fill is its solved action mix. You see at a glance how much
 * of your actual range raises / calls / folds — the draw-poker analogue of the
 * 13x13 grid.
 */
export function RangeStrip({ range, spot }: Props) {
  const table = range.ranges[spot];
  const actions = SPOT_ACTIONS[spot];
  if (!table || Object.keys(table).length === 0 || !range.class_weights) return null;

  // overall action mix across the whole population
  const totals: Record<string, number> = {};
  let wsum = 0;
  for (const ci of range.classes) {
    const w = range.class_weights[ci.slug] ?? 0;
    wsum += w;
    const f = table[ci.slug] ?? {};
    for (const a of actions) totals[a.key] = (totals[a.key] ?? 0) + w * (f[a.key] ?? 0);
  }

  return (
    <div className="range-strip-wrap">
      <div className="strip-summary">
        {actions.map((a) => {
          const pct = wsum > 0 ? (100 * (totals[a.key] ?? 0)) / wsum : 0;
          return (
            <span
              className="strip-sum-chip"
              key={a.key}
              title={`${a.label} — ${pct.toFixed(1)}% of all dealt hands`}
            >
              <span className="swatch" style={{ background: a.color }} />
              {a.label} <b>{pct.toFixed(1)}%</b>
            </span>
          );
        })}
        <span className="strip-sum-note">of range</span>
      </div>
      <div className="range-strip">
        {range.classes.map((ci) => {
          const w = (range.class_weights[ci.slug] ?? 0) * 100;
          if (w <= 0) return null;
          const f = table[ci.slug] ?? {};
          const mix = actions
            .map((a) => [a.label, (f[a.key] ?? 0) * 100] as const)
            .filter(([, p]) => p > 0.05)
            .map(([label, p]) => `${label} ${p.toFixed(1)}%`)
            .join(" · ");
          return (
            <div
              className="strip-col"
              key={ci.slug}
              style={{ flex: 1 }}
              title={`${ci.label} — ${w.toFixed(1)}% of hands\n${mix}`}
            >
              <div className="strip-stack">
                {actions.map((a) => {
                  const h = (f[a.key] ?? 0) * 100;
                  if (h <= 0.05) return null;
                  return <div key={a.key} className="strip-seg" style={{ height: `${h}%`, background: a.color }} />;
                })}
              </div>
              <div className="strip-label">
                {SHORT[ci.slug] ?? ci.slug}
                <span className="strip-wt">{w.toFixed(0)}%</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="strip-caption muted small">
        Each class is an evenly-spaced column (fill = its action mix); the % under each label is how
        often that class is dealt.
      </div>
    </div>
  );
}
