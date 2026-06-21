import { useState } from "react";
import type { SixMaxFile } from "../lib/ranges";
import { RFI_ACTIONS, RESPONSE_ACTIONS, FOURBET_ACTIONS } from "../lib/ranges";
import { TableTrainer } from "./TableTrainer";

interface Props {
  file: SixMaxFile;
}

const TOTAL_COMBOS = 2_598_960;
const SHORT: Record<string, string> = {
  pat7: "P7", pat8: "P8", pat9: "P9", pat10: "PT",
  draw1_7: "1→7", draw1_8: "1→8", draw1_9: "1→9", draw1_10: "1→T",
  draw2_strong: "2s", draw2_weak: "2w", draw3_plus: "junk",
  pat6: "P6", draw1_6: "1→6", draw1_rough: "1→T",
  quads_fh: "QFH", pat_flush_straight: "ST+", trips: "3oak", two_pair: "2pr",
  high_pair: "Hpr", low_pair: "Lpr", flush_draw: "FD", oesd: "OE", gutshot: "GS",
  two_broadway: "2BW", trash: "junk",
};
// GTO-Wizard-ish palette: aggressive warm, passive blue, fold slate.
const COLOR: Record<string, string> = {
  open: "#c97b4a", "3bet": "#c97b4a", "4bet": "#a23f2e", allin: "#a23f2e",
  call: "#5b91c4", fold: "#5a6b86",
};

type ActSpec = { key: string; label: string };

function actSpec(kind: "rfi" | "vs" | "vs3"): ActSpec[] {
  if (kind === "rfi") return RFI_ACTIONS.map((a) => ({ key: a.key, label: a.label }));
  if (kind === "vs3") return FOURBET_ACTIONS.map((a) => ({ key: a.key, label: a.label }));
  return RESPONSE_ACTIONS.map((a) => ({ key: a.key, label: a.label }));
}

/** Aggregate a class-table into range-level action fractions (weighted by class population). */
function rangeMix(
  table: Record<string, Record<string, number>>,
  weights: Record<string, number>,
  acts: ActSpec[]
): Record<string, number> {
  const out: Record<string, number> = {};
  let wsum = 0;
  for (const slug in weights) wsum += weights[slug];
  for (const a of acts) {
    let acc = 0;
    for (const slug in table) acc += (weights[slug] ?? 0) * (table[slug][a.key] ?? 0);
    out[a.key] = wsum > 0 ? acc / wsum : 0;
  }
  return out;
}

