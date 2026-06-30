import { useMemo, useState } from "react";
import type { FullHandFile, FhAction } from "../lib/ranges";
import { relabelPostClasses } from "../lib/ranges";

interface Props {
  file: FullHandFile;
}

const PLAYER = (p: number) => (p === 0 ? "Opener · in position" : p === 1 ? "Big blind · out of position" : "—");
const PHASE_LABEL: Record<string, string> = {
  preflop: "Preflop betting",
  draw: "Draw",
  postdraw: "Post-draw betting",
  terminal: "Hand complete",
  // fixed-limit triple draw streets
  draw1: "First draw",
  draw2: "Second draw",
  draw3: "Third draw",
  bet1: "Betting · after draw 1 (small bet)",
  bet2: "Betting · after draw 2 (big bet)",
  bet3: "Betting · after draw 3 (big bet)",
};
// color per action kind — GTO-Wizard palette, matching the 6/7/8-max view
// (salmon raises, deeper salmon 4-bet, brick all-in, sage call/check, blue-grey
// fold); draw is a discard-count action with no preflop equivalent.
const KIND_CLR: Record<string, string> = {
  fold: "#6DA2C0",
  check: "#8FBC8B",
  call: "#8FBC8B",
  open: "#E9967A",
  limp: "#8FBC8B",
  "3bet": "#E9967A",
  "4bet": "#DA886E",
  bet: "#E9967A",
  raise: "#E9967A",
  jam: "#A3483B",
  draw: "#9b8cff",
};
// draw options share kind "draw"; color each by its count so the frequencies are
// distinct (matches the 6/7/8-max + draw-solution palette).
const DRAW_BY_LABEL: Record<string, string> = {
  Pat: "#27c093",
  "Draw 1": "#3d8bfd",
  "Draw 2": "#c79a3d",
  "Draw 3": "#b5546a",
};
function actColor(kind: string, label: string): string {
  if (kind === "draw") return DRAW_BY_LABEL[label] ?? KIND_CLR.draw;
  return KIND_CLR[kind] ?? "#888";
}

export function FullHandWalker({ file }: Props) {
  const [path, setPath] = useState<number[]>([file.root]);
  const curId = path[path.length - 1];
  const cur = file.nodes[String(curId)];

  // reconstruct the action taken between consecutive path nodes (for the line bar)
  const line = useMemo(() => {
    const steps: { player: number; label: string; phase: string }[] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const n = file.nodes[String(path[i])];
      if (!n) continue;
      const a = n.actions.find((x) => x.to === path[i + 1]);
      if (a) steps.push({ player: n.player, label: a.label, phase: n.phase });
    }
    return steps;
  }, [path, file]);

  if (!cur) return <div className="muted">Node not found.</div>;

  const classes =
    cur.space === "post" ? relabelPostClasses(file.game, file.post_classes) : file.pre_classes;
  const isTerminal = cur.phase === "terminal" || cur.actions.length === 0;

  const take = (a: FhAction) => {
    if (a.to >= 0 && file.nodes[String(a.to)]) setPath([...path, a.to]);
  };
  const back = () => path.length > 1 && setPath(path.slice(0, -1));
  const restart = () => setPath([file.root]);

  // population-ish: which action does GTO take most across classes? (header tint)
  return (
    <div className="fh">
      <div className="fh-head">
        <div>
          <div className="muted">
            {file.game.toUpperCase()} · {file.format.toUpperCase()} {file.depth_bb}bb · full hand
          </div>
          <div className="muted small">
            Walk the hand: click an action to advance the line. Each cell shows the GTO frequency and
            its EV (bb) for that hand class.
          </div>
        </div>
        <div className="fh-controls">
          <button className="chip" onClick={back} disabled={path.length <= 1}>
            ← Back
          </button>
          <button className="chip" onClick={restart} disabled={path.length <= 1}>
            Restart
          </button>
        </div>
      </div>

      {/* line so far */}
      <div className="fh-line">
        {line.length === 0 && <span className="muted small">Start of hand — opener to act.</span>}
        {line.map((s, i) => (
          <span key={i} className={`fh-step ${s.player === 0 ? "ip" : "oop"}`}>
            <b>{s.player === 0 ? "IP" : "OOP"}</b> {s.label}
          </span>
        ))}
      </div>

      {/* current node */}
      <div className="fh-node">
        <span className={`fh-badge ${cur.player === 0 ? "ip" : cur.player === 1 ? "oop" : ""}`}>
          {PHASE_LABEL[cur.phase] ?? cur.phase}
        </span>
        {!isTerminal && <span className="muted"> · {PLAYER(cur.player)} to act</span>}
        <span className="muted"> · pot {cur.pot_bb.toFixed(1)} bb</span>
      </div>

      {isTerminal ? (
        <div className="fh-terminal muted">
          Hand complete (pot {cur.pot_bb.toFixed(1)} bb). Use Back or Restart to explore another line.
        </div>
      ) : (
        <table className="fh-table">
          <thead>
            <tr>
              <th>{cur.space === "post" ? "Made hand" : "Hand class"}</th>
              {cur.actions.map((a, ai) => (
                <th key={ai}>
                  <button
                    className="fh-act"
                    style={{ borderColor: actColor(a.kind, a.label) }}
                    onClick={() => take(a)}
                    title="Take this action / advance the line"
                  >
                    {a.label}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {classes.map((c, ci) => {
              const strat = cur.strategy[ci] ?? [];
              const ev = cur.ev[ci] ?? [];
              // skip classes that never reach here (all-zero strategy)
              const reaches = strat.some((x) => x > 0.005);
              if (!reaches) return null;
              return (
                <tr key={c.slug}>
                  <td className="fh-cls" title={c.label}>
                    {c.label}
                  </td>
                  {cur.actions.map((a, ai) => {
                    const f = (strat[ai] ?? 0) * 100;
                    const e = ev[ai] ?? 0;
                    return (
                      <td key={ai} className="fh-cell">
                        <div
                          className="fh-freq"
                          style={{
                            opacity: f > 0.5 ? 1 : 0.25,
                            color: f >= 0.5 ? actColor(a.kind, a.label) : undefined,
                          }}
                        >
                          {f >= 0.5 ? `${f.toFixed(0)}%` : "·"}
                        </div>
                        <div className={`fh-ev ${e >= 0 ? "pos" : "neg"}`}>
                          {e >= 0 ? "+" : ""}
                          {e.toFixed(2)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
