import { useEffect, useState } from "react";
import type { RangeFile, SpotKey, ClassExamples } from "../lib/ranges";
import { SPOT_ACTIONS, loadClassExamples } from "../lib/ranges";
import { sortCardStrDesc } from "../lib/cards";

interface Props {
  range: RangeFile;
  spot: SpotKey;
  game: string;
}

const SUIT_GLYPH: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
// CSS vars → respond to the 2-/4-color deck toggle on the app root.
const SUIT_COLOR: Record<string, string> = {
  c: "var(--suit-c)", d: "var(--suit-d)", h: "var(--suit-h)", s: "var(--suit-s)",
};
function Hand({ cards }: { cards: string }) {
  return (
    <span className="rc-hand">
      {sortCardStrDesc(cards.split(/\s+/)).map((c, i) => (
        <span key={i} style={{ color: SUIT_COLOR[c[1]] ?? "#e8edf5" }}>
          {c[0]}
          {SUIT_GLYPH[c[1]] ?? c[1]}
        </span>
      ))}
    </span>
  );
}

export function RangeChart({ range, spot, game }: Props) {
  const table = range.ranges[spot];
  const actions = SPOT_ACTIONS[spot];
  const hasData = table && Object.keys(table).length > 0;
  const [open, setOpen] = useState<string | null>(null);
  const [examples, setExamples] = useState<ClassExamples | null>(null);
  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => {});
  }, []);
  const gameEx = examples?.[game] ?? {};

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
      <div className="rc-hint muted small">
        Click a class to see its worst playable hands and the actions it takes.
      </div>
      <div className="rows">
        {range.classes.map((ci) => {
          const freqs = table[ci.slug] ?? {};
          const nonFold = actions.filter((a) => a.key !== "fold" && (freqs[a.key] ?? 0) > 0.005);
          const playable = nonFold.length > 0;
          const isOpen = open === ci.slug;
          const ex = gameEx[ci.slug] ?? [];
          return (
            <div key={ci.slug}>
              <div
                className={`range-row ${playable ? "clickable" : ""} ${isOpen ? "open" : ""}`}
                onClick={() => playable && setOpen(isOpen ? null : ci.slug)}
                title={playable ? "Click to see worst playable hands" : "Folds — no playable hands"}
              >
                <div className="row-label">
                  <span className="rc-caret" aria-hidden="true">
                    {playable ? (isOpen ? "▾" : "▸") : ""}
                  </span>
                  <span className="rc-name">{ci.label}</span>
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
              {isOpen && (
                <div className="rc-expand">
                  <div className="rc-acts">
                    {nonFold.map((a) => (
                      <span
                        className="rc-act-chip"
                        key={a.key}
                        style={{
                          borderColor: `color-mix(in srgb, ${a.color} 50%, transparent)`,
                          background: `color-mix(in srgb, ${a.color} 10%, transparent)`,
                        }}
                      >
                        <span className="swatch" style={{ background: a.color }} /> {a.label}{" "}
                        <b>{((freqs[a.key] ?? 0) * 100).toFixed(0)}%</b>
                      </span>
                    ))}
                  </div>
                  {ex.length > 0 ? (
                    <>
                      <div className="rc-hands">
                        {ex.map((h) => (
                          <Hand key={h} cards={h} />
                        ))}
                      </div>
                      <div className="muted small">
                        Up to {ex.length} of the <em>worst</em> hands in this class. The solver plays the
                        class as one mix, so each of these takes the action(s) above at the shown frequency.
                      </div>
                    </>
                  ) : (
                    <div className="muted small">No example hands available.</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
