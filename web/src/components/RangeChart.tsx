import type { RangeFile, SpotKey } from "../lib/ranges";
import { SPOT_ACTIONS } from "../lib/ranges";

interface Props {
  range: RangeFile;
  spot: SpotKey;
}

export function RangeChart({ range, spot }: Props) {
  const table = range.ranges[spot];
  const actions = SPOT_ACTIONS[spot];
  const hasData = table && Object.keys(table).length > 0;

  if (!hasData) {
    return (
      <div className="empty-note">
        This spot is not available at this depth (the betting ladder collapses to an
        all-in before this decision).
      </div>
    );
  }

  return (
    <div className="range-chart">
      <div className="legend">
        {actions.map((a) => (
          <span className="legend-item" key={a.key}>
            <span className="swatch" style={{ background: a.color }} />
            {a.label}
          </span>
        ))}
      </div>
      <div className="rows">
        {range.classes.map((ci) => {
          const freqs = table[ci.slug] ?? {};
          return (
            <div className="range-row" key={ci.slug}>
              <div className="row-label" title={ci.label}>
                {ci.label}
              </div>
              <div className="bar">
                {actions.map((a) => {
                  const f = freqs[a.key] ?? 0;
                  if (f <= 0.0001) return null;
                  const pct = f * 100;
                  return (
                    <div
                      key={a.key}
                      className="seg"
                      style={{ width: `${pct}%`, background: a.color }}
                      title={`${a.label} ${pct.toFixed(1)}%`}
                    >
                      {pct >= 12 ? `${Math.round(pct)}%` : ""}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
