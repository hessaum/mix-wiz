import { useEffect, useState } from "react";
import type { RangeFile, ClassExamples, ClassExampleDraws } from "../lib/ranges";
import { DRAW_ACTIONS, loadClassExamples, loadClassExampleDraws } from "../lib/ranges";
import { sortCardStrDesc } from "../lib/cards";

interface Props {
  range: RangeFile;
  game: string;
}

const drawName = (d: number) => DRAW_ACTIONS[d]?.label ?? `Draw ${d}`;

const SUIT_GLYPH: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
const SUIT_COLOR: Record<string, string> = {
  c: "var(--suit-c)", d: "var(--suit-d)", h: "var(--suit-h)", s: "var(--suit-s)",
};

function HandCards({ cards }: { cards: string }) {
  return (
    <span className="ds-hand">
      {sortCardStrDesc(cards.split(/\s+/)).map((c, i) => (
        <span key={i} className="ds-hand-card" style={{ color: SUIT_COLOR[c[1]] ?? "var(--suit-s)" }}>
          {c[0]}
          {SUIT_GLYPH[c[1]] ?? c[1]}
        </span>
      ))}
    </span>
  );
}

/** Whether a class plays a SPLIT draw strategy (>=2 draw actions each used >=5%). */
function isSplit(freqs: Record<string, number>): boolean {
  const used = DRAW_ACTIONS.filter((a) => (freqs[a.key] ?? 0) >= 0.05).length;
  return used >= 2;
}

function DrawTable({
  title,
  table,
  classes,
  examples,
  exDraws,
}: {
  title: string;
  table: RangeFile["draws"]["oop"];
  classes: RangeFile["classes"];
  examples: Record<string, string[]>;
  exDraws: Record<string, Record<string, string[]>>;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <div className="draw-block">
      <h3>{title}</h3>
      <div className="rows">
        {classes.map((ci) => {
          const freqs = table[ci.slug] ?? {};
          const ex = examples[ci.slug] ?? [];
          // holdings of this class grouped by the draw each favors (by hand shape)
          const byDraw = exDraws[ci.slug] ?? {};
          const groups = Object.entries(byDraw)
            .map(([k, v]) => [Number(k), v] as [number, string[]])
            .filter(([, v]) => v.length > 0)
            .sort((a, b) => a[0] - b[0]);
          const split = isSplit(freqs);
          const expandable = ex.length > 0 || groups.length > 0;
          const isOpen = !!open[ci.slug];
          return (
            <div className="range-row-wrap" key={ci.slug}>
              <button
                type="button"
                className={`range-row ds-row ${expandable ? "ds-clickable" : ""} ${split ? "ds-split" : ""}`}
                disabled={!expandable}
                aria-expanded={isOpen}
                onClick={() => expandable && setOpen((o) => ({ ...o, [ci.slug]: !o[ci.slug] }))}
              >
                <div className="row-label" title={ci.label}>
                  {expandable && <span className={`ds-caret ${isOpen ? "open" : ""}`}>▸</span>}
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
              </button>
              {isOpen && (
                <div className="ds-examples">
                  {groups.length >= 2 ? (
                    <>
                      <div className="ds-examples-note muted small">
                        Holdings grouped by the draw each favors (by hand shape):
                      </div>
                      {groups.map(([draw, hands]) => (
                        <div
                          className="ds-sub"
                          key={draw}
                          style={{ borderLeftColor: DRAW_ACTIONS[draw]?.color }}
                        >
                          <div className="ds-sub-head">
                            <span className="ds-sub-label" style={{ color: DRAW_ACTIONS[draw]?.color }}>
                              {drawName(draw)}
                            </span>
                            <span className="ds-sub-weight muted small">{hands.length} shown</span>
                          </div>
                          <div className="ds-examples-grid">
                            {hands.slice(0, 18).map((h) => (
                              <HandCards key={h} cards={h} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      <div className="ds-examples-note muted small">
                        {split
                          ? "This bucket plays a single balanced mix — example holdings of this class:"
                          : "Example holdings of this class:"}
                      </div>
                      <div className="ds-examples-grid">
                        {ex.slice(0, 24).map((h) => (
                          <HandCards key={h} cards={h} />
                        ))}
                      </div>
                    </>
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

export function DrawStrategy({ range, game }: Props) {
  const [examples, setExamples] = useState<ClassExamples | null>(null);
  const [exDraws, setExDraws] = useState<ClassExampleDraws>({});
  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => setExamples({}));
    loadClassExampleDraws().then(setExDraws).catch(() => setExDraws({}));
  }, []);

  if (!range.draws) {
    return <div className="muted">Draw solution not available — re-run `deuce solve-all` to generate it.</div>;
  }
  const gameEx = examples?.[game] ?? {};
  const gameExDraws = exDraws[game] ?? {};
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
        draw count. <strong>Click a class</strong> to split its holdings by the draw they favor.
      </p>
      <div className="draw-grid">
        <DrawTable
          title="Out of position (BB)"
          table={range.draws.oop}
          classes={range.classes}
          examples={gameEx}
          exDraws={gameExDraws}
        />
        <DrawTable
          title="In position (opener)"
          table={range.draws.ip}
          classes={range.classes}
          examples={gameEx}
          exDraws={gameExDraws}
        />
      </div>
    </div>
  );
}
