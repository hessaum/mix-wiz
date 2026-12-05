import { useMemo, useState } from "react";
import type { FullHandFile, FhAction } from "../lib/ranges";
import { relabelPostClasses, ACTION_PALETTE, KIND_COLOR } from "../lib/ranges";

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
// color per action kind — the shared solver action palette from lib/ranges.ts
// (red raises deepening with aggression, green call/check, blue fold); draw is
// a discard-count action with no preflop equivalent.
const KIND_CLR: Record<string, string> = {
  fold: ACTION_PALETTE.fold,
  check: ACTION_PALETTE.call,
  call: ACTION_PALETTE.call,
  open: ACTION_PALETTE.raise,
  limp: ACTION_PALETTE.call,
  "3bet": ACTION_PALETTE.raise,
  "4bet": ACTION_PALETTE.fourbet,
  bet: ACTION_PALETTE.raise,
  raise: ACTION_PALETTE.raise,
  jam: ACTION_PALETTE.allin,
  draw: KIND_COLOR.draw1,
};
// draw options share kind "draw"; color each by its count so the frequencies are
// distinct (matches KIND_COLOR / DRAW_ACTIONS so draws look the same everywhere).
const DRAW_BY_LABEL: Record<string, string> = {
  Pat: KIND_COLOR.pat,
  "Draw 1": KIND_COLOR.draw1,
  "Draw 2": KIND_COLOR.draw2,
  "Draw 3": KIND_COLOR.draw3,
};
function actColor(kind: string, label: string): string {
  if (kind === "draw") return DRAW_BY_LABEL[label] ?? KIND_CLR.draw;
  return KIND_CLR[kind] ?? "var(--text-faint)";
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

  const curSide = cur.player === 0 ? "ip" : cur.player === 1 ? "oop" : "end";

  // population-ish: which action does GTO take most across classes? (header tint)
  return (
    <div className="fh">
      <div className="fh-head">
        <div className="fh-head-meta">
          <div className="fh-title">
            {file.game.toUpperCase()} · {file.format.toUpperCase()}{" "}
            <span className="fh-num">{file.depth_bb}bb</span> · full hand
          </div>
          <div className="fh-sub">
            Walk the hand: click an action to advance the line. Each cell shows the GTO frequency and
            its EV (bb) for that hand class.{" "}
            <span
              title={
                file.purified_exploitability_mbb != null
                  ? "Exploitability of the displayed (purified) strategy"
                  : "Nash gap of the raw solver mix"
              }
            >
              Solved to{" "}
              <span className="fh-num">
                {(file.purified_exploitability_mbb ?? file.exploitability_mbb).toFixed(2)} mbb
              </span>
              .
            </span>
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

      {/* line so far — connected step chips; the live chip is the current node */}
      <div className="fh-line" role="list" aria-label="Betting line so far">
        <span className="fh-step start" role="listitem" title="Start of hand — opener to act">
          Start
        </span>
        {line.map((s, i) => (
          <span
            key={i}
            role="listitem"
            className={`fh-step done ${s.player === 0 ? "ip" : "oop"}`}
            title={PHASE_LABEL[s.phase] ?? s.phase}
          >
            <b>{s.player === 0 ? "IP" : "OOP"}</b> {s.label}
          </span>
        ))}
        <span
          role="listitem"
          aria-current="step"
          className={`fh-step live ${curSide}`}
          title={isTerminal ? "Hand complete" : `${PLAYER(cur.player)} to act`}
        >
          {!isTerminal && <b>{cur.player === 0 ? "IP" : "OOP"}</b>}
          {PHASE_LABEL[cur.phase] ?? cur.phase}
        </span>
      </div>

      {/* current node status */}
      <div className="fh-node">
        <span className={`fh-badge ${curSide === "end" ? "" : curSide}`}>
          {PHASE_LABEL[cur.phase] ?? cur.phase}
        </span>
        {!isTerminal && <span className="fh-to-act">{PLAYER(cur.player)} to act</span>}
        <span className="fh-pot" title="Current pot size">
          pot <b className="fh-num">{cur.pot_bb.toFixed(1)}</b> bb
        </span>
      </div>

      {isTerminal ? (
        <div className="fh-terminal" role="status">
          <div className="fh-terminal-title">Hand complete</div>
          <div className="fh-terminal-pot">
            <span className="fh-terminal-pot-label">final pot</span>
            <b className="fh-num">{cur.pot_bb.toFixed(1)}</b>
            <span className="fh-terminal-pot-unit">bb</span>
          </div>
          <p className="fh-terminal-note">Use Back or Restart to explore another line.</p>
        </div>
      ) : (
        <div className="fh-table-wrap">
          <table className="fh-table">
            <thead>
              <tr>
                <th className="fh-th-cls">{cur.space === "post" ? "Made hand" : "Hand class"}</th>
                {cur.actions.map((a, ai) => {
                  const clr = actColor(a.kind, a.label);
                  return (
                    <th
                      key={ai}
                      className="fh-th-act"
                      style={{ background: `color-mix(in srgb, ${clr} 7%, transparent)` }}
                    >
                      <button
                        className="fh-act"
                        style={{
                          color: clr,
                          borderColor: `color-mix(in srgb, ${clr} 55%, transparent)`,
                          background: `color-mix(in srgb, ${clr} 12%, transparent)`,
                        }}
                        onClick={() => take(a)}
                        title="Take this action / advance the line"
                      >
                        {a.label}
                      </button>
                    </th>
                  );
                })}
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
                      const on = f >= 0.5;
                      const clr = actColor(a.kind, a.label);
                      return (
                        <td
                          key={ai}
                          className="fh-cell"
                          style={
                            on
                              ? {
                                  background: `color-mix(in srgb, ${clr} ${(4 + f * 0.18).toFixed(0)}%, transparent)`,
                                }
                              : undefined
                          }
                        >
                          <div className={`fh-freq${on ? "" : " off"}`} style={on ? { color: clr } : undefined}>
                            {on ? `${f.toFixed(0)}%` : "·"}
                          </div>
                          <div className={`fh-ev ${e >= 0 ? "pos" : "neg"}${on ? "" : " dim"}`}>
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
        </div>
      )}
    </div>
  );
}