export function SixMaxView({ file }: Props) {
  const [view, setView] = useState<"strategy" | "trainer">("strategy");
  const openers = file.positions.filter((p) => file.rfi[p]); // UTG..SB
  const [pos, setPos] = useState<string>(openers[0] ?? file.positions[0]);
  // line: "rfi" | a vs_open key ("OPENER_v_<pos>") | "<key>_3bet"
  const [line, setLine] = useState<"rfi" | string>("rfi");

  // defend lines available for the selected position (it faces an earlier opener)
  const defendLines = Object.keys(file.vs_open).filter((k) => k.endsWith(`_v_${pos}`));
  const isOpener = !!file.rfi[pos];

  // selecting a position: openers default to RFI, blinds/BB default to first defend
  function selectPos(p: string) {
    setPos(p);
    if (file.rfi[p]) {
      setLine("rfi");
    } else {
      const d = Object.keys(file.vs_open).find((k) => k.endsWith(`_v_${p}`));
      setLine(d ?? "rfi");
    }
  }

  // resolve the active table + action set for the selected position & line
  let acts: ActSpec[];
  let table: Record<string, Record<string, number>> | undefined;
  if (line === "rfi") {
    acts = actSpec("rfi");
    table = file.rfi[pos];
  } else if (line.endsWith("_3bet") && file.vs_3bet) {
    acts = actSpec("vs3");
    table = file.vs_3bet[line.replace("_3bet", "")];
  } else {
    acts = actSpec("vs");
    table = file.vs_open[line];
  }

  const weights = file.class_weights;
  const mix = table ? rangeMix(table, weights, acts) : {};

  if (view === "trainer") {
    return (
      <div>
        <ViewTabs view={view} setView={setView} />
        <TableTrainer file={file} />
      </div>
    );
  }

  return (
    <div className="gw">
      <ViewTabs view={view} setView={setView} />

      {/* position strip — each seat's summary, selected highlighted, all clickable */}
      <div className="gw-seats">
        {file.positions.map((p) => {
          const opener = !!file.rfi[p];
          const pm = opener ? rangeMix(file.rfi[p], weights, actSpec("rfi")) : null;
          // for a non-opener (blind), summarize its defense vs the last open (BTN/CO)
          const defKey = !opener
            ? Object.keys(file.vs_open).filter((k) => k.endsWith(`_v_${p}`)).pop()
            : undefined;
          const dm = defKey ? rangeMix(file.vs_open[defKey], weights, actSpec("vs")) : null;
          const sel = p === pos;
          return (
            <button key={p} className={`gw-seat ${sel ? "sel" : ""}`} onClick={() => selectPos(p)}>
              <div className="gw-seat-top">
                <span className="gw-seat-name">{p}</span>
                <span className="gw-seat-stack">{file.depth_bb}</span>
              </div>
              {pm ? (
                <div className="gw-seat-acts">
                  {actSpec("rfi").map((a) => (
                    <div key={a.key} className="gw-seat-act">
                      <span style={{ color: COLOR[a.key] }}>{a.label}</span>
                      <span>{(pm[a.key] * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              ) : dm ? (
                <div className="gw-seat-acts">
                  <div className="gw-seat-sub muted">defends</div>
                  {actSpec("vs").map((a) => (
                    <div key={a.key} className="gw-seat-act">
                      <span style={{ color: COLOR[a.key] }}>{a.label}</span>
                      <span>{(dm[a.key] * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gw-seat-acts muted small">—</div>
              )}
            </button>
          );
        })}
      </div>

      <div className="gw-body">
        {/* main: range visualization (population strip + per-class bars) */}
        <div className="gw-main">
          <div className="gw-line-tabs">
            {isOpener && (
              <button className={line === "rfi" ? "on" : ""} onClick={() => setLine("rfi")}>
                {pos} open (RFI)
              </button>
            )}
            {defendLines.map((k) => (
              <button key={k} className={line === k ? "on" : ""} onClick={() => setLine(k)}>
                vs {k.split("_v_")[0]} open
              </button>
            ))}
            {isOpener &&
              file.vs_3bet?.[`${pos}_v_${file.positions[file.positions.length - 1]}`] && (
                <button
                  className={line.endsWith("_3bet") ? "on" : ""}
                  onClick={() =>
                    setLine(`${pos}_v_${file.positions[file.positions.length - 1]}_3bet`)
                  }
                >
                  open, vs BB 3-bet
                </button>
              )}
          </div>

          <div className="gw-actionline">{describeLine(line, pos, file)}</div>

          {table ? (
            <>
              <RangeStrip file={file} table={table} acts={acts} />
              <div className="gw-rows">
                {file.classes.map((ci) => {
                  const f = table![ci.slug] ?? {};
                  return (
                    <div className="gw-row" key={ci.slug}>
                      <div className="gw-row-label" title={ci.label}>
                        {ci.label}
                      </div>
                      <div className="gw-bar">
                        {acts.map((a) => {
                          const v = (f[a.key] ?? 0) * 100;
                          if (v <= 0.05) return null;
                          return (
                            <div
                              key={a.key}
                              className="gw-seg"
                              style={{ width: `${v}%`, background: COLOR[a.key] }}
                              title={`${a.label} ${v.toFixed(1)}%`}
                            >
                              {v >= 14 ? `${Math.round(v)}` : ""}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="muted">No data for this line.</div>
          )}
        </div>

        {/* right rail: Actions (big boxes) */}
        <aside className="gw-rail">
          <div className="gw-rail-head">Actions — {pos}{line === "rfi" ? " RFI" : ` ${line.includes("_3bet") ? "vs 3-bet" : "vs " + line.split("_v_")[0]}`}</div>
          <div className="gw-actions">
            {acts
              .slice()
              .sort((a, b) => (mix[b.key] ?? 0) - (mix[a.key] ?? 0))
              .map((a) => {
                const pct = (mix[a.key] ?? 0) * 100;
                const combos = Math.round((mix[a.key] ?? 0) * TOTAL_COMBOS);
                return (
                  <div className="gw-act-box" key={a.key} style={{ background: COLOR[a.key] }}>
                    <div className="gw-act-label">{a.label}</div>
                    <div className="gw-act-pct">{pct.toFixed(1)}%</div>
                    <div className="gw-act-combos">{combos.toLocaleString()} combos</div>
                  </div>
                );
              })}
          </div>
          <div className="gw-act-bar">
            {acts.map((a) => {
              const v = (mix[a.key] ?? 0) * 100;
              if (v <= 0.05) return null;
              return <div key={a.key} style={{ width: `${v}%`, background: COLOR[a.key] }} />;
            })}
          </div>
          {file.nash_gap_bb != null && (
            <div className="gw-rail-note muted small">
              Solved to ε-Nash gap {file.nash_gap_bb.toFixed(3)} bb · ≤{file.max_in ?? 3} in pot ·{" "}
              {(file.preflop_infosets ?? 0).toLocaleString()} infosets
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Human-readable action line for the selected spot (GTO-Wizard chip-bar analogue). */
function describeLine(line: "rfi" | string, pos: string, file: SixMaxFile): string {
  if (line === "rfi") return `${pos} first to act (everyone before folds) — opening range`;
  if (line.endsWith("_3bet")) {
    const bb = file.positions[file.positions.length - 1];
    return `${pos} opens 2.5 · folds to ${bb} · ${bb} 3-bets to 8.5 · ${pos} to act`;
  }
  const opener = line.split("_v_")[0];
  return `${opener} opens 2.5 · folds to ${pos} · ${pos} to act`;
}

function ViewTabs({ view, setView }: { view: string; setView: (v: "strategy" | "trainer") => void }) {
  return (
    <div className="seg-toggle small" style={{ marginBottom: 14 }}>
      <button className={view === "strategy" ? "on" : ""} onClick={() => setView("strategy")}>
        Strategy
      </button>
      <button className={view === "trainer" ? "on" : ""} onClick={() => setView("trainer")}>
        Trainer
      </button>
    </div>
  );
}

/** Population-weighted range strip (column width = class frequency, fill = action mix). */
function RangeStrip({
  file,
  table,
  acts,
}: {
  file: SixMaxFile;
  table: Record<string, Record<string, number>>;
  acts: ActSpec[];
}) {
  return (
    <div className="gw-strip">
      {file.classes.map((ci) => {
        const w = (file.class_weights[ci.slug] ?? 0) * 100;
        if (w <= 0) return null;
        const f = table[ci.slug] ?? {};
        return (
          <div className="gw-strip-col" key={ci.slug} style={{ width: `${w}%` }} title={`${ci.label} — ${w.toFixed(1)}%`}>
            <div className="gw-strip-stack">
              {acts.map((a) => {
                const h = (f[a.key] ?? 0) * 100;
                if (h <= 0.05) return null;
                return <div key={a.key} style={{ height: `${h}%`, background: COLOR[a.key] }} />;
              })}
            </div>
            <div className="gw-strip-label">{w > 4 ? SHORT[ci.slug] ?? "" : ""}</div>
          </div>
        );
      })}
    </div>
  );
}
