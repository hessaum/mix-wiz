import type { RangeFile } from "../lib/ranges";
import { DRAW_ACTIONS } from "../lib/ranges";

interface Props {
  range: RangeFile;
}

function DrawTable({ title, table, classes }: { title: string; table: RangeFile["draws"]["oop"]; classes: RangeFile["classes"] }) {
  return (
    <div className="draw-block">
      <h3>{title}</h3>
      <div className="rows">
        {classes.map((ci) => {
          const freqs = table[ci.slug] ?? {};
          return (
            <div className="range-row" key={ci.slug}>
              <div className="row-label" title={ci.label}>
                {ci.label}
              </div>
              <div className="bar">
                {DRAW_ACTIONS.map((a) => {
                  const f = (freqs[a.key] ?? 0) * 100;
                  if (f <= 0.05) return null;
                  return (
                    <div
                      key={a.key}
                      className="seg"
                      style={{ width: `${f}%`, background: a.color }}
                      title={`${a.label} ${f.toFixed(1)}%`}
                    >
                      {f >= 14 ? `${Math.round(f)}%` : ""}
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

export function DrawStrategy({ range }: Props) {
  if (!range.draws) {
    return <div className="muted">Draw solution not available — re-run `deuce solve-all` to generate it.</div>;
  }
  return (
    <div className="draw-strategy">
      <div className="legend">
        {DRAW_ACTIONS.map((a) => (
          <span className="legend-item" key={a.key}>
            <span className="swatch" style={{ background: a.color }} />
            {a.label}
          </span>
        ))}
      </div>
      <p className="muted small">
        Solved draw strategy in the single-raised pot at {range.format.toUpperCase()} {range.depth_bb}
        bb. Out-of-position (BB) draws first; in-position (opener) is weighted over BB's observed
        draw count.
      </p>
      <div className="draw-grid">
        <DrawTable title="Out of position (BB)" table={range.draws.oop} classes={range.classes} />
        <DrawTable title="In position (opener)" table={range.draws.ip} classes={range.classes} />
      </div>
    </div>
  );
}
